const fs = require('fs');
const path = require('path');
const { sleep } = require('./util');

// iStudio by SPVi publishes this read-only catalog endpoint for software clients (see its /agents.md).
const ENDPOINT = 'https://www.istudiobyspvi.com/api/ucp/mcp';
const PROFILE = 'https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json';
const STATE_FILE = process.env.ISTUDIO_STATE || path.join(__dirname, '.istudio-state.json');
const QUERIES = ['iPhone', 'iPad', 'MacBook', 'iMac', 'Mac mini', 'Mac Studio'];
const MIN_PRICE_SATANG = 800000;
const MAX_REQUESTS = 25;
const PAUSE_MS = Number(process.env.ISTUDIO_PAUSE_MS) || 3000;
const MAX_AGE = 48 * 60 * 60 * 1000;

const emptyState = () => ({ retryAt: 0, query: 0, cursor: null, limit: 250, sweepStart: 0, completedAt: 0, offers: {} });

function loadState() {
  try {
    return { ...emptyState(), ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) };
  } catch {
    return emptyState();
  }
}

// Returns null when the shop asks us to wait; state.retryAt then says until when.
async function searchInStock(state) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'User-Agent': 'advice-board-price-compare/1.0', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'search_catalog',
        arguments: {
          meta: { 'ucp-agent': { profile: PROFILE } },
          catalog: {
            query: QUERIES[state.query],
            context: { address_country: 'TH', currency: 'THB', language: 'en' },
            filters: { available: true, price: { min: MIN_PRICE_SATANG } },
            pagination: { limit: state.limit, ...(state.cursor ? { cursor: state.cursor } : {}) },
          },
        },
      },
    }),
  });
  if (res.status === 429) {
    state.retryAt = Date.now() + (Number(res.headers.get('retry-after')) || 3600) * 1000;
    return null;
  }
  if (!res.ok) throw new Error('iStudio HTTP ' + res.status);
  const body = await res.json();
  const content = body.result?.structuredContent;
  if (!content?.products) throw new Error('iStudio returned no catalog: ' + JSON.stringify(body.error || body.result || body).slice(0, 300));
  return content;
}

// The shop allows few requests per hour, so a sweep may span several runs: progress is saved and resumed.
async function sweep(state) {
  let requests = 0;
  if (!state.sweepStart) state.sweepStart = Date.now();
  while (state.query < QUERIES.length && requests < MAX_REQUESTS && Date.now() >= state.retryAt) {
    if (requests) await sleep(PAUSE_MS);
    let content;
    try {
      content = await searchInStock(state);
    } catch (e) {
      console.error('  ! ' + e.message);
      state.cursor = null;
      if (state.limit === 50) break;
      state.limit = 50;
      requests++;
      continue;
    }
    if (!content) break;
    requests++;
    for (const p of content.products) {
      for (const v of p.variants) {
        if (!v.sku || v.price.currency !== 'THB' || !v.availability.available) continue;
        state.offers[v.sku.trim().toUpperCase()] = { name: p.title, price: v.price.amount / 100, inStock: true, url: p.url, seenAt: Date.now() };
      }
    }
    console.log(`  iStudio ${QUERIES[state.query]}: ${content.products.length} products`);
    state.cursor = content.pagination?.has_next_page ? content.pagination.cursor : null;
    if (!state.cursor) state.query++;
  }
  const done = state.query >= QUERIES.length;
  const oldest = done ? state.sweepStart : Date.now() - MAX_AGE;
  for (const [sku, o] of Object.entries(state.offers)) if (o.seenAt < oldest) delete state.offers[sku];
  if (done) Object.assign(state, { query: 0, cursor: null, sweepStart: 0, completedAt: Date.now() });
  return { requests, done };
}

module.exports = async function fetchIstudio() {
  const state = loadState();
  const { requests, done } = await sweep(state);
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
  const offers = new Map(Object.entries(state.offers));
  const wait = Math.ceil((state.retryAt - Date.now()) / 60000);
  console.log(`  iStudio by SPVi: ${offers.size} items in stock, ${requests} requests, ${done ? 'complete' : 'to be continued next run'}${wait > 0 ? `, shop asks to wait ${wait} min` : ''}`);
  if (offers.size) offers.fetchedAt = Math.min(...[...offers.values()].map((o) => o.seenAt));
  offers.partial = Date.now() - state.completedAt > MAX_AGE;
  return offers;
};
