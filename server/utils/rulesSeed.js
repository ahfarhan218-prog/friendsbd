// One-time Rules seed (2026-12-24). Inserts the catalog in
// server/data/rulesSeed.json exactly once: SiteConfig.rulesSeedVersion
// is the marker, so an admin edit, deactivation or deletion is never
// undone by a restart, and a second run seeds nothing. Public GET
// /api/rules also calls this lazily (serverless cold starts have no
// startup timers). Concurrent calls share one promise; every insert
// is $setOnInsert by seedKey, so a race cannot duplicate a rule.
const Rule = require('../models/Rule');
const SiteConfig = require('../models/SiteConfig');

const RULES_SEED_VERSION = 1;
let seedPromise = null;

function loadCatalog() {
  try {
    const data = require('../data/rulesSeed.json');
    return Array.isArray(data) ? data : [];
  } catch (e) {
    console.warn('Rules seed catalog unavailable:', e.message);
    return [];
  }
}

async function seedRules() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const cfg = await SiteConfig.findOne({ id: 'site' }).select('rulesSeedVersion').lean();
    if (cfg && Number(cfg.rulesSeedVersion || 0) >= RULES_SEED_VERSION) {
      return { seeded: 0, already: true };
    }
    const catalog = loadCatalog();
    const now = Date.now();
    let seeded = 0;
    for (const raw of catalog) {
      if (!raw || !raw.seedKey || !raw.slug) continue;
      const doc = {
        id: `rule_${raw.seedKey}`,
        seedKey: String(raw.seedKey).slice(0, 80),
        slug: String(raw.slug).slice(0, 80),
        tab: ['site', 'quiz', 'winner'].includes(raw.tab) ? raw.tab : 'site',
        category: String(raw.category || 'General').slice(0, 60),
        icon: String(raw.icon || '📜').slice(0, 16),
        titleEn: String(raw.titleEn || '').slice(0, 160),
        titleBn: String(raw.titleBn || '').slice(0, 160),
        bodyEn: String(raw.bodyEn || '').slice(0, 30000),
        bodyBn: String(raw.bodyBn || '').slice(0, 30000),
        order: Number(raw.order) || 0,
        active: raw.active !== false,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'seed',
      };
      const r = await Rule.updateOne(
        { seedKey: doc.seedKey },
        { $setOnInsert: doc },
        { upsert: true },
      );
      if (r.upsertedCount) seeded += 1;
    }
    await SiteConfig.updateOne(
      { id: 'site' },
      { $set: { rulesSeedVersion: RULES_SEED_VERSION } },
      { upsert: true },
    );
    return { seeded, already: false };
  })().catch((e) => {
    seedPromise = null; // a failed seed may retry on the next request
    throw e;
  });
  return seedPromise;
}

module.exports = { seedRules, RULES_SEED_VERSION, loadCatalog };
