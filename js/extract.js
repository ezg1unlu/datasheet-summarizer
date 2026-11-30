// Rule-based extraction of the key facts from datasheet text lines.
// No AI, no network: just headings, regular expressions and table heuristics.
// Every extracted value carries the page it came from, so it can be checked.

/** @typedef {import('./textlayer.js').Line} Line */

// ---------------------------------------------------------------- helpers

/** Unify the many dash/minus/space characters datasheets use. */
export function normalize(s) {
  return s
    .replace(/[‐-―−﹣－]/g, '-')
    .replace(/[  -  ]/g, ' ')
    .replace(/²/g, '2') // I²C -> I2C
    .replace(/µ|μ/g, 'µ')
    .replace(/Ω/g, 'Ω')
    .replace(/º/g, '°')
    .replace(/\s+/g, ' ')
    .trim();
}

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

function isTocLine(text) {
  return /\.{4,}|(?:\. ){4,}|…{2,}/.test(text);
}

// ---------------------------------------------------------------- sections

export const HEADINGS = {
  features: /^(?:\d+(?:\.\d+)*\.?\s+)?(?:key\s+|main\s+)?features\b(?!\s+of)/i,
  applications: /^(?:\d+(?:\.\d+)*\.?\s+)?(?:typical\s+)?applications?$/i,
  description: /^(?:\d+(?:\.\d+)*\.?\s+)?(?:general\s+|device\s+|functional\s+|product\s+)?(?:description|overview)$/i,
  absMax: /absolute\s+maximum\s+ratings?/i,
  recOp: /recommended\s+(?:dc\s+)?operating\s+conditions?|operating\s+ratings?/i,
  elec: /electrical\s+characteristics|dc\s+characteristics/i,
  pins: /pin\s*(?:configurations?|functions?|descriptions?|assignments?|definitions?|out)\b|pinout|pin\s+connections?|terminal\s+(?:configuration|functions)/i,
  thermal: /thermal\s+(?:information|characteristics|resistance)/i,
  esd: /^(?:\d+(?:\.\d+)*\.?\s+)?esd\s+ratings?/i,
  ordering: /ordering\s+information|package\s+information|mechanical/i,
  timing: /timing\s+(?:requirements|characteristics|diagrams?)|switching\s+characteristics/i,
  typical: /typical\s+(?:characteristics|performance)/i,
};

function headingKind(text) {
  if (text.length > 80 || isTocLine(text)) return null;
  for (const [kind, re] of Object.entries(HEADINGS)) if (re.test(text)) return kind;
  return null;
}

