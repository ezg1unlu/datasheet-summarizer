// Pin tables: one row per pin, one number column per package.
import { normalize } from './sections.js';

const clean = (t) => normalize(t).replace(/\s*\(\s*\d{1,2}\s*\)/g, '').trim();
const ONE = '(?:\\d{1,3}|[A-Z]{1,2}\\d{1,2}|TAB|EP|PAD)';
const PIN_NO = new RegExp(`^${ONE}(?:(?:\\s*[,/;-]\\s*|\\s+)${ONE})*$`, 'i');
const isDash = (t) => /^(?:[-—–\s]*|N\/?A)$/i.test(t);
const NAME_COL = /^(?:pin\s*|terminal\s*|signal\s*)?(?:names?|symbols?|signals?|mnemonics?)\b/i;
const NUM_WORD = /\b(?:pins?|terminals?)?\s*(?:no\b\.?|numbers?\b|#)|^pins?$|#/gi;

function headerText(table, rows, c) {
  const parts = [];
  for (let r = 0; r < rows; r++) {
    const cell = table.rows[r][c];
    if (cell.c1 - cell.c0 >= table.cols.length - 2) continue; // title across the whole table
    const t = clean(table.rows[r][c].text);
    if (t && !parts.includes(t)) parts.push(t);
  }
  return parts;
}

/** @param {number[]} [known] number columns of the same table on the page before */
export function readPinTable(table, known) {
  const n = table.cols.length - 1;
  if (n < 2) return null;
  const at = (r, c) => clean(table.rows[r][c].text);
  // number columns: mostly pin designators under a short header
  const isNo = (t) => PIN_NO.test(t);
  let start = -1;
  for (let r = 1; r < Math.min(6, table.rows.length); r++) {
    const words = table.rows[r].map((_, i) => at(r, i));
    if (words.some((t) => /^(?:pin\s*)?names?$|^description$|^no\.?$/i.test(t))) continue; // still the header ("PW20, N20" is a package)
    if (table.rows[r].some((c, i) => isNo(at(r, i)) && c.c0 === c.c1)) { start = r; break; }
  }
  if (start < 0) return null;
  const heads = Array.from({ length: n }, (_, c) => headerText(table, start, c));
  const find = (re) => heads.findIndex((h) => h.some((t) => re.test(t)));
  let nameCol = find(NAME_COL);
  if (nameCol < 0) nameCol = find(/^pin\s*name/i);
  if (nameCol < 0) return null;
  let numCols = [];
  for (let c = 0; c < n; c++) {
    if (c === nameCol || heads[c].some((t) => /descr|function|type|level|structure|note/i.test(t))) continue;
    const vals = [];
    for (let r = start; r < table.rows.length; r++) if (table.rows[r][c].c0 === table.rows[r][c].c1) vals.push(at(r, c));
    const real = vals.filter(isNo).length;
    const ok = vals.filter((t) => isNo(t) || isDash(t)).length;
    // on some pages a package has no pin at all: its column is all dashes
    const named = heads[c].some((t) => /[A-Z]{3,}\s?\d{2,3}\b/.test(t));
    if ((real >= 1 || (named && vals.length)) && ok >= vals.length * 0.75) numCols.push(c);
  }
  if (known && known.length >= numCols.length && numCols.every((c) => known.includes(c))) numCols = known;
  if (!numCols.length) return null;
  const typeCol = heads.findIndex((h, c) => c !== nameCol && !numCols.includes(c) && h.some((t) => /\btype\b|^i\s*\/\s*o$|direction/i.test(t)) && !h.some((t) => /level|structure/i.test(t)));
  const descCols = heads.map((h, c) => ({ h, c })).filter(({ h, c }) => c !== nameCol && c !== typeCol && !numCols.includes(c) &&
    h.some((t) => /descr|function|definition|default|remap|purpose/i.test(t)) && !h.some((t) => /level|structure|^notes?$|connections/i.test(t))).map((x) => x.c);
  // borders left over from landscape pages: unnamed columns right of the description belong to it
  if (descCols.length) for (let c = Math.max(...descCols) + 1; c < n && !heads[c].length; c++) descCols.push(c);
  // a pin table explains its pins; without that it is some other cross-reference
  if (typeCol < 0 && !descCols.length) return null;

  const named = numCols.map((c) => heads[c].map((t) => t.replace(/\(s\)/g, '').replace(NUM_WORD, ' ').replace(/^terminals?$|^n\.$/i, '').replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim()).filter(Boolean).pop() || '');
  // two unnamed number columns still have to stay apart
  const labels = named.map((l, i) => (named.indexOf(l) !== i || named.lastIndexOf(l) !== i ? `${l || 'Package'} (${named.slice(0, i + 1).filter((x) => x === l).length})` : l));
  const pins = [];
  let last = null;
  for (let r = start; r < table.rows.length; r++) {
    const row = table.rows[r];
    if (row[nameCol].c0 === 0 && row[nameCol].c1 >= n - 2 && n > 3) { last = null; continue; } // group title
    const name = clean(row[nameCol].text).replace(/([-_/])\s+(?=[A-Z0-9])/g, '$1').replace(/\s+(?=[/-][A-Z])/g, '')
      .replace(/^\d{1,2} (?=[A-Z]{2,}_)|(?<=_[A-Z0-9]+) \d{1,2}$/g, ''); // footnote digits around "VDD_SPI"
    const nums = numCols.map((c) => at(r, c)).map((t) => (isNo(t) ? t.replace(/\s*,\s*/g, ', ') : ''));
    const type = typeCol >= 0 && !isDash(at(r, typeCol)) ? at(r, typeCol).replace(/^(I\/O|I|O|S)\s+(?:FT|TC|TTa|B)$/, '$1') : '';
    const description = [...new Set(descCols.map((c) => row[c]))].map((c) => clean(c.text).replace(/\s*\/\s*/g, '/').replace(/_\s+(?=[A-Z0-9])/g, '_'))
      .filter((t) => t && !isDash(t) && t !== name).join(' · ');
    if (!name) {
      if (last && description && !last.cells.includes(row[descCols[0]])) last.pin.description = `${last.pin.description} ${description}`.trim();
      continue;
    }
    if (!nums.some(Boolean) || name.length > 60) { last = null; continue; }
    const make = (nm, ns) => {
      const numbers = {};
      labels.forEach((l, i) => { if (ns[i]) numbers[l] = ns[i]; });
      return { number: [...new Set(ns.filter(Boolean))].join(' / '), numbers, name: nm, type, description, page: table.page };
    };
    // "Out 1, Out 2" on pins "2, 3": two pins written as one row
    const names = name.split(/\s*,\s*/);
    const split = nums.map((t) => t.split(/\s*,\s*/));
    if (names.length > 1 && split.every((s, i) => !nums[i] || s.length === names.length)) {
      names.forEach((nm, k) => pins.push(make(nm, split.map((s, i) => (nums[i] ? s[k] : '')))));
      last = null;
    } else {
      const pin = make(name, nums);
      pins.push(pin);
      last = { pin, cells: row };
    }
  }
  return pins.length ? { page: table.page, width: n, numCols, labels, pins, signature: `${n}|${labels.join('|')}` } : null;
}

/** Joins the parts of a pin table that continue over several pages. */
export function collectPins(tables) {
  const groups = [];
  for (const t of tables) {
    let got = readPinTable(t);
    if (!got) continue;
    const g = groups[groups.length - 1];
    // a package without pins on this page leaves a column that looks empty
    if (g && got.width === g.width && got.labels.length < g.labels.length && got.page - g.last <= 1) got = readPinTable(t, g.numCols);
    // power, clock and I/O pins are often listed in separate small tables; a table
    // that repeats the same numbers describes another variant instead
    const known = new Set(g ? g.pins.map((p) => p.number) : []);
    const repeats = got.pins.filter((p) => known.has(p.number)).length;
    if (g && g.labels.length === got.labels.length && got.page - g.last <= 1 && repeats <= got.pins.length * 0.3 &&
        (got.labels.length === 1 || g.signature === got.signature || got.page > g.last)) {
      // a later page may misprint a package name; the first header wins
      for (const p of got.pins) p.numbers = Object.fromEntries(got.labels.map((l, i) => [g.labels[i], p.numbers[l]]).filter(([, v]) => v));
      g.pins.push(...got.pins);
      g.last = got.page;
    }
    else groups.push({ ...got, last: got.page });
  }
  if (!groups.length) return null;
  // the first table, unless a later one is clearly the full list
  const best = groups.reduce((a, b) => (b.pins.length > a.pins.length * 2 ? b : a));
  const seen = new Set();
  best.pins = best.pins.filter((p) => {
    const k = `${p.number}|${p.name}`;
    return !seen.has(k) && seen.add(k);
  });
  return best;
}
