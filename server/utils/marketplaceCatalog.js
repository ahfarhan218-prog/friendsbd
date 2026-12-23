// FriendsBD official Marketplace seed catalog.
//
// Exactly 300 deterministic items (fbd_mkt_001 .. fbd_mkt_300), all sold by
// FriendsBD. The catalog is generated from the compact category definitions
// below (17 base items x Classic/Premium editions per category) so ids,
// prices, stock and featured flags never change between runs or deploys.
// No randomness, no Date.now(): seeding this catalog twice is idempotent
// by id.
//
// Category counts are balanced: balls/coins/badges have 34 items and the
// other six categories have 33 (34*3 + 33*6 = 300).
//
// Prices use one shared value score per item (base-item tier + edition),
// mapped into the range of whichever currency the item is priced in, so a
// high-tier item costs near the top of its currency range and a starter
// item near the bottom, whichever currency it uses:
//   plusses 50-1500, goldenCoins 5-300, silverPoints 20-600, ap 300-1500.
// Currencies rotate evenly: exactly 75 items per currency.

const PRICE_RANGES = {
  plusses: { min: 50, max: 1500, step: 10 },
  goldenCoins: { min: 5, max: 300, step: 1 },
  silverPoints: { min: 20, max: 600, step: 5 },
  ap: { min: 300, max: 1500, step: 10 },
};

const CURRENCIES = Object.keys(PRICE_RANGES);

const EDITIONS = [
  { name: 'Classic', score: 0, blurb: 'Classic edition' },
  { name: 'Premium', score: 0.35, blurb: 'Premium edition with extra shine' },
];

