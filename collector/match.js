const COLORS = [
  'white titanium', 'black titanium', 'natural titanium', 'desert titanium', 'blue titanium', 'cosmic orange', 'deep blue', 'space black',
  'space gray', 'light gold', 'cloud white', 'star white', 'night sky', 'mist blue', 'sky blue', 'soft pink', 'ultramarine', 'burgundy',
  'glacier', 'lavender', 'starlight', 'midnight', 'purple', 'silver', 'indigo', 'citrus', 'blush', 'yellow', 'orange', 'green', 'black',
  'white', 'pink', 'blue', 'teal', 'sage', 'red', 'gold',
];

const partNumber = (text) => (String(text).match(/\bM[A-Z0-9]{3,5}(?:ZP|TH|ZA)\/A\b/i) || [])[0]?.toUpperCase() || null;

const clean = (name) => name
  .replace(/\bM[A-Z0-9]{3,5}(?:ZP|TH|ZA)\/A\b/gi, ' ')
  .replace(/sliver/gi, 'Silver')
  .replace(/\bgrey\b/gi, 'Gray')
  .replace(/^Apple\s+/i, '')
  .replace(/[()]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const colorOf = (text) => COLORS.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(text)) || null;
const capacityOf = (text) => (text.match(/\b(\d+)\s?(GB|TB)\b/i) || []).slice(1, 3).join('').toUpperCase() || null;

// Returns null unless every part that affects the price is recognised, so an unclear name is never matched.
function matchKey(name) {
  const n = clean(name).toLowerCase();
  const capacity = capacityOf(n);
  const color = colorOf(n);
  if (!capacity || !color) return null;

  if (n.startsWith('iphone')) {
    const model = n.match(/^iphone (?:\d+e|\d+(?: pro max| pro| plus| mini)?|air|duo|se)(?= |$)/)?.[0];
    return model ? [model, capacity, color].join('|') : null;
  }
  if (n.startsWith('ipad')) {
    const line = n.match(/^ipad (pro|air|mini)/)?.[1] || 'base';
    const chip = n.match(/\b(m\d|a16)\b/)?.[1];
    const year = n.match(/\b(20[12]\d)\b/)?.[1];
    const size = n.match(/\b(8\.[35]|10\.9|11|12\.9|13)\b/)?.[1];
    const generation = line === 'mini' ? size && year && `${size} ${year}` : size && chip && `${size} ${chip}`;
    if (!generation) return null;
    return [line, generation, /cellular/.test(n) ? 'cell' : 'wifi', capacity, /nano/.test(n) ? 'nano' : 'std', color].join('|');
  }
  return null;
}

const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

function describe(item) {
  if (item.category === 'android') {
    const m = item.name.match(/^(.*?)\s*\((?:(\d+)\s*\+\s*)?(\d+\s?(?:GB|TB)?)[^)]*\)\s*(.*)$/i);
    if (!m) return { series: item.name, capacity: '', color: '' };
    return { series: m[1].trim(), capacity: (m[2] ? `${m[2]}/` : '') + m[3].toUpperCase().replace(/^\d+$/, '$&GB'), color: m[4].trim() };
  }
  let text = clean(item.name).replace(/''/g, '"').replace(/256GBB/, '256GB').replace(/(\d+GB)(\d+GB)/, '$1/$2');
  const color = colorOf(text);
  const nano = /nano-?\s?text/i.test(text);
  text = text.replace(/nano-?\s?text(ure)?( glass)?/i, ' ');
  if (color) text = text.replace(new RegExp(`\\s*-?\\s*\\b${color}\\b`, 'i'), ' ');
  let capacity;
  if (item.category === 'macbook') {
    const m = text.match(/\/?\s*(\d+GB)\/(\d+(?:GB|TB))/i);
    capacity = m ? `${m[1]} / ${m[2]}` : '';
    if (m) text = text.replace(m[0], ' ');
  } else {
    capacity = capacityOf(text) || '';
    text = text.replace(/\b\d+\s?(GB|TB)\b/i, ' ');
    if (nano) capacity += ' Nano-texture';
  }
  const series = text.replace(/Wi-Fi[-+]Cellular/i, 'Wi-Fi + Cellular').replace(/\s*[-/]\s*$/, '').replace(/\s+/g, ' ').trim();
  return { series, capacity, color: color ? titleCase(color) : '' };
}

module.exports = { matchKey, partNumber, describe };
