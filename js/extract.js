// Rule-based extraction of the key facts from datasheet text lines.
// No AI, no network: just headings, regular expressions and table heuristics.
// Every extracted value carries the page it came from, so it can be checked.

/** @typedef {import('./textlayer.js').Line} Line */

import { normalize, isTocLine, headingKind, captionKind, isNumberedHeading } from './sections.js';
import { parseSpecTable } from './specs.js';
import { collectPins } from './pins.js';

export { normalize };

// ---------------------------------------------------------------- helpers

const UNIT = '(?:[kmµun]?V|[kmµunp]?A|°C|K|[kmµ]?W|[kMG]?Hz|[kM]?Ω|[µnp]?F|[µn]?H|dB[m]?|V/µs|kV|%|ppm(?:/°C)?|s|ms|µs|ns)';
const UNIT_RE = new RegExp(`^${UNIT}$`);
const NUM_RE = /^[-+±]?\d+(?:\.\d+)?$/;
const GLUED_RE = new RegExp(`^([-+±]?\\d+(?:\\.\\d+)?)(${UNIT})$`);
const SEP_RE = /^(?:to|-|~|…|\.\.\.|\/)$/i;

function median(nums) {
  if (!nums.length) return 10;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// ---------------------------------------------------------------- sections

function looksLikeHeading(line, bodySize) {
  const t = line.text;
  if (t.length > 80 || isTocLine(t)) return false;
  if (headingKind(t) || captionKind(t)) return true;
  // "6.1 Thermal Information": numbered and set larger than body text.
  // The size check keeps table rows such as "1 GND Supply Ground" out.
  if (/^\d+(?:\.\d+){0,3}\.?\s+[A-Z][A-Za-z]/.test(t) && line.size >= bodySize * 1.1 &&
      !/\d\s*[A-Za-z°µΩ]{1,4}$/.test(t) && t.split(' ').length <= 9) return true;
  return line.size >= bodySize * 1.35 && /[A-Za-z]{3}/.test(t) && !/\b(?:is|are|was|has|have)\b/.test(t) && t.split(' ').length <= 8;
}

/**
 * Finds every occurrence of a section and returns the lines under it.
 * The caller scores the candidates, which is how table-of-contents hits
 * (headings followed by nothing useful) get discarded.
 */
export function findSections(lines, kind, { maxLines = 70, bodySize } = {}) {
  const body = bodySize ?? median(lines.map((l) => l.size));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if ((headingKind(lines[i].text) || captionKind(lines[i].text)) !== kind) continue;
    const startPage = lines[i].page;
    const content = [];
    for (let j = i + 1; j < lines.length && content.length < maxLines; j++) {
      const l = lines[j];
      if (l.page > startPage + 1) break;
      if (looksLikeHeading(l, body)) {
        const k = headingKind(l.text) || captionKind(l.text);
        // "Continued" repeats of the same table heading do not end the section
        if (k === kind || /continued|\(cont/i.test(l.text)) continue;
        break;
      }
      content.push(l);
    }
    out.push({ heading: lines[i], lines: content });
  }
  return out;
}

// ---------------------------------------------------------------- spec rows

/**
 * Parses one row of a ratings table, e.g.
 *   "Supply voltage VCC -0.3 6 V"   -> label, values [-0.3, 6], unit V
 *   "Input voltage VI -0.3 VCC + 0.3 V"
 * Values are read backwards from the unit so condition text in the middle
 * of the row ("VO = 0 to VCC") stays in the label.
 */
export function parseSpecRow(raw) {
  // dot leaders ("VDD ........ -0.3V to 7.0V") separate label and value
  const text = normalize(raw.replace(/(?:\.\s?){3,}\s*[-–−]\s*(?=\d)/g, ' -').replace(/\s*(?:\.\s?){3,}\s*/g, ' '));
  if (text.length > 160 || /^\(\d+\)/.test(text)) return null;
  let tokens = text.split(' ').flatMap((t) => {
    const g = t.match(GLUED_RE);
    if (g) return [g[1], g[2]];
    const r = t.match(/^([-+±]?\d+(?:\.\d+)?)(?:to|~)([-+±]?\d+(?:\.\d+)?)$/i);
    if (r) return [r[1], 'to', r[2]];
    return [t];
  });
  // drop trailing footnote markers like "(1)"
  while (tokens.length && /^\(\d+\)$/.test(tokens[tokens.length - 1])) tokens.pop();

  let u = -1;
  for (let i = tokens.length - 1; i >= Math.max(0, tokens.length - 3); i--) {
    if (UNIT_RE.test(tokens[i])) { u = i; break; }
  }
  if (u < 1) return null;

  const values = [];
  let i = u - 1;
  while (i >= 0) {
    const t = tokens[i];
    if (NUM_RE.test(t)) {
      // "VCC + 0.3" style relative limits
      if (i >= 2 && tokens[i - 1] === '+' && /^V[A-Z0-9_()]+$/i.test(tokens[i - 2])) {
        values.unshift(`${tokens[i - 2]} + ${t}`);
        i -= 3;
      } else if (i >= 1 && /^V[A-Z0-9_()]+\+$/i.test(tokens[i - 1])) {
        values.unshift(`${tokens[i - 1].slice(0, -1)} + ${t}`);
        i -= 2;
      } else {
        values.unshift(t);
        i -= 1;
      }
    } else if (/^V[A-Z0-9_()]+\+\d+(?:\.\d+)?$/i.test(t)) {
      values.unshift(t.replace('+', ' + '));
      i -= 1;
    } else if ((SEP_RE.test(t) || t === tokens[u]) && values.length) {
      // "-0.3 V to 7.0 V": separators and a repeated unit sit between values
      i -= 1;
    } else break;
  }
  if (!values.length || values.length > 4) return null;

  let label = tokens.slice(0, i + 1).join(' ').replace(/[,:;]+$/, '').trim();
  // "ESD protection on all pins ≥ 4 kV": the comparison belongs to the value
  const cmp = label.match(/\s*([≥≤<>±])$/);
  if (cmp) {
    label = label.slice(0, -cmp[0].length).trim();
    values[0] = `${cmp[1]} ${values[0]}`;
  }
  return { label, values, unit: tokens[u] };
}

function isTableHeaderRow(text) {
  return /\b(?:min|max|typ|unit|parameter|symbol|conditions?)\b/i.test(text) &&
    !/\d\s*[A-Za-z°µΩ]{1,4}$/.test(text);
}

/** Turns the lines of a ratings section into rows, joining wrapped labels. */
export function parseSpecSection(lines) {
  const rows = [];
  let pending = '';
  for (const line of lines) {
    const text = normalize(line.text);
    if (isTableHeaderRow(text)) { pending = ''; continue; }
    const row = parseSpecRow(text);
    if (!row) {
      // a label-only line; it may belong to the next row
      pending = text.length < 70 && /[A-Za-z]{3}/.test(text) ? text : '';
      continue;
    }
    if (row.label.length < 3 && pending) row.label = `${pending} ${row.label}`.trim();
    else if (row.label.length < 3 && rows.length) row.label = rows[rows.length - 1].label;
    pending = '';
    if (!/[A-Za-z]/.test(row.label)) continue;
    row.page = line.page;
    const key = `${row.label}|${row.values.join(',')}|${row.unit}`;
    if (!rows.some((r) => `${r.label}|${r.values.join(',')}|${r.unit}` === key)) rows.push(row);
  }
  return rows;
}

/** Lines repeated at the top or bottom of many pages are not section headings. */
function dropRunningHeaders(lines) {
  const seen = new Map();
  const edge = new Map();
  for (const l of lines) {
    const e = edge.get(l.page) || { top: -Infinity, bottom: Infinity };
    e.top = Math.max(e.top, l.y ?? 0); e.bottom = Math.min(e.bottom, l.y ?? 0);
    edge.set(l.page, e);
  }
  const atEdge = (l) => { const e = edge.get(l.page); return e.top - l.y < 45 || l.y - e.bottom < 30; };
  const key = (l) => l.text.replace(/\d+\s*\/\s*\d+|\b\d+$|^\d+\b/g, '').trim();
  for (const l of lines) if (atEdge(l)) seen.set(key(l), (seen.get(key(l)) || new Set()).add(l.page));
  return lines.filter((l) => !(atEdge(l) && (seen.get(key(l))?.size || 0) >= 3));
}

const CAPTIONISH = /^(?:table|figure|note)\b/i;

/** Labels each table with the section and caption it stands under. */
function placeTables(tables, lines, bodySize, all) {
  // "ELECTRICAL CHARACTERISTICS" printed at the top of every such page
  const running = new Map();
  const kept = new Set(lines);
  for (const l of all) if (!kept.has(l)) { const k = headingKind(l.text); if (k) running.set(l.page, k); }
  const marks = lines.map((l) => ({ l, caption: captionKind(l.text), kind: headingKind(l.text), numbered: isNumberedHeading(l, bodySize) || (l.size >= bodySize * 1.15 && /^[A-Z][A-Za-z]{2}/.test(l.text) && l.text.split(' ').length <= 12 && !/[.;:,]$/.test(l.text) && !CAPTIONISH.test(l.text)) }))
    .filter((m) => m.caption || m.kind || m.numbered);
  return tables.map((t) => {
    let section = null;
    let caption = null;
    for (const m of marks) {
      if (m.l.page > t.page || (m.l.page === t.page && m.l.y < t.top - 14)) break;
      if (m.caption) caption = { kind: m.caption, page: m.l.page, text: m.l.text, y: m.l.y };
      else { section = { kind: m.kind || 'other', page: m.l.page, text: m.l.text }; caption = null; }
    }
    if (section && t.page - section.page > 2) section = null;
    if (caption && t.page - caption.page > 1) caption = null;
    // without a caption of its own, a table under another chapter's running head
    // does not continue the ratings of the page before
    if (section && !caption && section.page < t.page && running.has(t.page) && running.get(t.page) !== section.kind) section = { kind: running.get(t.page), page: t.page };
    // a title row drawn inside the table
    const title = t.rows[0][0].lines[0]?.text || '';
    const inner = headingKind(title) || captionKind(title);
    return { t, section, caption, kind: inner || (['absMax', 'recOp', 'pins', 'esd'].includes(caption?.kind) ? caption.kind : section?.kind) || caption?.kind || null };
  });
}

const toSpec = (r, kind) => {
  const v = r.values;
  const [min, typ, max] = v.length === 1 ? (kind === 'absMax' ? ['', '', v[0]] : ['', v[0], '']) : v.length === 2 ? [v[0], '', v[1]] : v.slice(-3);
  const p = (t) => t.replace(/^\+(?=\d)/, '');
  return { label: r.label, symbol: '', conditions: '', min: p(min), typ: p(typ), max: p(max), unit: r.unit, page: r.page };
};

/** A ratings table without a header row: "Voltage at VCC | -0.3 V to 4.1 V". */
function parseBareTable(t, kind) {
  const out = [];
  for (const row of t.rows) {
    const cells = [...new Set(row)].filter((c) => c.text);
    if (cells.length < 2) continue;
    const got = parseSpecRow(`x ${cells[cells.length - 1].text.replace(/([-+±]?\d)\s*°\s*C/g, '$1 °C')}`);
    if (!got || got.label !== 'x') continue;
    const [first, ...rest] = cells.slice(0, -1).map((c) => normalize(c.text).replace(/\s*\(\d\)/g, ''));
    out.push({ ...toSpec({ ...got, page: t.page }, kind), label: first, conditions: rest.join(', ') });
  }
  return out;
}

function specSection(lines, placed, kind, columnText, part) {
  const mine = placed.filter((p) => p.kind === kind && !['thermal', 'esd'].includes(kind) && !/thermal resistance|package thermal/i.test(p.caption?.text || ''));
  const parsed = mine.map((p) => ({ page: p.t.page, rows: ((rows) => (rows.length ? rows : parseBareTable(p.t, kind)))(parseSpecTable(p.t, part)) })).filter((p) => p.rows.length);
  if (parsed.length) {
    // one ratings chapter: consecutive pages only, so appendix copies stay out
    const rows = [];
    let last = parsed[0].page;
    for (const p of parsed) {
      if (p.page - last > 1) break;
      last = p.page;
      rows.push(...p.rows);
    }
    const seen = new Set();
    return rows.filter((r) => { const k = JSON.stringify(r); return !seen.has(k) && seen.add(k); }).slice(0, 60);
  }
  // no drawn table: ratings listed as text lines ("VDD ........ 7.0V")
  let best = [];
  for (const s of [...findSections(lines, kind), ...findSections(columnText, kind)]) {
    const rows = parseSpecSection(s.lines);
    // a run-on into figures or prose gives labels that are not parameter names
    const good = rows.filter((r) => /^[A-Z±|]/.test(r.label) && !/[=<>]|\bwhen\b/.test(r.label));
    if (good.length >= rows.length * 0.7 && good.length > best.length) best = good;
  }
  return best.slice(0, 40).map((r) => toSpec(r, kind));
}

// ---------------------------------------------------------------- identity

const MANUFACTURERS = [
  'Texas Instruments', 'STMicroelectronics', 'Microchip', 'Atmel', 'NXP', 'Analog Devices',
  'Maxim Integrated', 'Infineon', 'ON Semiconductor', 'onsemi', 'Renesas', 'Silicon Labs',
  'Nordic Semiconductor', 'Espressif', 'Bosch', 'InvenSense', 'TDK', 'Vishay', 'Diodes Incorporated',
  'ROHM', 'Toshiba', 'Nexperia', 'Allegro MicroSystems', 'Monolithic Power Systems', 'Richtek',
  'Cypress', 'Linear Technology', 'Melexis', 'Semtech', 'Littelfuse', 'Fairchild', 'Raspberry Pi',
  'WCH', 'GigaDevice', 'Winbond', 'Macronix', 'Sensirion', 'ams OSRAM', 'Holtek', 'Torex',
];

const NOT_PART = /^(?:ISO|IEC|JESD|AEC|JEDEC|IEEE|EN|UL|RoHS|DS|SL[A-Z]{2}|RM|AN|UM|ES|DOC|REV|ANSI|IPC|MIL|SAE|USB|PCI|SPI|I2C|UART|ESD|HBM|CDM|PDIP|SOIC|TSSOP|SSOP|MSOP|VSSOP|QFN|VQFN|WQFN|DFN|LQFP|TQFP|QFP|BGA|WLCSP|SOT|DIP|TO|LGA|SO|MW|ARM|CORTEX|CAN|LIN|WWW|HTTP)\d/i;
const PART_RE = /\b[A-Za-z]{1,6}\d{2,}[A-Za-z0-9]*(?:-[A-Za-z0-9]+)?\b/g;

function findPartNumber(lines, fileName) {
  const file = (fileName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const freq = new Map();
  for (const l of lines) {
    for (const m of normalize(l.text).matchAll(PART_RE)) {
      const t = m[0];
      if (NOT_PART.test(t) || !(/[A-Z]{2}/.test(t) || /^[A-Z]\d{3,}[A-Z]?$/.test(t))) continue;
      if (/^[A-Z]?\d+(?:V|MHZ|KHZ|HZ|MA|UA|PIN|BIT|KB|MB)$/i.test(t)) continue;
      freq.set(t, (freq.get(t) || 0) + 1);
    }
  }
  const first = lines.filter((l) => l.page === 1);
  const bigFirst = [...first].sort((a, b) => b.size - a.size).slice(0, 6);
  // "LIS3DH" or "ISO1050": odd shapes count when the title or the file name uses them
  const top = bigFirst.map((l) => normalize(l.text)).join(' ');
  for (const m of `${top} ${first.map((l) => normalize(l.text)).join(' ')}`.matchAll(/\b[A-Z]{2,}[A-Z0-9]*\d[A-Z0-9]*\b/g)) {
    const t = m[0];
    if (t.length >= 5 && !freq.has(t) && file.startsWith(t.toLowerCase())) freq.set(t, 20);
    else if (t.length >= 5 && !freq.has(t) && !NOT_PART.test(t) && top.includes(t)) freq.set(t, 3);
  }
  const score = (t) => {
    let s = freq.get(t) || 0;
    if (t.length >= 4 && file.startsWith(t.toLowerCase().replace(/[^a-z0-9]/g, ''))) s += 60;
    // "HC595" is only the tail of "SN74HC595"
    else if ([...freq.keys()].some((k) => k !== t && k.endsWith(t) && freq.get(k) >= 3)) s *= 0.2;
    bigFirst.forEach((l, i) => { if (normalize(l.text).includes(t)) s += 40 - i * 5; });
    return s;
  };
  const ranked = [...freq.keys()].sort((a, b) => score(b) - score(a));
  if (!ranked.length) return null;
  const main = ranked[0];
  // family members that appear in the title, e.g. "MCP2515 / MCP2515T"
  const family = ranked.slice(1, 6).filter((t) =>
    t !== main && !main.startsWith(t) && t.slice(0, 4) === main.slice(0, 4) && score(t) >= score(main) * 0.4);
  const page = (first.find((l) => l.text.includes(main)) || lines.find((l) => l.text.includes(main)))?.page ?? 1;
  return { value: main, family, page };
}

function findManufacturer(lines) {
  const firstPages = lines.filter((l) => l.page <= 2).map((l) => l.text).join('\n');
  const all = lines.map((l) => l.text).join('\n');
  let best = null;
  for (const name of MANUFACTURERS) {
    const re = new RegExp(`\\b${name.replace(/ /g, '\\s+')}\\b`, 'gi');
    const n = (all.match(re) || []).length + 5 * (firstPages.match(re) || []).length;
    if (n && (!best || n > best.n)) best = { value: name, n };
  }
  return best ? { value: best.value } : null;
}

function findTitle(lines, part) {
  const first = lines.filter((l) => l.page === 1 && !isTocLine(l.text)).map((l) => ({ ...l, t: normalize(l.text).replace(/\s*[®™]\s*/g, ' ').replace(/ -based/g, '-based').trim() }));
  const bad = (t) => /data\s?sheet|www\.|©|copyright|rev(?:ision)?\.?\s*[\dA-Z]\b|production data|not recommended|preliminary|^\W*$|\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b.*\d{4}/i.test(t);
  const sizes = [...new Set(first.map((l) => Math.round(l.size * 2) / 2))].sort((a, b) => b - a).slice(0, 5);
  for (const size of sizes) {
    const same = (l) => Math.abs(l.size - size) <= 0.3;
    for (let i = 0; i < first.length; i++) {
      const l = first[i];
      if (!same(l) || bad(l.t) || headingKind(l.t) || !/[a-z]{3}/i.test(l.t)) continue;
      let title = l.t;
      for (let j = i + 1; j < first.length && same(first[j]) && title.length < 150 && !headingKind(first[j].t) && !bad(first[j].t); j++) title += ` ${first[j].t}`;
      if (part) title = title.replace(new RegExp(`^${part}\\s*[-:,]?\\s*`), '');
      const words = title.split(' ').filter((w) => /[a-z]{2}/i.test(w));
      if (words.length >= 3 && title.length <= 190) return { value: title, page: 1 };
    }
  }
  return null;
}

// ---------------------------------------------------------------- text facts

const PROTOCOLS = [
  ['I2C', /\bI2C\b|\bIIC\b|\bTWI\b|two-wire serial interface/gi],
  ['SMBus', /\bSMBus\b/gi],
  ['SPI', /\bSPI\b|serial peripheral interface/gi],
  ['QSPI', /\bQ(?:uad)?[- ]?SPI\b/gi],
  ['UART', /\bU(?:S)?ART\b/gi],
  ['CAN', /\bCAN(?:\s*2\.0[AB]?)?\b(?![- ]?FD)|controller area network/g],
  ['CAN FD', /\bCAN[- ]?FD\b/gi],
  ['LIN', /\bLIN\b/g],
  ['USB', /\bUSB\b/g],
  ['I2S', /\bI2S\b|\bIIS\b/g],
  ['1-Wire', /\b1-Wire\b|\bone-wire\b/gi],
  ['SDIO', /\bSDIO\b|\bSDMMC\b/g],
  ['Ethernet', /\bEthernet\b|\bRMII\b|\bMII\b/g],
  ['JTAG', /\bJTAG\b/g],
  ['SWD', /\bSWD\b|serial wire debug/gi],
  ['RS-485', /\bRS-?485\b/gi],
  ['RS-232', /\bRS-?232\b/gi],
  ['Bluetooth LE', /\bBluetooth\b|\bBLE\b/g],
  ['Wi-Fi', /\bWi-?Fi\b|802\.11/gi],
  ['PWM', /\bPWM\b/g],
  ['ADC', /\bADCs?\b/g],
  ['DAC', /\bDACs?\b/g],
  ['MIPI', /\bMIPI\b/g],
];

function findProtocols(lines) {
  const all = normalize(lines.map((l) => l.text).join('\n'));
  const page1 = normalize(lines.filter((l) => l.page <= 1).map((l) => l.text).join('\n'));
  const out = [];
  for (const [name, re] of PROTOCOLS) {
    const n = (all.match(re) || []).length;
    const onFront = (page1.match(re) || []).length > 0;
    if (n >= 3 || (onFront && n >= 1)) out.push({ value: name, count: n, front: onFront });
  }
  return out.sort((a, b) => Number(b.front) - Number(a.front) || b.count - a.count);
}

const PKG = 'SOIC|SOP|SSOP|TSSOP|HTSSOP|MSOP|VSSOP|QFN|VQFN|WQFN|UQFN|DFN|VSON|WSON|SON|LQFP|TQFP|QFP|BGA|DSBGA|UFBGA|WLCSP|PDIP|DIP|SOT|SC|TO|LGA|UFQFPN|VFQFPN';
// "SOIC-8", "LQFP64", "TSSOP 20"  (but not the "SOIC" in "PDIP/SOIC 20-Lead")
const PACKAGE_RE = new RegExp(`\\b(${PKG})[- ]?(\\d{1,3})(?![- ]?(?:[Ll]ead|[Pp]in|[Bb]all)|\\s*[x×*]|[.\\d])(?:[- ]?(?:L|pins?|lead))?\\b`, 'g');
// "20-Lead TSSOP", "18-pin PDIP/SOIC"
const PACKAGE_RE2 = new RegExp(`\\b(\\d{1,3})[- ]?(?:lead|pin|ball)s?\\s+((?:(?:${PKG})/?)+)\\b`, 'gi');

// "SOIC (8)", "D (SOIC, 8)"
const PACKAGE_RE3 = new RegExp(`\\b(${PKG})(?:\\s*\\(|,\\s*)(\\d{1,3})\\)`, 'g');

function findPackages(lines) {
  const counts = new Map();
  const add = (fam, n) => {
    fam = fam.toUpperCase();
    if ((fam === 'TO' || fam === 'SC') && !/^(?:92|220|252|263|247|70|88)$/.test(n)) return;
    if (fam === 'SOT' && !/^(?:23|223|323|363|353|563|89|143|553)$/.test(n)) return;
    const key = `${fam}-${n}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  };
  for (const l of lines) {
    const t = normalize(l.text);
    for (const m of t.matchAll(PACKAGE_RE)) add(m[1], m[2]);
    for (const m of t.matchAll(PACKAGE_RE3)) add(m[1], m[2]);
    for (const m of t.matchAll(PACKAGE_RE2)) m[2].split('/').filter(Boolean).forEach((f) => add(f, m[1]));
  }
  if (!counts.size) {
    // no pin count given: at least name the package family from the front pages
    const m = lines.filter((l) => l.page <= 4).map((l) => l.text.match(new RegExp(`\\b(${PKG.replace('|TO', '').replace('|SC', '').replace('|SON', '')})\\b`))).filter(Boolean);
    for (const x of m) counts.set(x[1], (counts.get(x[1]) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([value, count]) => ({ value, count }));
}

const RANGE_V = /(-?\d+(?:\.\d+)?)\s*V?\s*(?:to|-|~|…)\s*(\d+(?:\.\d+)?)\s*V\b/i;
const num = (t) => (NUM_RE.test(t) || /^\d+(?:\.\d+)?\/\d/.test(t) ? parseFloat(t) : NaN); // "2.3/3.0" -> 2.3
const describe = (r) => [r.symbol, r.label, r.conditions].filter(Boolean).join(' · ');

/** Rows that name the exact part ("NE555") beat rows for its relatives ("NA555"). */
const forPart = (rows, part) => {
  if (!part) return rows;
  const re = new RegExp(`(?:^|[^A-Za-z0-9])${part.replace(/[^A-Za-z0-9]/g, '\\$&')}(?![A-Za-z0-9])`);
  return [...rows.filter((r) => re.test(r.conditions)), ...rows.filter((r) => !re.test(r.conditions))];
};

function findSupply(lines, recOp, elecRows, part) {
  const isSupply = (r) => r.unit === 'V' && ((num(r.max) > num(r.min) && num(r.min) >= 0) || (num(r.max) > 0 && /^V[A-Z]+ [+-] \d/i.test(r.min))) && !/ripple|threshold|logic input|ramp|collector|output voltage|differential/i.test(r.label);
  const strong = (r) => /suppl|operating\s+voltage/i.test(r.label);
  const weak = (r) => /^V(?:CC|DD|IN|S|M|BAT)\b/.test(r.symbol || r.label) || /\bV(?:CC|DD)\b|input\s+voltage\s*(?:range)?\s*\(?V?IN/i.test(r.label);
  // 1) operating conditions, 2) the supply row of the electrical characteristics
  const bare = (r) => /^V(?:I|IN)$/.test(r.symbol || r.label) && num(r.min) > 1;
  const input = (r) => /input\s+voltage/i.test(`${r.label} ${r.conditions}`) && !/level|logic|differential|common|enable|threshold/i.test(`${r.label} ${r.conditions}`) && num(r.min) > 0;
  for (const [i, rows] of [forPart(recOp, part), forPart(elecRows, part)].entries()) {
    const main = (r) => /^V(?:CC|DD|S|IN|M)$/.test(r.symbol) && !/ripple|logic/i.test(r.label);
    const hit = rows.find((r) => isSupply(r) && strong(r) && main(r)) || rows.find((r) => isSupply(r) && strong(r)) || rows.find((r) => isSupply(r) && weak(r)) || (i === 0 && rows.find((r) => isSupply(r) && (input(r) || bare(r))));
    if (hit) return { value: `${hit.min} V to ${hit.max} V`, page: hit.page, source: describe(hit) };
  }
  // 3) a sentence such as "2.7 V to 5.5 V supply"
  const cands = [];
  for (const l of lines) {
    if (l.page > 3) continue; // later pages describe example circuits
    const t = normalize(l.text);
    const m = t.match(RANGE_V);
    if (!m) continue;
    const lo = parseFloat(m[1]);
    const hi = parseFloat(m[2]);
    if (!(hi > lo && lo >= 0 && hi <= 100)) continue;
    let score = 0;
    if (/supply|operat|power|V(?:CC|DD|IN)\b/i.test(t)) score += 5;
    if (/absolute|maximum rating|ESD|output|threshold|common[- ]mode|bus|adjustable|rejection|V[IO] ?=/i.test(t)) score -= 4;
    if (l.page <= 2) score += 2;
    if (/devices? that use|adjustable/i.test(t)) continue;
    if (score > 2) cands.push({ value: `${m[1]} V to ${m[2]} V`, page: l.page, score, source: t.replace(BULLET_RE, '').replace(SYMBOL_BULLET_RE, '').slice(0, 140) });
  }
  // "VCC = 2.7V to 5.5V" repeated as the test condition of the characteristics tables
  const cond = new Map();
  for (const l of lines) {
    const m = normalize(l.text).match(/\bV(?:CC|DD)?\s*=\s*\+?(\d+(?:\.\d+)?)\s*V?\s*(?:to|-)\s*\+?(\d+(?:\.\d+)?)\s*V\b/);
    if (!m || !(parseFloat(m[2]) > parseFloat(m[1]))) continue;
    const k = `${m[1]} V to ${m[2]} V`;
    const c = cond.get(k) || { n: 0, page: l.page, source: normalize(l.text).slice(0, 140) };
    c.n++;
    cond.set(k, c);
  }
  const top1 = [...cond.entries()].sort((a, b) => b[1].n - a[1].n)[0];
  if (top1 && !cands.some((c) => c.score >= 7)) cands.push({ value: top1[0], page: top1[1].page, source: top1[1].source, score: 6 });
  cands.sort((a, b) => b.score - a.score || a.page - b.page);
  if (cands.length) { const { score, ...best } = cands[0]; return best; }
  // 4) only an upper limit is given (typical for regulators)
  const top = recOp.find((r) => r.unit === 'V' && !r.min && num(r.max) > 0 && /suppl|input\s+voltage|\bV(?:IN|CC|DD)\b/i.test(`${r.symbol} ${r.label}`) && !/level/i.test(r.label));
  return top ? { value: `up to ${top.max} V`, page: top.page, source: describe(top) } : null;
}

const RANGE_T = /([-+]?\d{1,3})\s*°?\s*C?\s*(?:to|~|…|\/)\s*\+?(\d{2,3})\s*°\s*C/i;

function findTemperature(lines, recOp, absMax, elecRows, part) {
  const range = (r) => /^°\s?C$/.test(r.unit) && num(r.max) > num(r.min);
  const text = (r) => `${r.symbol} ${r.label} ${r.conditions}`;
  const out = (r) => ({ value: `${r.min} °C to ${r.max} °C`, page: r.page, source: describe(r) });
  const rows = [...recOp, ...absMax, ...elecRows].filter(range);
  const st = rows.find((r) => /storage|\bT_?\s?STG/i.test(text(r)));
  let storage = st ? out(st) : null;
  // Ambient first; a junction range is shown as such. Absolute-max rows are
  // stress limits and are never used as the operating range.
  const op = forPart([...recOp, ...elecRows], part).filter(range).filter((r) => !/storage|stg|solder|lead/i.test(text(r)));
  const amb = op.find((r) => /ambient|free-air|operating\s+temp|\bT_?A(?:MB)?\b/i.test(text(r)) && !/junction/i.test(r.label));
  const junction = [...op, ...forPart(absMax, part).filter((r) => range(r) && /operating junction|junction operating/i.test(r.label))].find((r) => /junction|\bT_?J\b/i.test(text(r)));
  let operating = amb ? out(amb) : null;
  if (!operating) {
    for (const l of lines.filter((x) => x.page <= 12)) {
      const t = normalize(l.text);
      const m = t.match(RANGE_T);
      if (!m || /storage|stg|solder|lead temp|junction|\bT_?J\b|accuracy|drift|coefficient/i.test(t)) continue;
      const lo = parseInt(m[1], 10);
      const hi = parseInt(m[2], 10);
      if (lo <= 0 && hi > 0 && hi <= 175) { operating = { value: `${lo} °C to ${hi} °C`, page: l.page, source: t.replace(BULLET_RE, '').slice(0, 140) }; break; }
    }
  }
  if (!operating && junction) operating = { ...out(junction), value: `${out(junction).value} (junction)` };
  return { operating, storage };
}

function findI2cAddress(lines) {
  const found = new Map();
  const hex = (n) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
  lines.forEach((l, i) => {
    const same = (k) => (lines[i + k]?.page === l.page ? ` ${lines[i + k].text}` : '');
    const t = normalize(l.text + same(1));
    const at = normalize(l.text).search(/(?:slave|device|target|i2c|7-bit)\s+address/i);
    if (at < 0) return;
    // an address table lists the codes on the rows below
    const below = [2, 3, 4, 5, 6].map(same).join(' ').match(/\b[01]{7}b?\b/g) || [];
    const tail = `${t.slice(at, at + 170)} ${below.join(' ')}`;
    const codes = [...tail.matchAll(/\b0x([0-9A-F]{2})\b|\b([0-9A-F]{2})h\b|\b([01]{7})b?\b/gi)]
      .map((m) => parseInt(m[1] || m[2] || m[3], m[3] ? 2 : 16)).filter((n) => n >= 0x08 && n <= 0x77);
    for (const n of codes) if (!found.has(n)) found.set(n, { page: l.page, source: normalize(l.text).slice(0, 140) });
  });
  if (!found.size) return null;
  const [first] = found.values();
  return { value: [...found.keys()].slice(0, 4).map(hex).join(' / '), ...first };
}

function findMaxFrequency(lines) {
  const out = [];
  const re = /(?:up\s+to|max(?:imum)?\.?)\s+(\d+(?:\.\d+)?)\s*(GHz|MHz|kHz|Mbps|Mbit\/s|kbps|kbit\/s)\b/gi;
  for (const l of lines.filter((x) => x.page <= 3)) {
    for (const m of normalize(l.text).matchAll(re)) {
      const ctx = normalize(l.text).replace(BULLET_RE, '').replace(SYMBOL_BULLET_RE, '');
      out.push({ value: `${m[1]} ${m[2]}`, page: l.page, source: ctx.length > 110 ? `${ctx.slice(0, 107)}…` : ctx });
    }
  }
  // one entry per value: "5 Mbps" mentioned twice is still one fact
  return out.filter((f, i) => out.findIndex((g) => g.value === f.value) === i).slice(0, 5);
}

// ---------------------------------------------------------------- features / description

const BULLET_RE = /^1?[\uE000-\uF8FF\u2022\u25CF\u25AA\u25A0\u25C6\u25E6\u2023\u2219\u00B7\uF0B7\uF0A7\uF0D8*](?:\s*[\uE000-\uF8FF])*\s*|^[-\u2013]\s+/;
// Symbol/Wingdings bullets often come out of the text layer as a lone letter
// ("n Supply voltage ..."). Only trusted when a Features list uses them repeatedly.
const SYMBOL_BULLET_RE = /^[nlqu\u00A7\u00D8]\s+(?=[A-Z0-9(])/;

function findFeatures(lines, bodySize) {
  const sections = findSections(lines, 'features', { maxLines: 60, bodySize }).filter((s) => s.heading.page <= 3);
  let src = sections.find((s) => s.lines.length >= 2)?.lines;
  if (!src) src = lines.filter((l) => l.page === 1 && BULLET_RE.test(l.text));
  const items = [];
  const symbolBullets = src.filter((l) => SYMBOL_BULLET_RE.test(normalize(l.text))).length >= 2;
  for (const l of src) {
    let t = normalize(l.text).replace(/\s*[®™]/g, '').replace(/(^|\s)- (?=\d+°)/g, '$1-');
    if (!t) continue;
    if (symbolBullets) t = t.replace(SYMBOL_BULLET_RE, '• ');
    const dash = /^[-–]\s+/.test(t);
    const parent = [...items].reverse().find((i) => !i.sub);
    if (dash && parent) {
      // "– ±58 V bus fault protection" under "Protection features:"
      items.push({ value: t.replace(BULLET_RE, ''), page: l.page, sub: true });
    } else if (BULLET_RE.test(t) || !items.length) {
      items.push({ value: t.replace(BULLET_RE, ''), page: l.page });
    } else {
      const last = items[items.length - 1];
      // sub-bullets and wrapped lines: append to the item above
      if (last.value.length < 220) last.value += ' ' + t;
    }
  }
  // one endless item is a table that was read as text, not a feature list
  if (items.length < 2) return [];
  return items.map((i) => ({ ...i, value: i.value.replace(/\s*•$/, '') })).filter((i) => i.value.length > 2).slice(0, 14).map((i) => ({ ...i, value: i.value.length > 200 ? `${i.value.slice(0, 197)}…` : i.value }));
}

function findDescription(lines, bodySize) {
  for (const s of findSections(lines, 'description', { maxLines: 25, bodySize })) {
    if (s.heading.page > 12) continue;
    const text = normalize(s.lines.filter((l) => !BULLET_RE.test(l.text) && l.text.length > 12).map((l) => l.text).join(' '))
      .replace(/(\w)- (\w)/g, '$1$2');
    if (text.length < 60 || !/\b(?:is|are|provides?|consists?|contains?|offers?|features?|has|have|meets?|integrates?|incorporates?|includes?)\b/.test(text.slice(0, 260))) continue;
    // split only where a word ends a sentence, so "Version 2.0B" or "e.g." survive
    const sentences = text.split(/(?<=[a-z)\]]{2}[.!?])\s+(?=[A-Z])/);
    let out = '';
    for (const sen of sentences) {
      if ((out + ' ' + sen).length > 420) break;
      out += ` ${sen}`;
    }
    return { value: (out || text.slice(0, 400)).trim(), page: s.heading.page };
  }
  return null;
}

// ---------------------------------------------------------------- pins

const PIN_NAME = /^(?:[A-Z~/][A-Za-z0-9_/\-.#+\[\]~()]{0,23})$/;
const PIN_TYPE = /^(?:In\/Out|In|Out|Bidirectional|I\/O|I|O|IO|P|G|S|PWR|GND|POWER|GROUND|SUPPLY|INPUT|OUTPUT|AI|AO|DI|DO|OD|A|D|B|NC|-|—|I\/O\/Z|O\/Z|I\/OD|BIDIR)$/i;
const NOT_PIN_NAME = /^(?:PIN|PINS|NO|NO\.|NUMBER|NAME|TYPE|DESCRIPTION|FUNCTION|SIGNAL|I\/O|FIGURE|TABLE|NOTE|NOTES|SEE|TOP|VIEW|PACKAGE|THE|THIS|FOR|AND|OR|IF)$/i;

/** Splits "1, 2" / "1-3" / "A1" pin designators. */
function isPinNumber(t) {
  return /^(?:\d{1,3}|[A-H]\d{1,2})(?:\s*[,/]\s*(?:\d{1,3}|[A-H]\d{1,2}))*$/.test(t);
}

function parsePinRow(text) {
  const t = normalize(text);
  let m;
  // "1 TXD O Transmit data input"  (number first)
  if ((m = t.match(/^((?:\d{1,3}|[A-H]\d{1,2})(?:\s*,\s*(?:\d{1,3}|[A-H]\d{1,2}))*)\s+(\S+)(?:\s+(.*))?$/))) {
    const [, num, name, rest = ''] = m;
    if (PIN_NAME.test(name) && /[A-Z]/.test(name) && !NOT_PIN_NAME.test(name)) return splitType(num, name, rest);
  }
  // "TXD 1 O Transmit data"  or  "VCC 8 1 P Supply" (name first, one column per package)
  if ((m = t.match(/^(\S+)\s+((?:\d{1,3}|[A-H]\d{1,2}|—|-)(?:\s*[, ]\s*(?:\d{1,3}|[A-H]\d{1,2}|—|-)){0,3})\s+(.*)$/))) {
    const [, name, nums, rest] = m;
    if (PIN_NAME.test(name) && /[A-Z]{2}|^[A-Z]\d?$/.test(name) && !NOT_PIN_NAME.test(name) && !UNIT_RE.test(name)) {
      const num = nums.split(/[ ,]+/).filter((x) => x !== '-' && x !== '—').join(' / ');
      if (num) return splitType(num, name, rest);
    }
  }
  return null;
}

function splitType(number, name, rest) {
  const words = rest.split(' ');
  let type = '';
  if (words.length && PIN_TYPE.test(words[0])) type = words.shift();
  return { number, name, type, description: words.join(' ').trim() };
}

/** Pins from plain text rows; only used when no pin table is drawn. */
function findPinsInText(lines, bodySize) {
  let best = [];
  for (const s of findSections(lines, 'pins', { maxLines: 160, bodySize })) {
    const pins = [];
    let last = null;
    for (const l of s.lines) {
      const text = normalize(l.text);
      if (/^\(\d+\)\s/.test(text)) { last = null; continue; } // table footnotes
      const pin = parsePinRow(text);
      if (pin) {
        if (pins.some((p) => p.number === pin.number && p.name === pin.name)) { last = null; continue; }
        pin.page = l.page;
        pins.push(pin);
        last = pin;
      } else if (last && text.length > 3 && !isTableHeaderRow(text) && last.description.length < 240 &&
          /^[a-z(]|^[A-Z][a-z]/.test(text)) {
        last.description = `${last.description} ${text}`.trim();
      } else {
        last = null;
      }
    }
    if (pins.length > best.length) best = pins;
  }
  // Better no pinout than a wrong one: names must be names, numbers must not repeat
  const numbers = best.map((p) => p.number);
  if (best.length < 3 || new Set(numbers).size < best.length * 0.9 || best.some((p) => isPinNumber(p.name) || UNIT_RE.test(p.type))) return [];
  // rows read off a package drawing carry no real description
  if (best.filter((p) => /[a-z]{3,}/.test(p.description)).length < best.length * 0.7) return [];
  return best.slice(0, 120).map((p) => ({ ...p, numbers: { '': p.number } }));
}

/** A "pin table" with far more holes than pins is a register map or the like. */
function usable(got) {
  if (!got) return null;
  const n = got.pins.flatMap((p) => Object.values(p.numbers).join(',').match(/(?<![A-Z\d])\d{1,3}\b/g) || []).map(Number);
  return n.length && new Set(n).size < Math.max(...n) * 0.3 ? null : got;
}

/** Pin numbers that should exist but were not found, so the page can say so. */
function pinGaps(pins, packages) {
  const out = {};
  for (const pkg of packages.length ? packages : ['']) {
    const text = pins.map((p) => (packages.length ? p.numbers[pkg] : p.number) || '').join(',');
    const have = new Set((text.match(/(?<![A-Z\d])\d{1,3}\b/g) || []).map(Number));
    if (have.size < 3) continue;
    // "LQFP64" announces how many pins there should be
    const size = Number(pkg.match(/[A-Z]{2,}(\d{2,3})(?!.*\d)/)?.[1]);
    const total = new Set((text.match(/[A-Z]{0,2}\d{1,3}/g) || [])).size;
    if (size && total < size && total >= Math.max(...have)) { out[pkg] = Array.from({ length: size - total }, (_, i) => total + i + 1); continue; }
    const gaps = [];
    for (let i = 1; i <= Math.max(...have); i++) if (!have.has(i)) gaps.push(i);
    if (gaps.length) out[pkg] = gaps;
  }
  return out;
}

/**
 * Which package column fits the file the user opened? ST part numbers carry the
 * pin count as a letter ("stm32f103c8" -> C -> 48 pins).
 */
function guessPackage(labels, fileName) {
  const st = (fileName || '').toLowerCase().match(/stm32[a-z]{1,2}\d{2,3}([a-z])[0-9a-z]/);
  const count = st && { f: 20, g: 28, k: 32, t: 36, c: 48, r: 64, m: 80, v: 100, z: 144, i: 176 }[st[1]];
  if (!count) return null;
  const fits = labels.filter((l) => new RegExp(`(?:^|\\D)${count}(?:\\D|$)`).test(l));
  return fits.find((l) => /LQFP|TSSOP/.test(l)) || fits[0] || null;
}

// ---------------------------------------------------------------- main

/**
 * @param {Line[]} lines
 * @param {{pageCount?: number, fileName?: string, tables?: any[], frontLines?: Line[]}} [meta]
 */
export function summarize(lines, meta = {}) {
  const tidy = (ls) => ls.map((l) => ({ ...l, text: normalize(l.text) })).filter((l) => l.text);
  const clean = tidy(lines);
  const front = meta.frontLines?.length ? tidy(meta.frontLines) : clean;
  const bodySize = median(clean.map((l) => l.size));
  const body = dropRunningHeaders(clean);

  const part = findPartNumber(clean, meta.fileName);
  const columnText = tidy(meta.columnLines || []);
  const placed = placeTables(meta.tables || [], body, bodySize, clean);
  const absMax = specSection(body, placed, 'absMax', columnText, part?.value);
  const recOp = specSection(body, placed, 'recOp', columnText, part?.value);
  const elecRows = placed.filter((p) => p.kind !== 'absMax' && p.kind !== 'recOp' && p.kind !== 'pins').flatMap((p) => parseSpecTable(p.t, part?.value));
  const temps = findTemperature([...front.filter((l) => l.page <= 3), ...clean.filter((l) => l.page > 3)], recOp, absMax, elecRows, part?.value);
  const pinTable = usable(collectPins(placed.filter((p) => p.kind !== 'absMax' && p.kind !== 'recOp').map((p) => p.t)));
  const pins = pinTable ? pinTable.pins : findPinsInText(body, bodySize);
  const pinPackages = pinTable && pinTable.labels.length > 1 ? pinTable.labels : [];

  const protocols = findProtocols(clean);

  return {
    fileName: meta.fileName || null,
    pageCount: meta.pageCount ?? (clean.length ? Math.max(...clean.map((l) => l.page)) : 0),
    textFound: clean.length > 0,
    part,
    manufacturer: findManufacturer(clean),
    title: findTitle(front, part?.value),
    description: findDescription(front, bodySize) || findDescription(body, bodySize),
    supply: findSupply(clean, recOp, elecRows, part?.value),
    temperature: temps.operating,
    storageTemperature: temps.storage,
    packages: findPackages(clean),
    protocols,
    i2cAddress: protocols.some((p) => p.value === 'I2C') ? findI2cAddress(clean) : null,
    frequencies: findMaxFrequency(front),
    features: findFeatures(front, bodySize),
    absoluteMax: absMax,
    recommended: recOp,
    pins,
    pinPackages,
    pinGaps: pinGaps(pins, pinPackages),
    pinPackage: guessPackage(pinPackages, meta.fileName),
  };
}
