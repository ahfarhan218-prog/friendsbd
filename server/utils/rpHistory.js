// Canonical RP history (2026-12-23, user rule: "Profile A Rp Jekhane
// thekei Pak Na Keno Tar History Thakbe" — wherever RP comes from, its
// history must show on Profile).
//
// Every RP credit/debit path records ONE ReputationLog row through
// recordRpHistory(): signed amount, source type, human reason, actor
// name (host/admin/system where relevant), balance after, reference id
// and an idempotency key so a retry/replay can never double-record.
//
// buildRpHistory() is the pure read-side merge used by the profile
// endpoint: canonical logs + legacy sources that already existed
// before this rule (RewardApproval rows, WalletTransaction RP rows,
// TemplatePurchase RP rows), de-duplicated against the canonical rows
// by reference/idempotency key. Past RP whose source was never
// recorded anywhere is NOT fabricated: it surfaces as one clearly
// labelled legacy-balance remainder (current balance minus the sum of
// every recorded entry), so the history always reconciles to the
// balance without inventing a source.
const ReputationLog = require('../models/ReputationLog');

const SOURCE_LABELS = {
  manual_reward: 'Manual Reward',
  quiz_reward: 'Quiz Reward',
  forum_reward: 'Forum Reward',
  reward_revoked: 'Reward Revoked',
  admin_grant: 'Admin Grant',
  admin_adjust: 'Admin Adjustment',
  admin_set: 'Admin Adjustment',
  reputation_award: 'Reputation Award',
  duel_win: 'Duel Win',
  elite_monthly_gift: 'Elite Monthly Gift',
  elite_anniversary_gift: 'Elite Anniversary Gift',
  elite_upgrade: 'Elite Upgrade',
  elite_upgrade_refund: 'Elite Upgrade Refund',
  lotto_prize: 'Lotto Prize',
  moderator_task: 'Moderator Task Reward',
  converter: 'Currency Converter',
  shop_purchase: 'Profile Shop',
  rp_cosmetic: 'RP Cosmetic',
  template_purchase: 'Template Purchase',
  verified_tick: 'Verified Tick',
  season_prize: 'Season Prize',
  magic_mystery_castle: 'Magic Mystery Castle',
  legacy_balance: 'Earlier Balance',
};