// items are ordered low tier -> high tier; position feeds the value score.
// expiryDays: null means the listing/item does not expire.
const CATEGORY_DEFINITIONS = [
  {
    key: 'balls',
    label: 'Balls',
    type: 'ball',
    icon: '🔴',
    expiryCycle: [14, 30, 30, 60, 90],
    benefit: 'Use it in Monster Catcher hunts to improve your catch chance.',
    items: [
      ['Starter Color Ball', '🔴'],
      ['Meadow Color Ball', '🟢'],
      ['Ocean Color Ball', '🔵'],
      ['Sunset Color Ball', '🟠'],
      ['Berry Color Ball', '🟣'],
      ['Mint Color Ball', '🟢'],
      ['Sky Color Ball', '🔵'],
      ['Rose Color Ball', '🌸'],
      ['Amber Color Ball', '🟡'],
      ['Violet Color Ball', '🟣'],
      ['Coral Color Ball', '🪸'],
      ['Emerald Color Ball', '💚'],
      ['Sapphire Color Ball', '💙'],
      ['Ruby Color Ball', '❤️'],
      ['Golden Ball', '🌕'],
      ['Golden Ball Trio Pack', '✨'],
      ['Golden Ball Vault Pack', '🏆'],
    ],
  },
  {
    key: 'coins',
    label: 'Coins',
    type: 'coin',
    icon: '🪙',
    expiryCycle: [30, 60, 90, null],
    benefit: 'A handy coin pack for Marketplace shopping and site features.',
    items: [
      ['Pocket Silver Coins', '🪙'],
      ['Silver Coin Pouch', '👛'],
      ['Silver Coin Stack', '🪙'],
      ['Silver Coin Bundle', '💰'],
      ['Silver Coin Chest', '🧰'],
      ['Pocket Gold Coins', '🟡'],
      ['Gold Coin Pouch', '👛'],
      ['Gold Coin Stack', '🪙'],
      ['Gold Coin Bundle', '💰'],
      ['Gold Coin Chest', '🧰'],
      ['Mixed Coin Pack', '🪙'],
      ['Treasure Coin Pack', '💎'],
      ['Royal Coin Pack', '👑'],
      ['Imperial Coin Vault', '🏦'],
      ['Dragon Coin Hoard', '🐉'],
      ['Crown Jewel Coins', '💎'],
      ['Legendary Coin Treasury', '🏆'],
    ],
  },
  {
    key: 'badges',
    label: 'Badges',
    type: 'badge',
    icon: '🏅',
    expiryCycle: [null],
    benefit: 'Show it on your profile to stand out in the community.',
    items: [
      ['Welcome Badge', '👋'],
      ['Friendly Badge', '😊'],
      ['Helper Badge', '🤝'],
      ['Active Member Badge', '⚡'],
      ['Quiz Star Badge', '⭐'],
      ['Shout Star Badge', '📣'],
      ['Forum Voice Badge', '💬'],
      ['Night Owl Badge', '🦉'],
      ['Early Bird Badge', '🐦'],
      ['Streak Keeper Badge', '🔥'],
      ['Monster Hunter Badge', '🎯'],
      ['District Champion Badge', '🗺️'],
      ['Community Hero Badge', '🦸'],
      ['Gold Member Badge', '🥇'],
      ['Elite Member Badge', '💎'],
      ['Legend Badge', '👑'],
      ['Grand Legend Badge', '🏆'],
    ],
  },
  {
    key: 'frames',
    label: 'Frames',
    type: 'frame',
    icon: '🖼️',
    expiryCycle: [30, 60, 90, null],
    benefit: 'Decorate your profile picture with this frame.',
    items: [
      ['Simple Blue Frame', '🔵'],
      ['Meadow Green Frame', '🟢'],
      ['Sunset Orange Frame', '🌅'],
      ['Rose Pink Frame', '🌸'],
      ['Ocean Wave Frame', '🌊'],
      ['Starlight Frame', '✨'],
      ['Rainbow Frame', '🌈'],
      ['Flame Frame', '🔥'],
      ['Ice Crystal Frame', '❄️'],
      ['Emerald Frame', '💚'],
      ['Sapphire Frame', '💙'],
      ['Ruby Frame', '❤️'],
      ['Golden Frame', '🟡'],
      ['Royal Crown Frame', '👑'],
      ['Diamond Frame', '💎'],
      ['Galaxy Frame', '🌌'],
      ['Legendary Aura Frame', '🏆'],
    ],
  },
  {
    key: 'themes',
    label: 'Themes',
    type: 'theme',
    icon: '🎨',
    expiryCycle: [30, 60, 90, null],
    benefit: 'Give your profile a fresh look with this theme.',
    items: [
      ['Sky Blue Theme', '🔵'],
      ['Meadow Theme', '🌿'],
      ['Sunset Theme', '🌅'],
      ['Rose Garden Theme', '🌹'],
      ['Ocean Deep Theme', '🌊'],
      ['Midnight Theme', '🌙'],
      ['Candy Pop Theme', '🍬'],
      ['Autumn Leaves Theme', '🍂'],
      ['Winter Snow Theme', '❄️'],
      ['Emerald Forest Theme', '🌲'],
      ['Royal Navy Theme', '⚓'],
      ['Golden Hour Theme', '🌇'],
      ['Neon City Theme', '🌆'],
      ['Galaxy Night Theme', '🌌'],
      ['Diamond Shine Theme', '💎'],
      ['Royal Palace Theme', '🏰'],
      ['Legendary Aurora Theme', '🌠'],
    ],
  },
  {
    key: 'gifts',
    label: 'Gifts',
    type: 'gift',
    icon: '🎁',
    expiryCycle: [7, 14, 30, 60],
    benefit: 'Send it to a friend to make their day.',
    items: [
      ['Friendly Flower Gift', '🌸'],
      ['Sweet Candy Gift', '🍬'],
      ['Warm Coffee Gift', '☕'],
      ['Birthday Cake Gift', '🎂'],
      ['Balloon Bunch Gift', '🎈'],
      ['Teddy Bear Gift', '🧸'],
      ['Chocolate Box Gift', '🍫'],
      ['Rose Bouquet Gift', '🌹'],
      ['Lucky Charm Gift', '🍀'],
      ['Music Box Gift', '🎵'],
      ['Star Lantern Gift', '🏮'],
      ['Crystal Heart Gift', '💖'],
      ['Golden Rose Gift', '🌹'],
      ['Treasure Box Gift', '🎁'],
      ['Royal Gift Hamper', '🧺'],
      ['Diamond Heart Gift', '💎'],
      ['Grand Celebration Hamper', '🎉'],
    ],
  },
  {
    key: 'monsters',
    label: 'Monsters',
    type: 'monster',
    icon: '👾',
    expiryCycle: [60, 90, null],
    benefit: 'Add this monster to your Monster Catcher collection.',
    items: [
      ['Sproutling Monster', '🌱'],
      ['Bubblefin Monster', '🫧'],
      ['Ember Cub Monster', '🔥'],
      ['Pebbleback Monster', '🪨'],
      ['Mistwing Monster', '🦋'],
      ['Thornpaw Monster', '🐾'],
      ['Frostbite Monster', '❄️'],
      ['Stormtail Monster', '⚡'],
      ['Shadowfox Monster', '🦊'],
      ['Crystalhorn Monster', '🦄'],
      ['Magma Golem Monster', '🌋'],
      ['Tide Serpent Monster', '🐍'],
      ['Golden Griffin Monster', '🦅'],
      ['Void Dragon Monster', '🐉'],
      ['Celestial Phoenix Monster', '🔥'],
      ['Ancient Titan Monster', '🗿'],
      ['Mythic World Dragon', '🐲'],
    ],
  },
  {
    key: 'boosts',
    label: 'Boosts',
    type: 'boost',
    icon: '🚀',
    expiryCycle: [7, 14, 30],
    benefit: 'Activate it to boost your progress for a limited time.',
    items: [
      ['Starter XP Boost', '⭐'],
      ['AP Boost', '⚡'],
      ['Plusses Boost', '➕'],
      ['Online Time Boost', '🕐'],
      ['Shout Spotlight Boost', '📣'],
      ['Profile Views Boost', '👀'],
      ['Quiz Focus Boost', '🧠'],
      ['Monster Luck Boost', '🍀'],
      ['District Power Boost', '🗺️'],
      ['Streak Shield Boost', '🛡️'],
      ['Coin Magnet Boost', '🧲'],
      ['Double Reward Boost', '✖️'],
      ['Elite XP Boost', '💎'],
      ['Mega AP Boost', '🔥'],
      ['Golden Hour Boost', '🌟'],
      ['Champion Boost', '🏆'],
      ['Ultimate Legend Boost', '👑'],
    ],
  },
  {
    key: 'collectibles',
    label: 'Collectibles',
    type: 'collectible',
    icon: '💎',
    expiryCycle: [null],
    benefit: 'A collectible keepsake for your FriendsBD showcase.',
    items: [
      ['FriendsBD Sticker Pack', '🏷️'],
      ['Community Postcard', '✉️'],
      ['District Map Poster', '🗺️'],
      ['Monster Catcher Card', '🃏'],
      ['Quiz Champion Card', '🏅'],
      ['Golden Shout Card', '📣'],
      ['Anniversary Coin Keepsake', '🪙'],
      ['Crystal Ball Keepsake', '🔮'],
      ['Emerald Gem Collectible', '💚'],
      ['Sapphire Gem Collectible', '💙'],
      ['Ruby Gem Collectible', '❤️'],
      ['Golden Trophy Collectible', '🏆'],
      ['Royal Crown Collectible', '👑'],
      ['Diamond Star Collectible', '⭐'],
      ['Dragon Egg Collectible', '🥚'],
      ['Ancient Relic Collectible', '🏺'],
      ['Legendary Crown Jewel', '💎'],
    ],
  },
];

