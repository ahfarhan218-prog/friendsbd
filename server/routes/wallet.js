const express = require('express');
const router = express.Router();
const WalletTransaction = require('../models/WalletTransaction');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');

router.get('/transactions', authenticateToken, async (req, res) => {
  try {
    const txns = await WalletTransaction.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(100).lean();
    res.json(txns);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/deposit', authenticateToken, async (req, res) => {
  try {
    const { method, amount, reference } = req.body;
    if (!['bkash', 'nagad', 'rocket'].includes(method)) {
      return res.status(400).json({ error: 'Invalid payment method. Use bkash, nagad, or rocket.' });
    }
    if (!amount || amount < 10) return res.status(400).json({ error: 'Minimum deposit 10 taka' });
    if (amount > 50000) return res.status(400).json({ error: 'Maximum deposit 50,000 taka' });

    const txn = new WalletTransaction({
      id: `txn_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`,
      userId: req.user.id, type: 'deposit', method, amount,
      currency: 'taka', status: 'pending', reference: reference || ''
    });
    await txn.save();

    // B3: The deposit stays `pending` here. It must ONLY be marked
    // `completed` (and the user's balance credited) by a real payment-gateway
    // webhook after the gateway confirms the payment.
    // TODO: implement the gateway webhook handler (bkash/nagad/rocket) that
    // verifies the payment with the gateway, then sets the matching
    // WalletTransaction to `completed` and $inc's the user's balance_taka.
    // There must be no setTimeout / demo auto-complete and no balance credit
    // in this route.
    res.json({ success: true, txn, message: `Payment request sent via ${method}. Complete the payment from your ${method} app using reference: ${txn.id}. Your balance will be credited once the payment is confirmed.` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

router.post('/convert', authenticateToken, async (req, res) => {
  try {
    const { fromCurrency, toCurrency, amount } = req.body;
    const user = await User.findOne({ id: req.user.id });
    if (!user) return res.status(404).json({ error: 'User not found' });

    const rates = {
      'taka_to_goldenCoins': 10,
      'goldenCoins_to_taka': 5,
      'ap_to_taka': 100,
      'taka_to_ap': 1
    };

    const rateKey = `${fromCurrency}_to_${toCurrency}`;
    const rate = rates[rateKey];
    if (!rate) return res.status(400).json({ error: 'Invalid conversion pair' });
    if (!amount || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Invalid amount' });
    }
    // Whole-unit conversions only: a fractional amount could be rounded
    // in the caller's favour on repeated conversions.
    const wholeAmount = Math.floor(amount);
    if (wholeAmount <= 0) return res.status(400).json({ error: 'Invalid amount' });

    const deductField = fromCurrency === 'taka' ? 'balance_taka' : fromCurrency === 'goldenCoins' ? 'goldenCoins' : 'ap';
    const addField = toCurrency === 'taka' ? 'balance_taka' : toCurrency === 'goldenCoins' ? 'goldenCoins' : 'ap';
    const converted = Math.floor(wholeAmount / rate);
    if (converted <= 0) return res.status(400).json({ error: 'Amount too small to convert.' });

    // H-5: atomic conditional debit — the debit only applies while the
    // balance still covers the amount at update time, and the credit is
    // applied in the SAME update. Two concurrent conversions can no
    // longer both pass a stale JS balance check and overdraw the account.
    // (For `ap` the canonical balance is debited and `balance_ap` is
    // mirrored in the same update so the two never diverge.)
    const inc = { [deductField]: -wholeAmount, [addField]: converted };
    if (deductField === 'ap' || addField === 'ap') {
      // Keep the balance_ap mirror in step with the canonical `ap`.
      if (deductField === 'ap') inc.balance_ap = (inc.balance_ap || 0) - wholeAmount;
      if (addField === 'ap') inc.balance_ap = (inc.balance_ap || 0) + converted;
    }
    const updated = await User.findOneAndUpdate(
      { id: req.user.id, [deductField]: { $gte: wholeAmount } },
      { $inc: inc },
      { new: true }
    );
    if (!updated) {
      return res.status(400).json({ error: 'Insufficient balance' });
    }

    await WalletTransaction.create({
      id: `convert_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      userId: req.user.id, type: 'purchase', method: 'system',
      amount: wholeAmount, currency: fromCurrency, status: 'completed',
      note: `Converted ${wholeAmount} ${fromCurrency} to ${converted} ${toCurrency}`
    });

    res.json({ success: true, message: `Converted ${wholeAmount} ${fromCurrency} to ${converted} ${toCurrency}` });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
