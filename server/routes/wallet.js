const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { requirePermission, requireModTool, logAdminAction, notifyUser } = require('../middleware/admin');
const WalletTransaction = require('../models/WalletTransaction');
const { firePush } = require('../utils/pushSender');
const { PAIRS, MINIMUMS, LABELS, computeExchange } = require('../utils/converterRates');
const { recordRpHistory } = require('../utils/rpHistory');

router.get('/transactions', authenticateToken, async (req, res) => {
  try {
    const txns = await WalletTransaction.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(100).lean();
    res.json(txns);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/wallet/rates — Currency Converter rate table, disclosed so
// the client can build its UI and show rates BEFORE confirming an
// exchange. Single source of truth: server/utils/converterRates.js —
// these are the exact pairs/minimums POST /convert enforces. AP and
// Taka Balance never convert and are absent from the table. Public
// (no user data).
// Shape: { pairs: { "from>to": { in, out } }, minimums: { from: min } }
router.get('/rates', (req, res) => {
  res.json({ pairs: PAIRS, minimums: MINIMUMS });
});

// GET /api/wallet/exchange-history — the caller's own Currency
// Converter exchanges, newest first (max 50).
router.get('/exchange-history', authenticateToken, async (req, res) => {
  try {
    const txns = await WalletTransaction.find({ userId: req.user.id, type: 'exchange' })
      .sort({ createdAt: -1 }).limit(50).lean();
    res.json(txns);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/deposit', authenticateToken, async (req, res) => {
  try {
    const { method, amount, reference } = req.body;
    if (!['bkash', 'nagad', 'rocket'].includes(method)) {
      return res.status(400).json({ error: 'Invalid payment method. Use bkash, nagad, or rocket.' });
    }
    // Wallet audit E15: integer-validate the deposit amount — fractional
    // taka must be rejected, not stored.
    const amountNum = Number(amount);
    if (!Number.isInteger(amountNum) || amountNum < 10) return res.status(400).json({ error: 'Minimum deposit 10 taka (whole taka only)' });
    if (amountNum > 50000) return res.status(400).json({ error: 'Maximum deposit 50,000 taka' });

    // findOneAndUpdate upsert — WalletTransaction.create()/save() on a
    // NEW document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // every deposit request threw a 500 and was never even created as
    // `pending` for an admin to approve. Same proven pattern as the
    // convert-history upsert in this file (PR #51).
    const txnDoc = {
      id: `txn_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`,
      userId: req.user.id, type: 'deposit', method, amount: amountNum,
      currency: 'taka', status: 'pending', reference: reference || ''
    };
    const txn = await WalletTransaction.findOneAndUpdate(
      { id: txnDoc.id },
      { $set: txnDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // B3 (updated Phase 1): the deposit stays `pending` here. It is
    // credited ONLY by an admin decision (PATCH /wallet/deposits/:id
    // below — the admin verifies the bkash/nagad/rocket payment out of
    // band) or by a real payment-gateway webhook, if one is ever built.
    // TODO: implement the gateway webhook handler (bkash/nagad/rocket) that
    // verifies the payment with the gateway, then sets the matching
    // WalletTransaction to `completed` and $inc's the user's balance_taka.
    // There must be no setTimeout / demo auto-complete and no balance credit
    // in this route.
    res.json({ success: true, txn, message: `Payment request sent via ${method}. Complete the payment from your ${method} app using reference: ${txn.id}. Your balance will be credited once the payment is confirmed.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// POST /api/wallet/convert — Currency Converter exchange.
// Body: { fromCurrency, toCurrency, amount } where the currencies are
// User model field names (reputation_points, plusses, goldenCoins,
// silverPoints, colorBalls, goldenBalls) and amount is a positive
// whole number of from-currency units the user offers.
//
// Final rules (server/utils/converterRates.js is the single source):
// AP and Taka Balance NEVER convert; RP converts OUT only (nothing
// converts back into RP); Golden Balls exchange only with Gold Coins
// (plus Plusses/RP); no fee; no daily limit. Whole-rate only: any
// leftover that does not make a full rate unit stays in the balance
// and is never deducted.
router.post('/convert', authenticateToken, async (req, res) => {
  try {
    const { fromCurrency, toCurrency, amount } = req.body || {};

    // Forbidden currencies first, with clear messages. The PAIRS table
    // alone would reject all of these too (they are absent from it).
    const neverConvert = ['ap', 'balance_ap', 'taka', 'balance_taka'];
    if (neverConvert.includes(fromCurrency) || neverConvert.includes(toCurrency)) {
      return res.status(400).json({ error: 'AP and Taka Balance cannot be converted.' });
    }
    if (toCurrency === 'reputation_points') {
      return res.status(400).json({ error: 'Converting back into RP is not allowed.' });
    }
    const rate = PAIRS[`${fromCurrency}>${toCurrency}`];
    if (!rate) return res.status(400).json({ error: 'Invalid conversion pair.' });

    // Positive whole units only — a fractional amount could be rounded
    // in the caller's favour on repeated exchanges.
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Amount must be a positive whole number.' });
    }

    const minimum = MINIMUMS[fromCurrency];
    if (amount < minimum) {
      return res.status(400).json({
        error: `Minimum exchange is ${minimum} ${LABELS[fromCurrency] || fromCurrency}.`,
      });
    }

    const { spent, received, leftover } = computeExchange(fromCurrency, toCurrency, amount);
    if (received < 1) {
      return res.status(400).json({
        error: `Amount too small to convert. You need at least ${rate.in} ${LABELS[fromCurrency] || fromCurrency} for this exchange.`,
      });
    }

    // Atomic conditional debit + credit in ONE update: the exchange
    // only applies while the from-balance still covers `spent` at
    // update time, so concurrent exchanges cannot overdraw. Only the
    // two balance fields move — total_rp / total_plusses are lifetime
    // EARNED mirrors and an exchange is a spend/convert, not an earn,
    // so they are deliberately untouched (same as the existing RP /
    // Plusses spend paths).
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [fromCurrency]: { $gte: spent } },
      { $inc: { [fromCurrency]: -spent, [toCurrency]: received } },
      { new: true }
    );
    if (!updated) {
      return res.status(400).json({ error: 'Insufficient balance' });
    }

    const note = `Exchanged ${spent} ${LABELS[fromCurrency] || fromCurrency} → ${received} ${LABELS[toCurrency] || toCurrency}`;

    // findOneAndUpdate upsert — WalletTransaction.create()/save() on a
    // NEW document does not work with this model's {_id: false} schema
    // (Mongoose throws "document must have an _id before saving"), so
    // the exchange would throw a 500 AFTER the balance had already
    // moved, with no history row. Same proven pattern as the deposit
    // upsert in this file.
    const txnDoc = {
      id: `exchange_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: req.user.id, type: 'exchange', method: 'system',
      amount: spent, currency: fromCurrency,
      toCurrency, toAmount: received,
      status: 'completed', note,
    };
    await WalletTransaction.findOneAndUpdate(
      { id: txnDoc.id },
      { $set: txnDoc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (fromCurrency === 'reputation_points') {
      await recordRpHistory({
        userId: req.user.id, amount: -spent, sourceType: 'converter',
        reason: note, actorName: 'System',
        balanceAfter: updated.reputation_points, referenceId: txnDoc.id,
        idempotencyKey: `converter:${txnDoc.id}`,
      });
    }

    res.json({
      success: true,
      message: note,
      fromCurrency,
      toCurrency,
      spent,
      received,
      leftover,
      balances: {
        [fromCurrency]: updated[fromCurrency],
        [toCurrency]: updated[toCurrency],
      },
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// GET /api/wallet/deposits — Moderator Tools P2 (`deposit-approve`):
// pending deposits first, then decided ones, so staff can verify the
// bkash/nagad/rocket payment out of band before deciding. The caller
// only ever sees deposit rows, never other users' balances.
router.get('/deposits', authenticateToken, requireModTool('deposit-approve', ['deposit.approve']), async (req, res) => {
  try {
    const status = req.query.status;
    const filter = { type: 'deposit' };
    if (status) {
      if (!['pending', 'completed', 'failed'].includes(status)) return res.status(400).json({ error: 'Unknown status.' });
      filter.status = status;
    }
    const txns = await WalletTransaction.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    // Serial User ID display: staff rows show @username + serial #N,
    // never the internal userId string stored on the transaction.
    const ownerIds = [...new Set(txns.map(t => t.userId).filter(Boolean))];
    const owners = ownerIds.length
      ? await User.find({ id: { $in: ownerIds } }).select('id username name userId').lean()
      : [];
    const ownerById = new Map(owners.map(u => [u.id, u]));
    res.json({
      deposits: txns.map(t => {
        const owner = ownerById.get(t.userId);
        return { ...t, username: owner?.username, name: owner?.name, serialUserId: owner?.userId };
      }),
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// PATCH /api/wallet/deposits/:id — admin only: decide a pending deposit.
// { status: 'approved' | 'rejected', note? }
// Approving credits the user's balance_taka by the deposit amount. The
// credit is applied EXACTLY ONCE: the status transition pending ->
// approved is itself the guard — findOneAndUpdate only matches a txn
// still pending, so a second approve (or a concurrent one) finds nothing
// to transition and cannot credit again. Rejecting credits nothing.
// This is a manual admin decision (the admin verified the bkash/nagad/
// rocket payment out of band), NOT a payment-gateway webhook — no gateway
// is invented here.
router.patch('/deposits/:id', authenticateToken, requireModTool('deposit-approve', ['deposit.approve']), async (req, res) => {
  try {
    const { status, note } = req.body;
    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: "status must be 'approved' or 'rejected'." });
    }
    const targetStatus = status === 'approved' ? 'completed' : 'failed';
    // Atomic status-transition guard: only a still-pending deposit moves.
    const txn = await WalletTransaction.findOneAndUpdate(
      { id: req.params.id, type: 'deposit', status: 'pending' },
      { $set: { status: targetStatus, note: typeof note === 'string' ? note : undefined } },
      { new: true }
    ).lean();
    if (!txn) {
      const existing = await WalletTransaction.findOne({ id: req.params.id }).lean();
      if (!existing) return res.status(404).json({ error: 'Deposit not found.' });
      return res.status(409).json({ error: `Deposit already ${existing.status}; only pending deposits can be decided.`, txn: existing });
    }
    let newBalance = null;
    if (status === 'approved') {
      const updated = await User.findOneAndUpdate(
        { id: txn.userId },
        { $inc: { balance_taka: txn.amount } },
        { new: true }
      ).lean();
      if (!updated) {
        // User vanished after the deposit was filed: roll the txn back to
        // pending so the decision can be retried/rejected, never silently lost.
        await WalletTransaction.findOneAndUpdate({ id: txn.id }, { $set: { status: 'pending' } });
        return res.status(404).json({ error: 'Deposit user not found; decision rolled back to pending.' });
      }
      newBalance = updated.balance_taka;
    }
    const admin = req.adminUser;
    await logAdminAction({
      byId: req.user.id, byName: admin?.name || admin?.username || 'Admin',
      action: status === 'approved' ? 'Deposit Approved' : 'Deposit Rejected',
      targetId: txn.userId, targetType: 'user',
      details: `deposit ${txn.id}: ${txn.amount} taka via ${txn.method} (${txn.reference || 'no ref'})${note ? ` — ${note}` : ''}`,
    });
    await notifyUser(
      txn.userId,
      status === 'approved'
        ? `Your deposit of ${txn.amount} taka (${txn.method}) was approved and credited to your wallet.`
        : `Your deposit of ${txn.amount} taka (${txn.method}) was rejected.${note ? ` Reason: ${note}` : ''}`
    );
    // Browser push on APPROVAL only (a rejection already has its in-app
    // notice; the deposit type covers the money-in event). Fire-and-forget.
    if (status === 'approved') {
      firePush(txn.userId, 'deposit', {
        title: `✅ Deposit approved: ${txn.amount} taka`,
        body: `Your ${txn.method} deposit of ${txn.amount} taka was approved and credited to your wallet.`,
        url: '/wallet',
        tag: `friendsbd:deposit:${txn.id}`,
      });
    }
    res.json({ success: true, txn, newBalanceTaka: newBalance });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
