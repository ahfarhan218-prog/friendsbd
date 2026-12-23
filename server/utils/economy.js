// Atomic economy helpers (site-features build, 2026-12-06).
// Every deduction is a single conditional findOneAndUpdate with a
// balance >= cost guard — no check-then-act race, never trust a
// client-supplied balance. Credits are plain $inc (no guard needed).
// Each deduction also writes a WalletTransaction row (best-effort) so
// the spend is auditable.
const User = require('../models/User');
const WalletTransaction = require('../models/WalletTransaction');
const { recordRpHistory } = require('./rpHistory');

const BALANCE_FIELDS = ['points', 'silverPoints', 'goldenCoins', 'balance_taka', 'reputation_points'];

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

// Atomically deduct `amount` of `field` from a user. Returns the updated
// user doc, or null when the user does not exist or the balance is too
// low. Callers map null -> 400 insufficient (after checking existence).
async function deductBalance(userId, field, amount, note) {
  if (!BALANCE_FIELDS.includes(field)) throw new Error(`Unknown balance field: ${field}`);
  const cost = Math.abs(Number(amount));
  if (!Number.isFinite(cost) || cost <= 0) throw new Error('Invalid amount.');
  const updated = await User.findOneAndUpdate(
    { id: userId, [field]: { $gte: cost } },
    { $inc: { [field]: -cost } },
    { new: true }
  ).lean();
  if (updated) await logSpend(userId, field, cost, note, updated[field]);
  return updated;
}

async function creditBalance(userId, field, amount) {
  if (!BALANCE_FIELDS.includes(field)) throw new Error(`Unknown balance field: ${field}`);
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt === 0) throw new Error('Invalid amount.');
  return User.findOneAndUpdate(
    { id: userId },
    { $inc: { [field]: amt } },
    { new: true }
  ).lean();
}

module.exports = { BALANCE_FIELDS, deductBalance, creditBalance, logSpend };
