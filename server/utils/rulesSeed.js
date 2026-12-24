// Rules seed + one-time migrations (2026-12-24). Inserts the catalog
// in server/data/rulesSeed.json exactly once: SiteConfig
// .rulesSeedVersion is the marker, so an admin edit, deactivation or
// deletion is never undone by a restart, and a second run seeds
// nothing. Version 2 renames the example people/teams inside the
// already-seeded Quiz/Winner rules to Hasu, ShahRiaR, Robin and
// Farhan — token replacement only, so any other admin edit in the
// same body is preserved and deleted rules stay deleted. Public GET
// /api/rules also calls this lazily (serverless cold starts have no
// startup timers). Concurrent calls share one promise; every insert
// is $setOnInsert by seedKey, so a race cannot duplicate a rule.
const Rule = require('../models/Rule');
const SiteConfig = require('../models/SiteConfig');

const RULES_SEED_VERSION = 2;
let seedPromise = null;

// Example-name renames, scoped by rule slug so a token like "BS" is
// only touched where it was an example team name. Factual example
// answers (e.g. Brain Storm's actor/singer chain, dictionary names)
// are deliberately not renamed.
const QUIZ_EXAMPLE_NAME_REPLACEMENTS = {
  'beat-the-bet': [
    [/\bTeam FTR\b/g, 'Team Hasu'],
    [/\bTeam BS\b/g, 'Team Farhan'],
    [/\bFTR\b/g, 'Hasu'],
    [/\bBS\b/g, 'Farhan'],
    [/\bRishad\b/g, 'Hasu'],
    [/\bAdvisory\b/g, 'ShahRiaR'],
    [/\bRhythmic\b/g, 'Robin'],
  ],
  'winner-rewards': [
    [/\bSabbir\b/g, 'Hasu'],
    [/\bEsha\b/g, 'ShahRiaR'],
    [/\bFardin\b/g, 'Robin'],
    [/\b[Jj]uned\b/g, 'Farhan'],
  ],
  'restricted-words': [[/\bDavid\b/g, 'Farhan']],
  'search-the-song': [[/#ROBiN#/g, '#Robin#']],
  'search-in-the-site': [
    [/#King#/g, '#ShahRiaR#'],
    [/#KinG#/g, '#ShahRiaR#'],
  ],
};

function replaceQuizExampleNames(slug, text) {
  let out = String(text == null ? '' : text);
  for (const [pattern, replacement] of QUIZ_EXAMPLE_NAME_REPLACEMENTS[slug] || []) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

// Version 1 -> 2: rename example names in the seeded Quiz/Winner
// rows already in the DB. Admin-created rules (seedKey '') are not
// touched; bodies are rewritten only when a name token changed.
async function migrateQuizExampleNames() {
  const rows = await Rule.find({
    tab: { $in: ['quiz', 'winner'] },
    seedKey: { $ne: '' },
    slug: { $in: Object.keys(QUIZ_EXAMPLE_NAME_REPLACEMENTS) },
  }).select('id slug bodyEn bodyBn').lean();
  let migrated = 0;
  for (const row of rows) {
    const bodyEn = replaceQuizExampleNames(row.slug, row.bodyEn);
    const bodyBn = replaceQuizExampleNames(row.slug, row.bodyBn);
    if (bodyEn === (row.bodyEn || '') && bodyBn === (row.bodyBn || '')) continue;
    await Rule.updateOne(
      { id: row.id },
      { $set: { bodyEn, bodyBn, updatedAt: Date.now() } },
    );
    migrated += 1;
  }
  return migrated;
}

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
    const version = Number(cfg?.rulesSeedVersion || 0);
    if (version >= RULES_SEED_VERSION) {
      return { seeded: 0, already: true };
    }
    if (version >= 1) {
      // Catalog already seeded: only the v2 example-name migration
      // runs, never a reseed (admin deletions/edits stay as they are).
      const migrated = await migrateQuizExampleNames();
      await SiteConfig.updateOne(
        { id: 'site' },
        { $set: { rulesSeedVersion: RULES_SEED_VERSION } },
        { upsert: true },
      );
      return { seeded: 0, migrated, already: false };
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

module.exports = {
  seedRules, RULES_SEED_VERSION, loadCatalog,
  replaceQuizExampleNames, migrateQuizExampleNames,
};
