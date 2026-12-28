const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
// GitHub serves the data file directly, so prices load even while the web host is asleep.
const DATA_URLS = isLocal
  ? ['prices.json']
  : ['https://raw.githubusercontent.com/armymimu/advice-board/main/docs/prices.json', 'prices.json'];
const DATA_CACHE = 'price-board-data';
const DATA_KEY = 'prices-latest';
const SHOPS = ['advice', 'studio7', 'istudio'];
const STALE_AFTER = 36 * 60 * 60 * 1000;

const $ = (id) => document.getElementById(id);
const content = $('content');
let data = null;
let category = 'deals';
let query = '';
let profit = 1000;
let rowsShown = [];

const baht = (n) => '฿' + new Intl.NumberFormat('th-TH').format(n);
const esc = (s) => String(s).replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c]));
const shopName = (shop) => data.shops[shop].name;

function capacityValue(capacity) {
  return [...capacity.matchAll(/(\d+)\s?(GB|TB)/g)].reduce((sum, [, n, unit]) => sum * 100 + n * (unit === 'TB' ? 1024 : 1), 0);
}

function shopCell(items, shop) {
  const offers = items.filter((i) => i.offers[shop]).map((i) => ({ color: i.color, ...i.offers[shop] }));
  if (!offers.length) return null;
  const available = offers.filter((o) => o.inStock);
  const pool = available.length ? available : offers;
  const price = Math.min(...pool.map((o) => o.price));
  const atPrice = pool.filter((o) => o.price === price);
  return { shop, price, inStock: available.length > 0, url: atPrice[0].url, slow: atPrice.every((o) => o.slow), colors: atPrice.map((o) => o.color).filter(Boolean) };
}

// One row per model, storage size and Advice price; colours sharing that price are merged.
function buildRows(items) {
  const groups = new Map();
  for (const item of items) {
    const key = [item.series, item.capacity, item.offers.advice.price].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()].map((group) => {
    const cells = SHOPS.map((shop) => shopCell(group, shop));
    const buyable = cells.filter((c) => c?.inStock).sort((a, b) => a.price - b.price);
    const best = buyable.length > 1 ? buyable[0].price : null;
    return {
      category: group[0].category,
      series: group[0].series,
      capacity: group[0].capacity,
      colors: [...new Set(group.map((i) => i.color).filter(Boolean))],
      advicePrice: group[0].offers.advice.price,
      cells,
      best,
      winners: buyable.filter((c) => c.price === best).map((c) => c.shop),
      saving: best === null ? 0 : (buyable.find((c) => c.price > best)?.price ?? best) - best,
    };
  }).sort((a, b) => a.series.localeCompare(b.series, 'en', { numeric: true })
    || capacityValue(a.capacity) - capacityValue(b.capacity) || a.advicePrice - b.advicePrice);
}

function visibleItems(cat) {
  const words = query.split(/\s+/).filter(Boolean);
  return data.items.filter((i) => (cat === 'all' || (cat === 'deals' ? i.category !== 'android' : i.category === cat))
    && words.every((w) => i.name.toLowerCase().includes(w)));
}

function emptyNote(shop) {
  if (!shop.fetchedAt) return 'ยังไม่มีข้อมูล';
  return shop.partial ? 'ยังเช็กไม่ครบ' : 'ไม่พบของพร้อมขาย';
}

function cellHtml(row, shop, index) {
  const cell = row.cells[index];
  const label = `<span class="shop-name">${esc(shopName(shop))}</span>`;
  if (!cell) return `<div class="shop-cell none">${label}<span class="shop-price">–</span><span class="shop-note">${emptyNote(data.shops[shop])}</span></div>`;
  const wins = row.winners.includes(shop);
  const someColors = cell.colors.length && cell.colors.length < row.colors.length;
  const note = !cell.inStock ? 'สินค้าหมด' : someColors ? 'มีสี ' + cell.colors.join(', ') : cell.slow ? 'สั่งได้' : 'มีของ';
  const delivery = cell.inStock && cell.slow ? ' · ส่งเกิน 2 วัน' : '';
  return `<a class="shop-cell${wins ? ' best' : ''}${cell.inStock ? '' : ' out'}" href="${esc(cell.url)}" target="_blank" rel="noopener">
    ${label}<span class="shop-price">${baht(cell.price)}</span>
    <span class="shop-note">${wins ? '<b>ถูกสุด</b> · ' : ''}${esc(note + delivery)}</span></a>`;
}