function looksLikeHeading(line, bodySize) {
  const t = line.text;
  if (t.length > 80 || isTocLine(t)) return false;
  if (headingKind(t)) return true;
  // "6.1 Thermal Information": numbered and set larger than body text.
  // The size check keeps table rows such as "1 GND Supply Ground" out.
  if (/^\d+(?:\.\d+){0,3}\.?\s+[A-Z][A-Za-z]/.test(t) && line.size >= bodySize * 1.1 &&
      !/\d\s*[A-Za-z°µΩ]{1,4}$/.test(t) && t.split(' ').length <= 9) return true;
  return line.size >= bodySize * 1.3 && /[A-Za-z]{3}/.test(t) && t.split(' ').length <= 8;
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
    if (headingKind(lines[i].text) !== kind) continue;
    const startPage = lines[i].page;
    const content = [];
    for (let j = i + 1; j < lines.length && content.length < maxLines; j++) {
      const l = lines[j];
      if (l.page > startPage + 1) break;
      if (looksLikeHeading(l, body)) {
        const k = headingKind(l.text);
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
  const text = normalize(raw.replace(/\s*(?:\.\s?){3,}\s*/g, ' '));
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

function bestSpecSection(lines, kind) {
  let best = [];
  for (const s of findSections(lines, kind)) {
    const rows = parseSpecSection(s.lines);
    if (rows.length > best.length) best = rows;
  }
  return best.slice(0, 40);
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

const NOT_PART = /^(?:ISO|IEC|JESD|AEC|JEDEC|IEEE|EN|UL|RoHS|DS|SL[A-Z]{2}|RM|AN|UM|ES|DOC|REV|ANSI|IPC|MIL|SAE|USB|PCI|SPI|I2C|UART|ESD|HBM|CDM|PDIP|SOIC|TSSOP|SSOP|MSOP|VSSOP|QFN|VQFN|WQFN|DFN|LQFP|TQFP|QFP|BGA|WLCSP|SOT|DIP|TO|LGA|ARM|CORTEX|CAN|LIN|WWW|HTTP)\d/i;
const PART_RE = /\b[A-Za-z]{1,6}\d{2,}[A-Za-z0-9]*(?:-[A-Za-z0-9]+)?\b/g;

function findPartNumber(lines) {
  const freq = new Map();
  for (const l of lines) {
    for (const m of normalize(l.text).matchAll(PART_RE)) {
      const t = m[0];
      if (NOT_PART.test(t) || !/[A-Z]{2}/.test(t) || /^\d/.test(t)) continue;
      if (/^[A-Z]?\d+(?:V|MHZ|KHZ|HZ|MA|UA|PIN|BIT|KB|MB)$/i.test(t)) continue;
      freq.set(t, (freq.get(t) || 0) + 1);
    }
  }
  const first = lines.filter((l) => l.page === 1);
  const bigFirst = [...first].sort((a, b) => b.size - a.size).slice(0, 6);
  const score = (t) => {
    let s = freq.get(t) || 0;
    bigFirst.forEach((l, i) => { if (normalize(l.text).includes(t)) s += 40 - i * 5; });
    return s;
  };
  const ranked = [...freq.keys()].sort((a, b) => score(b) - score(a));
  if (!ranked.length) return null;
  const main = ranked[0];
  // family members that appear in the title, e.g. "MCP2515 / MCP2515T"
  const family = ranked.slice(1, 6).filter((t) =>
    t !== main && t.slice(0, 4) === main.slice(0, 4) && score(t) >= score(main) * 0.4);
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
  const first = lines.filter((l) => l.page === 1 && !isTocLine(l.text));
  const sizes = [...new Set(first.map((l) => l.size))].sort((a, b) => b - a).slice(0, 4);
  const candidates = first.filter((l) => sizes.includes(l.size))
    .map((l) => normalize(l.text))
    .filter((t) => t.split(' ').length >= 3 && t.length <= 140 && !headingKind(t) &&
      !/datasheet|www\.|©|copyright|rev(?:ision)?\s*\d/i.test(t));
  if (!candidates.length) return null;
  let title = candidates.sort((a, b) => {
    const sa = first.find((l) => normalize(l.text) === a).size;
    const sb = first.find((l) => normalize(l.text) === b).size;
    return sb - sa;
  })[0];
  if (part) title = title.replace(new RegExp(`^${part}\\s*[-:,]?\\s*`), '');
  return { value: title, page: 1 };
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
const PACKAGE_RE = new RegExp(`\\b(${PKG})[- ]?(\\d{1,3})(?![- ]?(?:lead|pin|ball))(?:[- ]?(?:L|pins?|lead))?\\b`, 'gi');
// "20-Lead TSSOP", "18-pin PDIP/SOIC"
const PACKAGE_RE2 = new RegExp(`\\b(\\d{1,3})[- ]?(?:lead|pin|ball)s?\\s+((?:(?:${PKG})/?)+)\\b`, 'gi');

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
    for (const m of t.matchAll(PACKAGE_RE2)) m[2].split('/').filter(Boolean).forEach((f) => add(f, m[1]));
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([value, count]) => ({ value, count }));
}

const RANGE_V = /(-?\d+(?:\.\d+)?)\s*V?\s*(?:to|-|~|…)\s*(\d+(?:\.\d+)?)\s*V\b/i;

function findSupply(lines, recOpRows) {
  const supplyLabel = /supply|\bV(?:CC|DD|IN|S|BAT|IO|DDA|DDIO)\b|operating\s+voltage|input\s+voltage\s+range/i;
  // 1) recommended operating conditions table
  for (const r of recOpRows) {
    if (r.unit === 'V' && supplyLabel.test(r.label) && r.values.length >= 2) {
      const v = r.values.filter((x) => NUM_RE.test(x));
      if (v.length >= 2) return { value: `${v[0]} V to ${v[v.length - 1]} V`, page: r.page, source: r.label };
    }
  }
  // 2) a sentence such as "2.7 V to 5.5 V supply" or "Operating voltage: 1.8 - 3.6 V"
  const cands = [];
  for (const l of lines) {
    const t = normalize(l.text);
    const m = t.match(RANGE_V);
    if (!m) continue;
    const lo = parseFloat(m[1]);
    const hi = parseFloat(m[2]);
    if (!(hi > lo && lo >= 0 && hi <= 60)) continue;
    let score = 0;
    if (/supply|operat|power|V(?:CC|DD|IN)\b/i.test(t)) score += 5;
    if (/absolute|maximum rating|ESD|output|threshold|common[- ]mode|bus/i.test(t)) score -= 4;
    if (l.page <= 2) score += 2;
    if (score > 0) cands.push({ value: `${m[1]} V to ${m[2]} V`, page: l.page, score, source: t.replace(BULLET_RE, '').replace(SYMBOL_BULLET_RE, '') });
  }
  cands.sort((a, b) => b.score - a.score || a.page - b.page);
  if (!cands.length) return null;
  const { score, ...best } = cands[0];
  return best;
}

const RANGE_T = /([-+]?\d{1,3})\s*°?\s*C?\s*(?:to|~|…|-|\/)\s*\+?(\d{2,3})\s*°\s*C/i;

function findTemperature(lines, recOpRows, absMaxRows) {
  let operating = null;
  let storage = null;
  const fmt = (r) => `${r.values[0].replace(/^\+/, '')} °C to ${r.values[r.values.length - 1].replace(/^\+/, '')} °C`;
  for (const r of [...recOpRows, ...absMaxRows]) {
    if (r.unit !== '°C' || r.values.length < 2) continue;
    if (/storage|stg/i.test(r.label)) storage = storage || { value: fmt(r), page: r.page };
  }
  // Operating range: only from the recommended table. Absolute-max temperature
  // rows ("with power applied", junction) are stress limits, not operating ranges.
  for (const r of recOpRows) {
    if (r.unit === '°C' && r.values.length >= 2 && /operat|ambient|free-air|\bT_?A\b/i.test(r.label)) {
      operating = { value: fmt(r), page: r.page };
      break;
    }
  }
  if (!operating) {
    for (const l of lines) {
      const t = normalize(l.text);
      const m = t.match(RANGE_T);
      if (!m || /storage|stg|solder|lead temp/i.test(t)) continue;
      const lo = parseInt(m[1], 10);
      const hi = parseInt(m[2], 10);
      if (lo < 0 && hi > 0 && hi <= 175) { operating = { value: `${lo} °C to ${hi} °C`, page: l.page }; break; }
    }
  }
  return { operating, storage };
}

function findI2cAddress(lines) {
  const re = /(?:slave|device|i2c|7-bit)\s+address[^.]{0,80}?\b(0x[0-9A-F]{2}|[0-9A-F]{2}h|[01]{7}b?)\b/i;
  for (const l of lines) {
    const m = normalize(l.text).match(re);
    if (m) return { value: m[1], page: l.page, source: normalize(l.text) };
  }
  return null;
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

const BULLET_RE = /^[\u2022\u25CF\u25AA\u25A0\u25C6\u25E6\u2023\u2219\u00B7\uF0B7\uF0A7\uF0D8*]\s*|^[-\u2013]\s+/;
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
    let t = normalize(l.text);
    if (symbolBullets) t = t.replace(SYMBOL_BULLET_RE, '• ');
    const dash = /^[-–]\s+/.test(t);
    const parent = [...items].reverse().find((i) => !i.sub);
    if (dash && parent && (parent.value.endsWith(':') || items[items.length - 1].sub)) {
      // "– ±58 V bus fault protection" under "Protection features:"
      items.push({ value: t.replace(BULLET_RE, ''), page: l.page, sub: true });
    } else if (BULLET_RE.test(t) || !items.length) {
      items.push({ value: t.replace(BULLET_RE, ''), page: l.page });
    } else {
      const last = items[items.length - 1];
      // sub-bullets and wrapped lines: append to the item above
      if (last.value.length < 220) last.value += (/^[a-z(0-9–-]/.test(t) || last.value.endsWith(',') ? ' ' : ' · ') + t;
    }
  }
  return items.filter((i) => i.value.length > 2).slice(0, 14).map((i) => ({ ...i, value: i.value.length > 200 ? `${i.value.slice(0, 197)}…` : i.value }));
}

function findDescription(lines, bodySize) {
  for (const s of findSections(lines, 'description', { maxLines: 25, bodySize })) {
    if (s.heading.page > 4) continue;
    const text = normalize(s.lines.filter((l) => !BULLET_RE.test(l.text) && l.text.length > 25).map((l) => l.text).join(' '))
      .replace(/(\w)- (\w)/g, '$1$2');
    if (text.length < 60) continue;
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

function findPins(lines, bodySize) {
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
  return best.slice(0, 120).map((p) => ({ ...p, description: p.description.length > 160 ? `${p.description.slice(0, 157)}…` : p.description }));
}

// ---------------------------------------------------------------- main

/**
 * @param {Line[]} lines
 * @param {{pageCount?: number, fileName?: string}} [meta]
 */
export function summarize(lines, meta = {}) {
  const clean = lines.map((l) => ({ ...l, text: normalize(l.text) })).filter((l) => l.text);
  const bodySize = median(clean.map((l) => l.size));

  const part = findPartNumber(clean);
  const absMax = bestSpecSection(clean, 'absMax');
  const recOp = bestSpecSection(clean, 'recOp');
  const temps = findTemperature(clean, recOp, absMax);

  return {
    fileName: meta.fileName || null,
    pageCount: meta.pageCount ?? (clean.length ? Math.max(...clean.map((l) => l.page)) : 0),
    textFound: clean.length > 0,
    part,
    manufacturer: findManufacturer(clean),
    title: findTitle(clean, part?.value),
    description: findDescription(clean, bodySize),
    supply: findSupply(clean, recOp),
    temperature: temps.operating,
    storageTemperature: temps.storage,
    packages: findPackages(clean),
    protocols: findProtocols(clean),
    i2cAddress: findI2cAddress(clean),
    frequencies: findMaxFrequency(clean),
    features: findFeatures(clean, bodySize),
    absoluteMax: absMax,
    recommended: recOp,
    pins: findPins(clean, bodySize),
  };
}
