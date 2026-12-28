const fs = require('fs');
const puppeteer = require('puppeteer-core');
const { mapLimit, retry, sleep } = require('./util');
const { matchKey, partNumber } = require('./match');

const SITE = 'https://www.studio7thailand.com/th/';
const HEADERS = { 'User-Agent': 'advice-board-price-compare/1.0' };
const LISTS = [
  'view-all/apple-iphone-series', 'view-all/all-apple-ipad-series', 'view-all/apple-mac-series',
  'collection/iphone-18-pro', 'collection/iphone-duo', 'collection/iphone-17e-series', 'collection/macbook-pro-series',
  'collection/imac-series', 'collection/mac-mini-series', 'collection/mac-studio-series',
  'p?q=iPhone%2017e', 'p?q=MacBook%20Pro', 'p?q=MacBook%20Pro%20M6', 'p?q=PROLED',
];
const BROWSERS = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];

const getHtml = (path) => retry(async () => {
  const res = await fetch(SITE + path, { headers: HEADERS, signal: AbortSignal.timeout(12000) });
  if (res.status === 404) return '';
  if (!res.ok) throw new Error('Studio7 HTTP ' + res.status);
  return res.text();
});

const oldestYear = new Date().getFullYear() - 2;
const isCurrent = (link) => !(link.match(/-(20[12]\d)(?=-)/g) || []).some((y) => Number(y.slice(1)) < oldestYear);
const DEVICE = '(?:iphone|ipad|mac|imac)';
const LINK = new RegExp(`/th/p/(?:[a-z0-9-]+/)*(apple-${DEVICE}[a-z0-9-]*_[a-z0-9]{6})`, 'g');
const EMBEDDED = new RegExp(`slug:"(apple-${DEVICE}[a-z0-9-]*)",uid:"([a-z0-9]{6})"`, 'g');
const deviceLinks = (html) => [
  ...[...html.matchAll(LINK)].map((m) => m[1]),
  ...[...html.matchAll(EMBEDDED)].map((m) => `${m[1]}_${m[2]}`),
].filter(isCurrent);

// The variant list is only loaded by the page's own script, so open each product page once and read what it receives.
async function fetchVariants(links) {
  const executablePath = BROWSERS.find((p) => p && fs.existsSync(p));
  if (!executablePath) throw new Error('Chrome or Edge not found');
  const browser = await puppeteer.launch({ executablePath, headless: true });
  const variants = new Map();
  let failed = [];
  const visit = (list, limit) => mapLimit(list, limit, async (link) => {
    if (variants.has(link.split('_').pop())) return;
    const page = await browser.newPage();
    try {
      await page.setRequestInterception(true);
      page.on('request', (r) => (['image', 'media', 'font'].includes(r.resourceType()) ? r.abort() : r.continue()));
      const response = page.waitForResponse((r) => r.url().includes('/store/product-groups/') && r.request().method() === 'GET' && r.ok(), { timeout: 20000 });
      response.catch(() => {});
      await page.goto(SITE + 'p/' + link, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const body = await (await response).json();
      for (const s of (body.data || body).skus) variants.set(s.uid, s);
    } catch {
      failed.push(link);
    } finally {
      await page.close();
    }
  });
  try {
    await visit(links, 3);
    const again = failed;
    failed = [];
    await visit(again, 2);
  } finally {
    await browser.close();
  }
  console.log(`  Studio7: ${variants.size} variants listed (${failed.length} pages failed)`);
  failed.forEach((link) => console.log('    ' + link));
  return { variants: [...variants.values()], complete: failed.length === 0 };
}

async function fetchOffer(variant) {
  const path = `p/${variant.slug}_${variant.uid}`;
  const html = await getHtml(path);
  for (const [, json] of html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    const data = JSON.parse(json);
    if (data['@type'] !== 'Product' || !data.offers?.price) continue;
    return { name: variant.name, price: Number(data.offers.price), inStock: /InStock$/.test(data.offers.availability || ''), url: SITE + path };
  }
  return null;
}

module.exports = async function fetchStudio7(adviceItems, knownUrls = []) {
  const pages = await mapLimit(LISTS, 3, (list) => getHtml(list).catch((e) => {
    console.error(`  ! Studio7 list skipped: ${list} (${e.message})`);
    return '';
  }));
  // Studio7's list pages sometimes hang, so products found last time are always checked too.
  const known = knownUrls.map((url) => url.split('/').pop());
  const links = [...new Set([...pages.flatMap(deviceLinks), ...known])];
  const wanted = new Set(adviceItems.flatMap((i) => [partNumber(i.name), i.category === 'macbook' ? null : matchKey(i.name)]).filter(Boolean));
  const listing = await fetchVariants(links);
  const variants = listing.variants.filter((v) => v.is_active && v.type === 'Normal' && v.available_stock > 0);

  const offers = new Map();
  const targets = variants
    .map((v) => ({ v, key: partNumber(v.sku) || matchKey(v.name) }))
    .filter(({ key }) => key && wanted.has(key));
  let failed = 0;
  await mapLimit(targets, 4, async ({ v, key }) => {
    const offer = await fetchOffer(v).catch(() => {
      failed++;
      return null;
    });
    if (offer?.inStock) offers.set(key, offer);
    await sleep(150);
  });
  console.log(`  Studio7: ${offers.size} of ${targets.length} matching variants in stock (${failed} price pages failed)`);
  offers.partial = !listing.complete || failed > 0 || pages.includes('');
  return offers;
};
