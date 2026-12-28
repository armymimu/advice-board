const fs = require('fs');
const path = require('path');
const fetchAdvice = require('./advice');
const fetchIstudio = require('./istudio');
const fetchStudio7 = require('./studio7');
const { matchKey, partNumber, describe } = require('./match');

const OUT = path.join(__dirname, '..', 'docs', 'prices.json');
const MIN_KEEP_RATIO = 0.6;
// `node collector/run.js istudio` refreshes Advice and that one shop, keeping the other's last prices.
const only = process.argv.slice(2);

const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { shops: {}, items: [] };
const previousByCode = new Map(previous.items.map((i) => [i.code, i]));

function toOffer(o) {
  return { price: o.price, inStock: o.inStock, url: o.url, ...(o.slow ? { slow: true } : {}) };
}

async function competitor(shop, run, keysOf, advice) {
  const lastCount = previous.items.filter((i) => i.offers[shop]).length;
  const keepLast = () => ({
    matched: new Map(advice.map((i) => [i.code, previousByCode.get(i.code)?.offers[shop]]).filter(([, o]) => o)),
    fetchedAt: previous.shops[shop]?.fetchedAt || null,
    partial: previous.shops[shop]?.partial,
  });
  if (only.length && !only.includes(shop)) return keepLast();
  try {
    const offers = await run();
    const matched = new Map();
    for (const item of advice) {
      const offer = keysOf(item).map((k) => k && offers.get(k)).find(Boolean);
      if (offer) matched.set(item.code, toOffer(offer));
    }
    if (matched.size < lastCount * MIN_KEEP_RATIO || matched.size === 0) {
      throw new Error(`only ${matched.size} matches, last time ${lastCount}`);
    }
    return { matched, fetchedAt: offers.fetchedAt || Date.now(), partial: offers.partial };
  } catch (e) {
    console.error(`  ! ${shop} failed, keeping its last prices: ${e.message}`);
    return keepLast();
  }
}

(async () => {
  console.log('Fetching Advice...');
  const advice = await fetchAdvice();
  if (advice.length < previous.items.length * MIN_KEEP_RATIO) {
    throw new Error(`Advice returned only ${advice.length} items, last time ${previous.items.length}`);
  }
  const adviceAt = Date.now();
  const apple = advice.filter((i) => i.category !== 'android');
  const statuses = {};
  advice.forEach((i) => { statuses[i.status] = (statuses[i.status] || 0) + 1; });
  console.log('  Advice statuses:', JSON.stringify(statuses));
  // Advice sometimes lists one part number under two colours; such a number cannot identify a product.
  const partCounts = {};
  apple.forEach((i) => { partCounts[partNumber(i.name)] = (partCounts[partNumber(i.name)] || 0) + 1; });
  const uniquePart = (i) => (partCounts[partNumber(i.name)] === 1 ? partNumber(i.name) : null);

  console.log('Fetching Studio7 and iStudio (about 3 minutes)...');
  const [studio7, istudio] = await Promise.all([
    competitor('studio7', () => fetchStudio7(apple, previous.items.map((i) => i.offers.studio7?.url).filter(Boolean)), (i) => [uniquePart(i), i.category === 'macbook' ? null : matchKey(i.name)], apple),
    competitor('istudio', fetchIstudio, (i) => [uniquePart(i)], apple),
  ]);

  const items = advice.map((i) => {
    const offers = { advice: toOffer(i) };
    if (studio7.matched.has(i.code)) offers.studio7 = studio7.matched.get(i.code);
    if (istudio.matched.has(i.code)) offers.istudio = istudio.matched.get(i.code);
    return { code: i.code, category: i.category, name: i.name, ...describe(i), offers };
  });
  const shops = {
    advice: { name: 'Advice', fetchedAt: adviceAt },
    studio7: { name: 'Studio7', fetchedAt: studio7.fetchedAt, partial: studio7.partial },
    istudio: { name: 'iStudio by SPVi', fetchedAt: istudio.fetchedAt, partial: istudio.partial },
  };
  fs.writeFileSync(OUT + '.tmp', JSON.stringify({ shops, items }));
  fs.renameSync(OUT + '.tmp', OUT);
  console.log(`Saved ${items.length} items (Studio7 matched ${studio7.matched.size}, iStudio matched ${istudio.matched.size})`);
})().catch((e) => {
  console.error('Update failed, old prices kept:', e.message);
  process.exit(1);
});