const CATEGORIES = CATEGORY_DEFINITIONS.map(({ key, label, type, icon }) => ({
  key,
  label,
  type,
  icon,
}));

const TOTAL_ITEMS = 300;
// First three categories carry one extra item so counts stay balanced.
const EXTRA_ITEM_CATEGORIES = 3;

function priceFor(currency, score, seed) {
  const { min, max, step } = PRICE_RANGES[currency];
  // Small deterministic jitter (+/-2% of range) so prices are not a plain
  // ladder, clamped back into the currency range.
  const jitter = (((seed * 37) % 41) - 20) / 1000;
  const raw = min + Math.min(1, Math.max(0, score + jitter)) * (max - min);
  const rounded = Math.round(raw / step) * step;
  return Math.min(max, Math.max(min, rounded));
}

const LEGACY_FAKE_SALES_BY_ID = {};

function buildCatalog() {
  const catalog = [];
  let number = 0;

  CATEGORY_DEFINITIONS.forEach((definition, categoryIndex) => {
    const targetCount =
      Math.floor(TOTAL_ITEMS / CATEGORY_DEFINITIONS.length) +
      (categoryIndex < EXTRA_ITEM_CATEGORIES ? 1 : 0);
    let inCategory = 0;

    definition.items.forEach(([baseTitle, icon], baseIndex) => {
      EDITIONS.forEach((edition, editionIndex) => {
        if (inCategory >= targetCount) return;
        number += 1;
        inCategory += 1;

        // 0 (starter Classic) .. 1 (top-tier Premium).
        const score =
          (baseIndex / (definition.items.length - 1)) * (1 - EDITIONS[1].score) +
          edition.score;
        const currency = CURRENCIES[(number - 1) % CURRENCIES.length];
        const stock = Math.min(
          500,
          Math.max(25, Math.round((500 - score * 450 + ((number * 29) % 41) - 20) / 5) * 5)
        );
        const expiryDays =
          definition.expiryCycle[(baseIndex + editionIndex) % definition.expiryCycle.length];

        const id = `fbd_mkt_${String(number).padStart(3, '0')}`;
        // The first official seed incorrectly invented a salesCount from
        // this formula. Keep the exact baseline solely so the server can
        // subtract it once from already-seeded rows, preserving increments
        // from real completed purchases. It is never catalog/display data.
        LEGACY_FAKE_SALES_BY_ID[id] =
          Math.round((1 - score) * 800 + ((number * 13) % 120));

        catalog.push({
          id,
          sellerId: 'friendsbd_official',
          sellerName: 'FriendsBD',
          sellerOfficial: true,
          title: `${edition.name} ${baseTitle}`,
          description:
            `${edition.blurb} ${baseTitle} from the official FriendsBD store. ` +
            definition.benefit,
          icon,
          emoji: icon,
          imageUrl: '',
          category: definition.key,
          type: definition.type,
          price: priceFor(currency, score, number),
          currency,
          stock,
          quantity: stock,
          expiryDays,
          featured: number % 10 === 0,
          // No reviews or completed purchases exist at seed time.
          rating: 0,
          salesCount: 0,
          salesCountVersion: 1,
          reportCount: 0,
          status: 'active',
        });
      });
    });
  });

  return catalog;
}