function rowHtml(row, showSeries) {
  const index = rowsShown.push(row) - 1;
  const shops = row.category === 'android' ? '' : `<div class="shops">${SHOPS.map((s, i) => cellHtml(row, s, i)).join('')}</div>`;
  const saving = row.saving ? `<span class="saving">ถูกกว่าร้านถัดไป ${baht(row.saving)}</span>` : '';
  return `<div class="capacity-row">
    <div class="cap-info">
      <div class="cap-name">${showSeries ? `${esc(row.series)} ` : ''}${esc(row.capacity || 'รุ่นมาตรฐาน')} ${saving}</div>
      <div class="cap-colors">${row.colors.map((c) => `<span class="color-chip">${esc(c)}</span>`).join('')}</div>
    </div>
    ${shops}
    <div class="cap-price-area">
      <div class="price-display">
        <div class="price-final">${baht(row.advicePrice + profit)}</div>
        <div class="price-detail">ราคาขาย (ทุน Advice ${baht(row.advicePrice)} + ${baht(profit)})</div>
      </div>
      <button class="btn-icon" data-copy-row="${index}" aria-label="คัดลอกราคา"><i class="fas fa-copy"></i></button>
    </div>
  </div>`;
}

function dealsHtml(items) {
  const compared = buildRows(items).filter((r) => r.best !== null);
  const deals = compared.filter((r) => r.saving > 0).sort((a, b) => b.saving - a.saving);
  const tiles = SHOPS.map((shop) => {
    const wins = deals.filter((r) => r.winners.length === 1 && r.winners[0] === shop);
    return `<div class="tile"><span class="shop-name">${esc(shopName(shop))}</span><strong>${wins.length}</strong><span>รุ่นที่ถูกสุด</span></div>`;
  }).join('');
  return `<div class="tiles">${tiles}</div>
    <p class="hint">เทียบเฉพาะรุ่นที่สั่งซื้อได้อย่างน้อย 2 ร้าน (${compared.length} รุ่น) เรียงจากส่วนต่างมากไปน้อย<br>ราคายังไม่รวมโค้ดส่วนลดของแต่ละร้าน iStudio มักมีโค้ดลดเพิ่มที่หน้าสินค้า ควรเช็กก่อนซื้อ</p>
    ${deals.length ? `<div class="series-card">${deals.map((r) => rowHtml(r, true)).join('')}</div>` : '<div class="state-view"><h3>ไม่พบรุ่นที่เทียบราคาได้</h3></div>'}`;
}

function seriesHtml(items) {
  const bySeries = new Map();
  buildRows(items).forEach((r) => bySeries.set(r.series, [...(bySeries.get(r.series) || []), r]));
  if (!bySeries.size) return '<div class="state-view"><h3>ไม่พบสินค้าที่ค้นหา</h3></div>';
  return [...bySeries].map(([series, rows]) => `<section class="series-card">
    <div class="series-header">
      <div class="series-title"><h2>${esc(series)}</h2><span class="series-badge">${rows.length} ราคา</span></div>
      <button class="btn-secondary" data-copy-series="${esc(series)}"><i class="fas fa-copy"></i> คัดลอกรุ่นนี้</button>
    </div>
    ${rows.map((r) => rowHtml(r, false)).join('')}
  </section>`).join('');
}

function render() {
  if (!data) return;
  rowsShown = [];
  const items = visibleItems(category);
  content.innerHTML = category === 'deals' ? dealsHtml(items) : seriesHtml(items);
}

