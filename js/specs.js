// Turns ratings tables (cells) into { label, symbol, conditions, min, typ, max, unit } rows.
import { normalize } from './sections.js';

/** @typedef {{label:string, symbol?:string, conditions?:string, min:string, typ:string, max:string, unit:string, page:number}} Spec */

const COL = [
  ['min', /^min(?:imum)?\.?$/i],
  ['typ', /^(?:typ(?:ical)?|nom(?:inal)?)\.?$/i],
  ['max', /^max(?:imum)?\.?$/i],
  ['value', /^(?:values?|limits?|ratings?)$/i],
  ['unit', /^units?$/i],
];
const TEXT_COL = [
  ['symbol', /^sym(?:bol)?s?\.?$/i],
  ['conditions', /condition|comment|remark|^notes?$/i],
  ['no', /^(?:param(?:eter)?\.?\s*)?no\.?$|^#$/i],
  ['label', /param|characteristic|rating|description|definition|item/i],
];

const cleanMark = (t) => normalize(t).replace(/\s*\bnote\s*\d+$/i, '').replace(/\s*\(\s*\d{1,2}\s*\)/g, '').trim();
const isBlank = (t) => !t || /^[-—–\s]*$/.test(t);

/** "-0.3", "VCC + 0.5", "±16000", "0.7 VDD": something a limit can be. */
export function isValue(t) {
  if (isBlank(t) || t.length > 26 || /\b(?:see|section|note|table|figure|internally)\b/i.test(t)) return false;
  if ((t.match(/[a-z]{3,}/g) || []).length > 1) return false; // words, not a figure
  if (/^[<>≤≥~]?\s*[-+±]?\s*\(?\d/.test(t)) return !/[:]$|\bto$/.test(t);
  if (/^(?:min|max)\s*\(/i.test(t) || /^[A-Z][A-Za-z0-9()_]*\s*[-+*×x]\s*[\d(]/.test(t)) return true;
  return /^[-+]?\(?V[A-Z+-][A-Za-z0-9()_]*\)?$/.test(t) || /^(?:GND|V[+-])$/.test(t);
}

/** Tidy a value: "VSS -0.3" -> "VSS - 0.3", "VDD+4.0" -> "VDD + 4.0", "20 000" -> "20000". */
function tidyValue(t) {
  return cleanMark(t)
    .replace(/^([A-Z][A-Za-z0-9()_]*)\s*([+-])\s*(\d)/, '$1 $2 $3')
    .replace(/^([-+±])\s+(\d)/, '$1$2')
    .replace(/^\d{1,3}(?: \d{3})+$/, (m) => m.replace(/ /g, ''))
    .replace(/^\+(?=\d)/, '');
}

const unitText = (t) => {
  const words = normalize(t).split(' ').filter(Boolean);
  const u = words.length > 1 && words.every((w) => w === words[0]) ? words[0] : words.join(' ');
  return u.length <= 14 && !/^\W*$/.test(u.replace('%', 'x')) ? u : '';
};

/** Finds the header row(s) and the logical columns named in them. */
function readHeader(table, part) {
  for (let r = 0; r < Math.min(4, table.rows.length); r++) {
    const cols = [];
    const seen = new Set();
    for (const cell of table.rows[r]) {
      if (seen.has(cell)) continue;
      seen.add(cell);
      const runs = cell.lines.flatMap((l) => l.runs.flatMap((run) => {
        // "MIN MAX" can come out as one run when the words sit close together
        const words = normalize(run.text).split(' ');
        if (words.length > 1 && words.every((w) => COL.some(([, re]) => re.test(w)))) {
          const w = (run.x1 - run.x0) / words.length;
          return words.map((text, i) => ({ text, x0: run.x0 + i * w, x1: run.x0 + (i + 1) * w }));
        }
        return [run];
      }));
      const whole = cleanMark(cell.text);
      const wholeHit = COL.find(([, re]) => re.test(whole));
      if (wholeHit) {
        cols.push({ kind: wholeHit[0], c0: cell.c0, c1: cell.c1, x: (runs[0].x0 + runs[runs.length - 1].x1) / 2, own: true });
      } else {
        for (const run of runs) {
          const hit = COL.find(([, re]) => re.test(cleanMark(run.text)));
          if (hit) cols.push({ kind: hit[0], c0: cell.c0, c1: cell.c1, x: (run.x0 + run.x1) / 2, own: false });
        }
      }
    }
    const unit = cols.find((c) => c.kind === 'unit');
    const below = (table.rows[r + 1] || []).some((c) => /^(?:min|max|typ|nom)\b/i.test(cleanMark(c.text)));
    if (unit && cols.length === 1 && unit.own && unit.c0 > 1 && !below) {
      // "| ADS1255, ADS1256 | UNIT |": the column before the unit holds the limit
      const cell = table.rows[r][unit.c0 - 1];
      cols.push({ kind: 'value', c0: cell.c0, c1: cell.c1, x: (table.cols[cell.c0] + table.cols[cell.c1 + 1]) / 2, own: true });
    }
    const limits = cols.filter((c) => c.kind !== 'unit');
    if (!limits.length) continue;
    // ST calls the description column "Ratings": a real value column has figures under it
    const figures = (c) => {
      const body = [...new Set(table.rows.slice(r + 1).map((row) => row[c.c0]))].filter((x) => x.text);
      return body.filter((x) => x.lines.some((l) => l.runs.some((run) => isValue(tidyValue(run.text)) || /^[-+±\d.]+\s*(?:to|~)/.test(normalize(run.text))))).length >= body.length * 0.5;
    };
    const numeric = limits.filter((c) => c.kind !== 'value' || figures(c));
    const hasUnit = cols.some((c) => c.kind === 'unit');
    if (!numeric.length || (!hasUnit && numeric.length < 2)) continue;
    // Min/Typ/Max repeated side by side, one block per part ("SN54HC595 | SN74HC595"):
    // take the block headed by this part, otherwise the first, and say which it is
    const blocks = [];
    for (const c of numeric) {
      const b = blocks[blocks.length - 1];
      if (!b || b.some((x) => x.kind === c.kind)) blocks.push([c]);
      else b.push(c);
    }
    const headOf = (b) => {
      for (let k = r - 1; k >= 0; k--) {
        const cell = table.rows[k][b[0].c0];
        const t = cleanMark(cell.text);
        if (t && cell.c1 - cell.c0 < table.cols.length - 2) return t;
      }
      return '';
    };
    const plain = (t) => t.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const chosen = blocks.length > 1 && part && blocks.find((b) => plain(headOf(b)).includes(plain(part))) || blocks[0];
    const block = blocks.length > 1 ? headOf(chosen) : '';
    const kept = [...chosen, ...cols.filter((x) => x.kind === 'unit').slice(0, 1)];
    const others = blocks.filter((b) => b !== chosen).flat();
    const first = Math.min(...numeric.map((c) => c.c0), ...kept.map((c) => c.c0));
    const text = [];
    for (let c = 0; c < table.cols.length - 1; c++) {
      if (kept.some((k) => k.own && c >= k.c0 && c <= k.c1)) continue;
      const t = cleanMark(table.rows[r][c].text);
      const hit = TEXT_COL.find(([, re]) => re.test(t));
      if (hit) text.push({ c, kind: hit[0] });
    }
    return { row: r, cols: kept, others, block, first, text };
  }
  return null;
}

/** Label and limits drawn in one undivided cell: cut it where the limits begin. */
function cutAtLimits(cell, head, table) {
  const x = table.cols[head.first];
  if (cell.c0 >= head.first || cell.c1 < head.first) return [cell];
  const runs = cell.lines.flatMap((l) => l.runs);
  const right = runs.filter((r) => r.x0 >= x - 1);
  if (!right.some((r) => /\d/.test(r.text)) || !runs.some((r) => r.x1 < x) || runs.some((r) => r.x0 < x - 4 && r.x1 > x + 4)) return [cell];
  const part = (keep, c0, c1) => {
    const lines = cell.lines.map((l) => ({ y: l.y, runs: l.runs.filter(keep) })).filter((l) => l.runs.length).map((l) => ({ ...l, text: l.runs.map((r) => r.text).join(' ') }));
    return { ...cell, c0, c1, lines, text: lines.map((l) => l.text).join(' ') };
  };
  return [part((r) => r.x0 < x - 1, cell.c0, head.first - 1), part((r) => r.x0 >= x - 1, head.first, cell.c1)];
}

export function parseSpecTable(table, part) {
  const head = readHeader(table, part);
  if (!head) return [];
  const out = [];
  const nCols = table.cols.length - 1;
  let group = '';
  let prev = null;
  let prevRow = null;
  const mid = (c) => (table.cols[c.c0] + table.cols[c.c1 + 1]) / 2;

  for (let r = head.row + 1; r < table.rows.length; r++) {
    const row = table.rows[r];
    const cells = [...new Set(row)].flatMap((c) => cutAtLimits(c, head, table));
    const texts = cells.filter((c) => c.text);
    if (!texts.length) continue;
    // one cell across the whole table: a group title or a note
    if (texts.length === 1 && texts[0].c0 === 0 && texts[0].c1 >= nCols - 2 && nCols > 2) {
      const t = cleanMark(texts[0].text);
      if (/^notes?\b/i.test(t)) break;
      group = t.length < 60 ? t : '';
      prev = null;
      continue;
    }
    if (texts.some((c) => /^notes?\s*:?\s*\d/i.test(c.text) && c.c1 - c.c0 >= nCols - 3)) break;
    const wideHead = texts.find((c) => c.c1 >= nCols - 2 && c.c0 <= head.first - 1 && c.c1 > c.c0 && /:$/.test(cleanMark(c.text)));
    if (wideHead) { group = cleanMark(wideHead.text).replace(/:$/, ''); prev = null; continue; }

    // --- where does this row sit vertically (needed for merged cells)
    const finest = cells.reduce((a, c) => (a.top - a.bottom <= c.top - c.bottom ? a : c));
    const band = (cell) => {
      if (cell.top - cell.bottom < (finest.top - finest.bottom) * 1.5 || cell.lines.length < 2) return cell.lines;
      // "35" beside row 1 and "40" beside row 2 in one undivided cell: figures
      // belong to the row they stand next to, a unit in the middle to both
      const figure = (l) => isValue(tidyValue(l.text)) || /\d.*(?:to|~).*\d/.test(l.text);
      const inside = (l) => l.y < finest.top && l.y > finest.bottom - 1;
      return cell.lines.filter(figure).length > 1 && cell.lines.some((l) => figure(l) && inside(l)) ? cell.lines.filter((l) => !figure(l) || inside(l)) : cell.lines;
    };

    // --- limits
    const got = { min: [], typ: [], max: [], value: [], unit: [] };
    const numCells = cells.filter((c) => c.c1 >= head.first);
    for (const cell of numCells) {
      const mine = head.cols.filter((h) => h.own ? h.c0 <= cell.c1 && h.c1 >= cell.c0 : h.c0 <= cell.c1 && h.c1 >= cell.c0);
      if (!mine.length || !cell.text) continue;
      const lines = band(cell);
      const rivals = head.others.filter((h) => h.c0 <= cell.c1 && h.c1 >= cell.c0);
      if (mine.length === 1 && !rivals.length) lines.forEach((l) => got[mine[0].kind].push({ y: l.y, t: l.text }));
      else {
        for (const l of lines) for (const run of l.runs) {
          const x = (run.x0 + run.x1) / 2;
          const every = [...mine, ...rivals];
          // one figure centred across several columns is a single limit
          const single = l.runs.length === 1 && every.length >= 2 && Math.abs(x - mid(cell)) < (every.length > 2 ? 12 : 6) && !every.some((m) => m.kind !== 'max' && Math.abs(m.x - x) < 10);
          const best = single && mine.find((m) => m.kind === 'max') || every.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
          if (mine.includes(best)) got[best.kind].push({ y: l.y, t: run.text });
        }
      }
    }

    // --- description
    const named = (kind) => {
      const cs = head.text.filter((t) => t.kind === kind).map((t) => row[t.c]);
      return [...new Set(cs)].map((c) => cells.find((x) => x === c || (x.c0 === c.c0 && x.top === c.top)) || c);
    };
    const used = new Set(numCells.filter((c) => c.c0 >= head.first));
    let symbolCells = named('symbol').filter((c) => !used.has(c));
    let condCells = named('conditions');
    let labelCells = named('label').filter((c) => !used.has(c) && !symbolCells.includes(c));
    condCells = condCells.filter((c) => !labelCells.includes(c) && !symbolCells.includes(c));
    const noCells = named('no');
    if (!labelCells.length) {
      const rest = cells.filter((c) => c.c0 < head.first && c.c1 < head.first + 1 && !symbolCells.includes(c) && !condCells.includes(c) && !noCells.includes(c) && c.text);
      if (rest.length > 1 && !symbolCells.length && /^[A-Zf|ΣΔψ][^\s]{0,17}$/.test(cleanMark(rest[0].text)) && !/^[A-Z]?[a-z]{4,}$/.test(cleanMark(rest[0].text))) symbolCells = [rest.shift()];
      labelCells = rest.slice(0, 1);
      condCells = [...condCells, ...rest.slice(1)];
    }
    const join = (cs) => cs.map((c) => cleanMark(c.text)).filter((t) => !isBlank(t)).join(', ').replace(/^•\s*/, '');
    // "Parameter | Description": the first column is the name, the second the meaning
    if (labelCells.length > 1 && !symbolCells.length) symbolCells = [labelCells.shift()];
    let label = join(labelCells);
    let symbol = join(symbolCells);
    const conditions = [join(condCells), head.block].filter(Boolean).join(', ');
    if (!label && symbol) { label = symbol; symbol = ''; }
    const lead = !symbol && label.match(/^([VITRPIfC][A-Za-z0-9(),]{0,11})\s+([A-Z][A-Za-z0-9-]*\s.*)$/);
    if (lead && /^(?:[VITRPCf][A-Z0-9(),]+(?:MHz|kHz)?|[VITRP]\([A-Za-z0-9]+\)|T(?:stg|j|a)|V(?:in|out|cc|dd))$/.test(lead[1])) { symbol = lead[1]; label = lead[2]; }

    // "VDD +" / "0.3" wrapped over two lines is one value
    for (const k of ['min', 'typ', 'max', 'value']) {
      for (let i = 0; i + 1 < got[k].length; i++) {
        if (/[+*,-]\s*$/.test(normalize(got[k][i].t)) && normalize(got[k][i].t).length > 1 || /^[+*]\s*\d/.test(normalize(got[k][i + 1].t)) && /[A-Z]$/.test(normalize(got[k][i].t))) {
          got[k][i] = { y: (got[k][i].y + got[k][i + 1].y) / 2, t: `${got[k][i].t} ${got[k][i + 1].t}` };
          got[k].splice(i + 1, 1);
        }
      }
    }
    const numericText = ['min', 'typ', 'max', 'value'].flatMap((k) => got[k]);
    const values = numericText.filter((v) => isValue(tidyValue(v.t)) || /\d.*(?:to|~|\/).*\d/.test(v.t));
    if (!values.length) {
      // wrapped label drawn as its own row
      const sameLabel = prevRow && labelCells.some((c) => prevRow.includes(c));
      if (prev && label && !symbol && !sameLabel && !numericText.some((v) => !isBlank(v.t)) && label.length < 60) prev.label = `${prev.label} ${label}`;
      prevRow = row;
      continue;
    }
    if (!label && prev && !symbol) label = prev.label;
    if (!label) { prevRow = row; continue; }

    // several stacked limits inside one drawn row -> one spec per text line
    const ys = [];
    for (const v of [...values].sort((a, b) => b.y - a.y)) if (!ys.length || ys[ys.length - 1] - v.y > 4) ys.push(v.y);
    const stacked = ys.length > 1 && ['min', 'typ', 'max', 'value'].some((k) => got[k].filter((v) => values.includes(v)).length > 1) && ['min', 'typ', 'max', 'value'].every((k) => got[k].length <= ys.length);
    const labelLines = labelCells.flatMap((c) => c.lines);
    const condLines = condCells.flatMap((c) => c.lines);
    for (const y of stacked ? ys : [null]) {
      const at = (k) => {
        const list = y === null ? got[k] : got[k].filter((v) => Math.abs(v.y - y) <= 4);
        return list.map((v) => v.t).join(' ');
      };
      const near = (ls) => ls.filter((l) => Math.abs(l.y - y) <= 4).map((l) => cleanMark(l.text)).join(' ');
      const spec = { label, symbol, conditions, min: '', typ: '', max: '', unit: unitText(at('unit')) || unitText(got.unit.map((u) => u.t).join(' ')), page: table.page };
      if (y !== null) {
        // the text line next to the figures says which case this is
        const own = near(labelLines);
        const c = near(condLines);
        if (condLines.length > 1 && c) spec.conditions = [c, head.block].filter(Boolean).join(', ');
        if (labelLines.length > 1 && own && own !== label) {
          const title = cleanMark(labelLines[0].text);
          spec.label = own === title ? title : `${title}: ${own}`;
        }
      }
      const raw = {};
      for (const k of ['min', 'typ', 'max']) { const t = tidyValue(at(k)); if (isValue(t)) spec[k] = t; else if (!isBlank(t)) raw[k] = t; }
      const v = cleanMark(at('value'));
      if (v) {
        const m = v.match(/^([-+±]?\s*[\d.]+)\s*(?:to|~|\.{3}|…)\s*([-+]?\s*[\d.]+|\(?[A-Z][A-Z0-9()]+\)?\s*[-+]?\s*[\d.]*)$/i);
        if (m) { spec.min = tidyValue(m[1]); spec.max = tidyValue(m[2]); }
        else if (isValue(tidyValue(v))) spec.max = tidyValue(v);
      }
      if (!spec.min && !spec.typ && !spec.max) continue;
      // never hide a limit that could not be read as a number: show it as printed
      for (const [k, t] of Object.entries(raw)) spec[k] = t.slice(0, 40);
      // "2 kV" written in the value column, unit column left empty
      if (!spec.unit) {
        for (const k of ['min', 'typ', 'max']) {
          const m = spec[k].match(/^([<>≤≥]?\s*[-+±]?[\d.]+)\s*([kmµ]?[VAW]|°C|[kM]?Hz)$/);
          if (m) { spec[k] = m[1]; spec.unit = m[2]; }
        }
      }
      // "<750 V" and ESD levels are upper limits wherever they were printed
      if (spec.min && !spec.typ && !spec.max && (/^[<≤]/.test(spec.min) || /\bESD\b/.test(label))) { spec.max = spec.min; spec.min = ''; }
      if (group && /^•/.test(normalize(labelCells[0]?.text || ''))) spec.label = `${group}: ${spec.label}`;
      if (spec.label.length > 180) spec.label = `${spec.label.slice(0, 177)}…`;
      out.push(spec);
      prev = spec;
    }
    prevRow = row;
  }
  return out.filter((s) => /[A-Za-z]/.test(s.label));
}

/** Does this look like a ratings table at all? */
export const isSpecTable = (table) => readHeader(table) !== null;
