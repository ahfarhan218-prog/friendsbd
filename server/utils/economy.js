// Atomic economy helpers (site-features build, 2026-12-06).
// Every deduction is a single conditional findOneAndUpdate with a
// balance >= cost guard — no check-then-act race, never trust a
// client-supplied balance. Credits are plain $inc (no guard needed).
// Each deduction also writes a WalletTransaction row (best-effort) so
// the spend is auditable.
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { ApTransaction } = require('../models/ApTransaction');
const { recordRpHistory } = require('./rpHistory');
const { recordRewardHistory } = require('./rewardHistory');

// AP spend (economy group C): `ap` is the canonical Activity Points
// balance and `balance_ap` is its mirror (server/routes/ap.js M11) —
// every AP debit/credit through these helpers moves BOTH fields in the
// same atomic update, guarded on the canonical `ap`. Lifetime/earned
// counters (totalAp, weeklyAp, todayAp) are never touched by a spend:
// spending is not un-earning.
const BALANCE_FIELDS = ['points', 'silverPoints', 'goldenCoins', 'balance_taka', 'reputation_points', 'ap'];

function txId() {
  return `wtx_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}

async function logSpend(userId, field, amount, note, balanceAfter) {
  try {
    const id = txId();
    // Wallet audit E12: log the HONEST currency — points / silver /
    // RP spends used to be mislabelled as 'ap'. The WalletTransaction
    // currency enum now covers those fields (see the model).
    const currencyByField = {
      balance_taka: 'taka',
      goldenCoins: 'goldenCoins',
      points: 'points',
      silverPoints: 'silverPoints',
      reputation_points: 'reputation_points',
      ap: 'ap',
    };
    const currency = currencyByField[field] || 'ap';
    await WalletTransaction.findOneAndUpdate(
      { id },
      { $set: { id, userId, type: 'purchase', method: 'system', amount: -Math.abs(amount), currency, status: 'completed', note: note || '', createdAt: Date.now() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (e) {
    console.warn('WalletTransaction log failed (non-fatal):', e.message);
  }
  if (field === 'reputation_points') {
    await recordRpHistory({
      userId, amount: -Math.abs(amount), sourceType: 'shop_purchase',
      reason: note || 'Profile shop purchase', actorName: 'System',
      balanceAfter, referenceId: undefined,
    });
  }
}

// AP history row for a spend (best-effort, like logSpend). The wallet
// history comes from logSpend's WalletTransaction (currency 'ap'); this
// ApTransaction row is the AP-ledger entry (negative amount_delta).
// actionType is a server constant chosen by the caller route
// (e.g. 'SHOP_PURCHASE', 'SHOUT_BOOST') — never client-supplied — and
// sourceId is the item/shout id the spend belongs to. These action
// types are not in the AP_RULES earn table, so they can never be
// replayed through the AP grant endpoint to mint AP.
async function recordApSpend(userId, amount, actionType, sourceId) {
  try {
    await ApTransaction.create({
      user_id: userId,
      amount_delta: -Math.abs(Number(amount)),
      action_type: actionType || 'AP_SPEND',
      sourceId: sourceId || undefined,
      timestamp: Date.now(),
    });
  } catch (e) {
    console.warn('ApTransaction log failed (non-fatal):', e.message);
  }
}

// $inc fragment that moves a balance field by `delta`, mirroring AP:
// an `ap` move always carries the same delta on `balance_ap`.
function balanceInc(field, delta) {
  const inc = { [field]: delta };
  if (field === 'ap') inc.balance_ap = delta;
  return inc;
}

// Atomically deduct `amount` of `field` from a user. Returns the updated
// user doc, or null when the user does not exist or the balance is too
// low. Callers map null -> 400 insufficient (after checking existence).
// For AP the guard is on canonical `ap` and `balance_ap` is mirrored in
// the same update; opts.apActionType / opts.sourceId label the
// ApTransaction history row.
async function deductBalance(userId, field, amount, note, opts = {}) {
  if (!BALANCE_FIELDS.includes(field)) throw new Error(`Unknown balance field: ${field}`);
  const cost = Math.abs(Number(amount));
  if (!Number.isFinite(cost) || cost <= 0) throw new Error('Invalid amount.');
  const updated = await User.findOneAndUpdate(
    { id: userId, [field]: { $gte: cost } },
    { $inc: balanceInc(field, -cost) },
    { new: true }
  ).lean();
  if (updated) {
    await logSpend(userId, field, cost, note, updated[field]);
    if (field === 'ap') await recordApSpend(userId, cost, opts.apActionType, opts.sourceId);
  }
  return updated;
}

async function creditBalance(userId, field, amount) {
  if (!BALANCE_FIELDS.includes(field)) throw new Error(`Unknown balance field: ${field}`);
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt === 0) throw new Error('Invalid amount.');
  const updated = await User.findOneAndUpdate(
    { id: userId },
    { $inc: balanceInc(field, amt) },
    { new: true }
  ).lean();
  if (updated && field !== 'ap' && field !== 'reputation_points') {
    await recordRewardHistory({ userId, field, amount: amt, sourceType: 'credit', sourceLabel: 'Reward Credit', reason: 'Balance credit', balanceAfter: updated[field] });
  }
  return updated;
}

module.exports = { BALANCE_FIELDS, deductBalance, creditBalance, logSpend, recordApSpend, balanceInc };
