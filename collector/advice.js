const axios = require('axios');
const { mapLimit, retry } = require('./util');

const API = 'https://www.advice.co.th/_advice-api/api/v1.0.0/product/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const ROOTS = ['iphone', 'ipad', 'mac'];

const KEYWORDS = [
  'iphone 18 pro 256gb', 'iphone 18 pro 512gb', 'iphone 18 pro 1tb', 'iphone 18 pro 2tb', 'iphone duo', 'iphone air',
  'iphone 17', 'iphone 17 pro', 'iphone 17 pro max', 'iphone 17e', 'iphone 16', 'iphone 16e', 'iphone 15', 'iphone 13',
  'ipad pro 11 m5', 'ipad pro 13 m5', 'ipad air 11', 'ipad air 13', 'ipad mini', 'ipad a16', 'ipad cellular',
  'macbook neo', 'macbook air 13', 'macbook air 15', 'macbook pro 14', 'macbook pro 16', 'imac', 'mac mini', 'mac studio',
];

async function getToken() {
  const res = await axios.get('https://www.advice.co.th/', { headers: { 'User-Agent': UA }, timeout: 15000 });
  const cookie = res.headers['set-cookie']?.find((c) => c.startsWith('user_token='));
  if (!cookie) throw new Error('Advice did not return a user_token cookie');
  return cookie.split(';')[0].slice('user_token='.length);
}

async function call(token, endpoint, body) {
  return retry(async () => {
    const res = await axios.post(API + endpoint, body, {
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': UA },
      timeout: 20000,
    });
    const groups = Object.values(res.data?.data?.product || {});
    return groups.flatMap((g) => g.product || []);
  });
}

async function pageData(path) {
  const res = await retry(() => axios.get('https://www.advice.co.th/product/' + path, { headers: { 'User-Agent': UA }, timeout: 25000 }));
  const links = [...res.data.matchAll(/href="\/product\/((?:iphone|ipad|mac)\/[^"\/?#]+)/g)].map((m) => m[1]);
  const raw = res.data.match(/id="__NUXT_DATA__">([\s\S]*?)<\/script>/);
  const codes = raw ? JSON.parse(raw[1]).filter((x) => typeof x === 'string' && /^A0\d{6}$/.test(x)) : [];
  return { links, codes };
}

const rootOf = (p) => String(p.product_url || '').split('/')[0];

async function fetchApple(token) {
  const found = new Map();
  const add = (list) => list.forEach((p) => { if (ROOTS.includes(rootOf(p))) found.set(p.code, p); });

  await mapLimit(KEYWORDS, 4, async (keyword) => add(await call(token, 'search', { keyword, sort: 'desc', order: 'popular' })));

  // Search returns at most 15 rows, so the category pages' own code lists tell us what is still missing.
  const paths = new Set([...found.values()].map((p) => p.product_url.split('/').slice(0, 2).join('/')));
  const codes = new Set();
  let failedPages = 0;
  const visit = (list) => mapLimit(list, 3, async (path) => {
    try {
      const { links, codes: c } = await pageData(path);
      c.forEach((x) => codes.add(x));
      return links;
    } catch {
      failedPages++;
      return [];
    }
  });
  const discovered = (await visit(ROOTS)).flat().filter((l) => !paths.has(l));
  await visit([...new Set([...paths, ...discovered])]);

  const missing = [...codes].filter((c) => !found.has(c));
  await mapLimit(missing, 4, async (keyword) => add(await call(token, 'search', { keyword, sort: 'desc', order: 'popular' })));
  console.log(`  Advice Apple: ${found.size} items (${missing.length} codes looked up one by one, ${failedPages} pages failed)`);
  return [...found.values()];
}

async function fetchAndroid(token) {
  const found = new Map();
  for (let skip = 0; skip < 3000; skip += 100) {
    const items = await call(token, 'get', { category: 'smartphone-tablet', category_sub: 'smartphone', group_end: true, take: 100, skip, page: 'product' });
    items.forEach((p) => found.set(p.code, p));
    if (items.length < 100) break;
  }
  const phones = [...found.values()].filter((p) => (p.brand || '').toUpperCase() !== 'APPLE');
  console.log(`  Advice Android: ${phones.length} items`);
  return phones;
}

module.exports = async function fetchAdvice() {
  const token = await getToken();
  const [apple, android] = await Promise.all([fetchApple(token), fetchAndroid(token)]);
  const toItem = (category) => (p) => ({
    category,
    code: p.code,
    name: (p.product || '').trim(),
    spec: p.spec || '',
    price: Number(p.price_sale) || 0,
    srp: Number(p.price_srp) || 0,
    // "order_center" can still be bought online; Advice just ships it in more than 2 days.
    inStock: p.type === 'instock' || p.type === 'order_center',
    slow: p.type === 'order_center',
    status: p.type,
    url: 'https://www.advice.co.th/product/' + p.product_url,
  });
  const category = { iphone: 'iphone', ipad: 'ipad', mac: 'macbook' };
  return [
    ...apple.map((p) => toItem(category[rootOf(p)])(p)),
    ...android.map(toItem('android')),
  ].filter((i) => i.price > 0);
};