function sourceLabel(sourceType) {
  return SOURCE_LABELS[sourceType] || String(sourceType || 'RP').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

let seq = 0;
function newKey(prefix) {
  seq = (seq + 1) % 100000;
  return `${prefix || 'rp'}:${Date.now()}:${seq}:${Math.random().toString(36).slice(2, 8)}`;
}

// Record one RP movement. Best-effort by design (a history write must
// never roll back a balance that already moved), but idempotent: the
// same idempotencyKey always lands as a single row ($setOnInsert
// upsert + unique sparse index on the model).
async function recordRpHistory(entry) {
  const amount = Number(entry && entry.amount);
  if (!entry || !entry.userId || !Number.isFinite(amount) || amount === 0) return null;
  const sourceType = String(entry.sourceType || 'manual_reward');
  const idempotencyKey = String(entry.idempotencyKey || newKey(sourceType));
  const referenceId = entry.referenceId ? String(entry.referenceId) : idempotencyKey;
  const doc = {
    userId: String(entry.userId),
    action: sourceType,
    points: amount,
    source: entry.sourceLabel || sourceLabel(sourceType),
    sourceId: referenceId,
    description: String(entry.reason || entry.sourceLabel || sourceLabel(sourceType)).slice(0, 500),
    actorId: entry.actorId ? String(entry.actorId) : undefined,
    actorName: entry.actorName ? String(entry.actorName).slice(0, 120) : undefined,
    balanceAfter: Number.isFinite(Number(entry.balanceAfter)) && entry.balanceAfter !== undefined && entry.balanceAfter !== null
      ? Number(entry.balanceAfter) : undefined,
    referenceId,
    idempotencyKey,
    createdAt: Number(entry.createdAt) || Date.now(),
  };
  try {
    return await ReputationLog.findOneAndUpdate(
      { idempotencyKey },
      { $setOnInsert: doc },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
  } catch (e) {
    // Duplicate (userId, action, sourceId) from a concurrent retry is
    // the same single history row — not an error worth surfacing.
    if (e && e.code === 11000) return null;
    console.warn('RP history log failed (non-fatal):', e.message);
    return null;
  }
}

function publicEntry(e) {
  // Public shape only: no actor internal id, no idempotency key, no
  // certificate payload. RP + wallet balances are already public.
  return {
    id: e.id,
    userId: e.userId,
    amount: e.amount,
    sourceType: e.sourceType,
    sourceLabel: e.sourceLabel || sourceLabel(e.sourceType),
    reason: e.reason || '',
    actorName: e.actorName || null,
    balanceAfter: e.balanceAfter === undefined ? null : e.balanceAfter,
    referenceId: e.referenceId || null,
    createdAt: e.createdAt || null,
  };
}

// Pure merge of every recorded RP source for one user. Inputs are lean
// rows; output is newest-first public entries (before pagination).
function buildRpHistory({ userId, balance, logs = [], approvals = [], walletTransactions = [], templatePurchases = [] } = {}) {
  const entries = [];
  const seenKeys = new Set();
  const seenRefs = new Set();

  for (const log of logs || []) {
    const amount = Number(log.points);
    if (!Number.isFinite(amount) || amount === 0) continue;
    if (log.idempotencyKey) seenKeys.add(String(log.idempotencyKey));
    if (log.referenceId || log.sourceId) seenRefs.add(`${log.action}:${log.referenceId || log.sourceId}`);
    entries.push({
      id: `log:${log._id || log.id || log.idempotencyKey || `${log.action}:${log.sourceId}:${log.createdAt}`}`,
      userId,
      amount,
      sourceType: log.action || 'reputation_award',
      sourceLabel: log.source || sourceLabel(log.action),
      reason: log.description || log.source || '',
      actorName: log.actorName || null,
      balanceAfter: log.balanceAfter === undefined ? null : log.balanceAfter,
      referenceId: log.referenceId || log.sourceId || null,
      createdAt: Number(log.createdAt) || 0,
    });
  }

  // Legacy manual rewards: the RewardApproval row itself is the
  // durable record (reason auto-generated, e.g. "1st Winner Of …").
  for (const a of approvals || []) {
    const rpAmount = Number(a.rp_amount) || 0;
    if (!rpAmount) continue;
    const isAdd = a.transaction_type !== 'MINUS';
    const approveKey = `reward-approval:${a.id}:approve`;
    if ((a.status === 'Approved' || a.status === 'Revoked') && !seenKeys.has(approveKey)) {
      const sourceType = a.forum_thread_id ? 'forum_reward' : a.quiz_id ? 'quiz_reward' : 'manual_reward';
      entries.push({
        id: `approval:${a.id}:approve`,
        userId,
        amount: isAdd ? rpAmount : -rpAmount,
        sourceType,
        sourceLabel: sourceLabel(sourceType),
        reason: a.reason || a.quiz_title || a.forum_thread_title || 'Manual RP reward',
        actorName: a.approved_by_username || a.requested_by_username || null,
        balanceAfter: null,
        referenceId: a.id,
        createdAt: Number(a.actioned_at || a.created_at) || 0,
      });
    }
    const revokeKey = `reward-approval:${a.id}:revoke`;
    if (a.status === 'Revoked' && !seenKeys.has(revokeKey)) {
      entries.push({
        id: `approval:${a.id}:revoke`,
        userId,
        amount: -rpAmount,
        sourceType: 'reward_revoked',
        sourceLabel: sourceLabel('reward_revoked'),
        reason: a.revokeReason ? `Reward revoked: ${a.revokeReason}` : 'Reward revoked by Admin',
        actorName: null,
        balanceAfter: null,
        referenceId: a.id,
        createdAt: Number(a.revokedAt || a.actioned_at || a.created_at) || 0,
      });
    }
  }

  // Legacy wallet rows already carrying RP (converter out, shop spends
  // via utils/economy logSpend). Converter rows store the spent amount
  // positive; purchase rows store it negative.
  for (const t of walletTransactions || []) {
    if (t.currency !== 'reputation_points' || (t.status && t.status !== 'completed')) continue;
    if (seenRefs.has(`converter:${t.id}`) || seenRefs.has(`shop_purchase:${t.id}`)) continue;
    if ([...seenKeys].some(k => k.endsWith(`:${t.id}`))) continue;
    const raw = Number(t.amount) || 0;
    if (!raw) continue;
    const amount = t.type === 'exchange' ? -Math.abs(raw) : raw;
    const sourceType = t.type === 'exchange' ? 'converter' : 'shop_purchase';
    entries.push({
      id: `wallet:${t.id}`,
      userId,
      amount,
      sourceType,
      sourceLabel: sourceLabel(sourceType),
      reason: t.note || (t.type === 'exchange' ? 'Converted RP' : 'RP purchase'),
      actorName: null,
      balanceAfter: null,
      referenceId: t.id,
      createdAt: Number(t.createdAt) || 0,
    });
  }

  // Legacy template purchases paid in RP.
  for (const p of templatePurchases || []) {
    if (p.currency !== 'RP') continue;
    const ref = String(p._id || p.id || '');
    if (ref && seenRefs.has(`template_purchase:${ref}`)) continue;
    const amount = Number(p.amount) || 0;
    if (!amount) continue;
    entries.push({
      id: `template:${ref || p.purchasedAt}`,
      userId,
      amount: -Math.abs(amount),
      sourceType: 'template_purchase',
      sourceLabel: sourceLabel('template_purchase'),
      reason: `Template purchase: ${p.item || 'template'}`,
      actorName: null,
      balanceAfter: null,
      referenceId: ref || null,
      createdAt: Number(p.purchasedAt) || 0,
    });
  }

  entries.sort((x, y) => (y.createdAt - x.createdAt) || String(y.id).localeCompare(String(x.id)));

  // Reconcile to the live balance without fabricating a source: any
  // remainder is RP that moved before its source was recorded.
  const bal = Number(balance);
  if (Number.isFinite(bal)) {
    const recorded = entries.reduce((sum, e) => sum + e.amount, 0);
    const remainder = bal - recorded;
    if (remainder !== 0) {
      entries.push({
        id: 'legacy:balance',
        userId,
        amount: remainder,
        sourceType: 'legacy_balance',
        sourceLabel: sourceLabel('legacy_balance'),
        reason: 'Earlier RP balance — original source was not recorded',
        actorName: null,
        balanceAfter: null,
        referenceId: null,
        createdAt: 0,
      });
    }
  }

  return entries.map(publicEntry);
}

module.exports = { recordRpHistory, buildRpHistory, sourceLabel, SOURCE_LABELS };