const MARKETPLACE_CATALOG = buildCatalog();

// Validates a catalog (defaults to the official one). Returns
// { valid, errors, count, categoryCounts, currencyCounts, featuredCount }
// instead of throwing, so seeders/tests can report every problem at once.
function validateMarketplaceCatalog(catalog = MARKETPLACE_CATALOG) {
  const errors = [];
  const categoryCounts = {};
  const currencyCounts = {};
  let featuredCount = 0;

  if (!Array.isArray(catalog)) {
    return { valid: false, errors: ['Catalog is not an array.'], count: 0, categoryCounts, currencyCounts, featuredCount };
  }
  if (catalog.length !== TOTAL_ITEMS) {
    errors.push(`Expected exactly ${TOTAL_ITEMS} items, got ${catalog.length}.`);
  }

  const ids = new Set();
  const titles = new Set();
  const knownCategories = new Set(CATEGORIES.map((c) => c.key));

  catalog.forEach((item, index) => {
    const expectedId = `fbd_mkt_${String(index + 1).padStart(3, '0')}`;
    const where = item && item.id ? item.id : `index ${index}`;
    if (!item || typeof item !== 'object') {
      errors.push(`${where}: item is not an object.`);
      return;
    }
    if (item.id !== expectedId) errors.push(`${where}: expected id ${expectedId}.`);
    if (ids.has(item.id)) errors.push(`${where}: duplicate id.`);
    ids.add(item.id);
    if (titles.has(item.title)) errors.push(`${where}: duplicate title "${item.title}".`);
    titles.add(item.title);

    if (item.sellerName !== 'FriendsBD' || item.sellerOfficial !== true) {
      errors.push(`${where}: seller must be official FriendsBD.`);
    }
    if (!item.title || !item.description || !item.icon || !item.emoji) {
      errors.push(`${where}: title, description, icon and emoji are required.`);
    }
    if (!knownCategories.has(item.category)) {
      errors.push(`${where}: unknown category "${item.category}".`);
    } else {
      categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    }
    if (!item.type) errors.push(`${where}: type is required.`);

    const range = PRICE_RANGES[item.currency];
    if (!range) {
      errors.push(`${where}: unknown currency "${item.currency}".`);
    } else {
      currencyCounts[item.currency] = (currencyCounts[item.currency] || 0) + 1;
      if (!Number.isFinite(item.price) || item.price < range.min || item.price > range.max) {
        errors.push(
          `${where}: price ${item.price} outside ${item.currency} range ${range.min}-${range.max}.`
        );
      }
    }

    if (!Number.isInteger(item.stock) || item.stock < 0) {
      errors.push(`${where}: stock must be a non-negative integer.`);
    }
    if (
      item.expiryDays !== null &&
      (!Number.isInteger(item.expiryDays) || item.expiryDays <= 0)
    ) {
      errors.push(`${where}: expiryDays must be null or a positive integer.`);
    }
    if (item.rating !== 0 || item.salesCount !== 0 || item.salesCountVersion !== 1) {
      errors.push(`${where}: seeded rating/salesCount must start at 0 (real counters only).`);
    }
    if (typeof item.featured !== 'boolean') {
      errors.push(`${where}: featured must be a boolean.`);
    } else if (item.featured) {
      featuredCount += 1;
    }
  });

  const counts = CATEGORIES.map((c) => categoryCounts[c.key] || 0);
  if (counts.some((count) => count === 0)) {
    errors.push('Every category must have at least one item.');
  } else if (Math.max(...counts) - Math.min(...counts) > 1) {
    errors.push(`Category counts are not balanced: ${JSON.stringify(categoryCounts)}.`);
  }
  if (featuredCount === 0) errors.push('At least one item must be featured.');

  return {
    valid: errors.length === 0,
    errors,
    count: catalog.length,
    categoryCounts,
    currencyCounts,
    featuredCount,
  };
}

module.exports = {
  MARKETPLACE_CATALOG,
  marketplaceCatalog: MARKETPLACE_CATALOG,
  catalog: MARKETPLACE_CATALOG,
  MARKETPLACE_CATEGORIES: CATEGORIES,
  categories: CATEGORIES,
  CATEGORIES,
  PRICE_RANGES,
  CURRENCIES,
  TOTAL_ITEMS,
  LEGACY_FAKE_SALES_BY_ID,
  validateMarketplaceCatalog,
  validateCatalog: validateMarketplaceCatalog,
  validate: validateMarketplaceCatalog,
};