function renderStatus() {
  $('status-bar').innerHTML = SHOPS.map((shop) => {
    const at = data.shops[shop].fetchedAt;
    const old = !at || Date.now() - at > STALE_AFTER;
    const when = at ? new Date(at).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'ยังไม่มีข้อมูล';
    return `<span class="status-pill ${old ? 'warning' : 'success'}">${esc(shopName(shop))}: ${when}${old && at ? ' (ข้อมูลเก่า)' : ''}</span>`;
  }).join(' ');
}

function rowsText(rows) {
  const lines = [];
  let series = null;
  for (const row of rows) {
    if (row.series !== series) lines.push(...(series === null ? [] : ['']), row.series);
    series = row.series;
    const split = rows.some((r) => r !== row && r.series === row.series && r.capacity === row.capacity);
    lines.push(`${row.capacity ? row.capacity + ' — ' : ''}${baht(row.advicePrice + profit)}${split && row.colors.length ? ` (${row.colors.join(', ')})` : ''}`);
  }
  return lines.join('\n');
}

async function copy(button, text) {
  const icon = button.querySelector('i');
  try {
    await navigator.clipboard.writeText(text);
    icon.className = 'fas fa-check';
    button.classList.add('success');
    setTimeout(() => {
      icon.className = 'fas fa-copy';
      button.classList.remove('success');
    }, 1800);
  } catch {
    alert('ไม่สามารถคัดลอกได้');
  }
}

document.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  if (button.dataset.cat) {
    category = button.dataset.cat;
    document.querySelectorAll('.tab-btn').forEach((t) => t.classList.toggle('active', t === button));
    render();
    scrollTo(0, 0);
  } else if (button.dataset.copyRow) {
    copy(button, rowsText([rowsShown[button.dataset.copyRow]]));
  } else if (button.dataset.copySeries) {
    copy(button, rowsText(rowsShown.filter((r) => r.series === button.dataset.copySeries)));
  } else if (data && button.id === 'btn-copy-visible') {
    copy(button, rowsText(category === 'deals' ? rowsShown : buildRows(visibleItems(category))));
  } else if (data && button.id === 'btn-copy-all') {
    copy(button, rowsText(['iphone', 'ipad', 'macbook', 'android'].flatMap((c) => buildRows(data.items.filter((i) => i.category === c)))));
  }
});

$('search-input').addEventListener('input', (e) => {
  query = e.target.value.trim().toLowerCase();
  render();
});

$('global-profit').addEventListener('input', (e) => {
  profit = parseInt(e.target.value, 10) || 0;
  try { localStorage.setItem('advice_board_global_profit', profit); } catch {}
  render();
});

function show(next) {
  if (data && next.shops.advice.fetchedAt <= data.shops.advice.fetchedAt) return;
  data = next;
  renderStatus();
  render();
}

async function loadSaved() {
  try {
    const saved = await (await caches.open(DATA_CACHE)).match(DATA_KEY);
    if (saved) show(await saved.json());
  } catch {}
}

async function loadLatest() {
  for (const url of DATA_URLS) {
    try {
      const res = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(60000) });
      if (!res.ok) continue;
      const text = await res.text();
      show(JSON.parse(text));
      try { await (await caches.open(DATA_CACHE)).put(DATA_KEY, new Response(text)); } catch {}
      return;
    } catch {}
  }
  if (!data) content.innerHTML = '<div class="state-view"><h3>โหลดราคาไม่สำเร็จ</h3><p>ตรวจสอบอินเทอร์เน็ตแล้วเปิดหน้านี้ใหม่อีกครั้ง</p></div>';
}

try { profit = parseInt(localStorage.getItem('advice_board_global_profit') ?? '1000', 10) || 0; } catch {}
$('global-profit').value = profit;
loadSaved().then(loadLatest);
if ('serviceWorker' in navigator && !isLocal) navigator.serviceWorker.register('sw.js');
