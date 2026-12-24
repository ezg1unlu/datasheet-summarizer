// Turns a PDF into positioned text lines and table cells using pdf.js.
// pdf.js is passed in so the same code runs in the browser (CDN build)
// and in Node tests (npm build).

import { uprightMatrix, placeItems, collectRules, recoverLostDashes, buildTables } from './tables.js';
import { pagesWithTables } from './sections.js';
import { readPinTable } from './pins.js';

/**
 * @typedef {{x:number, text:string, size:number}} Cell
 * @typedef {{page:number, y:number, size:number, text:string, cells:Cell[]}} Line
 */

/**
 * @param {any} pdfjsLib  the pdf.js module
 * @param {ArrayBuffer|Uint8Array} data  PDF bytes
 * @param {(done:number,total:number)=>void} [onProgress]
 * @returns {Promise<{lines: Line[], frontLines: Line[], tables: import('./tables.js').Table[], pageCount: number}>}
 */
export async function readPdf(pdfjsLib, data, onProgress) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const base = uprightMatrix(page);
    const items = placeItems((await page.getTextContent()).items, base);
    pages.push({ items, base, lines: itemsToLines(items, p) });
    page.cleanup();
    if (onProgress) onProgress(p, doc.numPages);
  }

  // Second pass, only on pages that matter: read the drawn table borders.
  const tables = [];
  const todo = pagesWithTables(pages.map((x) => x.lines));
  const queued = new Set(todo);
  for (let k = 0; k < todo.length; k++) {
    const p = todo[k];
    const pg = pages[p - 1];
    const page = await doc.getPage(p);
    const ops = await page.getOperatorList();
    const dashes = recoverLostDashes(ops, pdfjsLib.OPS, pg.base, pg.items);
    if (dashes.length) {
      pg.items.push(...dashes);
      pg.lines = itemsToLines(pg.items, p);
    }
    const found = buildTables(pg.items, collectRules(ops, pdfjsLib.OPS, pg.base, page.getViewport({ scale: 1 }).width), p);
    tables.push(...found);
    // a pin table can run over many pages: follow it to its end
    if (p < pages.length && !queued.has(p + 1) && found.some((t) => readPinTable(t))) { queued.add(p + 1); todo.splice(k + 1, 0, p + 1); }
    page.cleanup();
  }
  const frontLines = pages.slice(0, 3).flatMap((pg, i) => columnLines(pg.items, i + 1));
  // the same pages read column by column, for ratings listed without a table
  const columns = pagesWithTables(pages.map((x) => x.lines)).flatMap((p) => columnLines(pages[p - 1].items, p));
  const pageCount = doc.numPages;
  await doc.destroy();
  return { lines: pages.flatMap((x) => x.lines), frontLines, columnLines: columns, tables, pageCount };
}

/**
 * Groups text items that share a baseline into lines, and splits each
 * line into cells wherever there is a wide horizontal gap (table columns).
 */
export function itemsToLines(items, pageNumber) {
  const parts = items.filter((i) => !i.rot).sort((p, q) => q.y - p.y || p.x - q.x);
  const rows = [];
  for (const part of parts) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row.y - part.y) <= Math.max(2, part.size * 0.35)) row.parts.push(part);
    else rows.push({ y: part.y, parts: [part] });
  }

  return rows.map((row) => {
    row.parts.sort((p, q) => p.x - q.x);
    const cells = [];
    let cur = null;
    let prevEnd = -Infinity;
    for (const part of row.parts) {
      const gap = part.x - prevEnd;
      if (!cur || gap > part.size * 1.2) {
        cur = { x: part.x, text: part.str, size: part.size };
        cells.push(cur);
      } else {
        cur.text += (gap > part.size * 0.15 && !cur.text.endsWith(' ') ? ' ' : '') + part.str;
        cur.size = Math.max(cur.size, part.size);
      }
      prevEnd = part.x + part.w;
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    const kept = cells.filter((c) => c.text);
    return {
      page: pageNumber,
      y: row.y,
      size: Math.max(0, ...kept.map((c) => c.size)),
      text: kept.map((c) => c.text).join(' '),
      cells: kept,
    };
  }).filter((l) => l.text);
}

/**
 * Reads a two-column page column by column. Looks for the vertical gutter with
 * the longest stretch of page that no text crosses; pages without a clear
 * gutter come back as ordinary lines.
 */
export function columnLines(items, pageNumber) {
  const its = items.filter((i) => !i.rot);
  if (its.length < 20) return itemsToLines(its, pageNumber);
  const left = Math.min(...its.map((i) => i.x));
  const right = Math.max(...its.map((i) => i.x + i.w));
  // words of one text line belong together, so work on runs, not on items
  const runs = [];
  const baselines = [];
  for (const i of [...its].sort((a, b) => b.y - a.y)) {
    const row = baselines[baselines.length - 1];
    if (row && row[0].y - i.y < 2.5) row.push(i); // subscripts sit a little lower
    else baselines.push([i]);
  }
  for (const row of baselines) {
    let r = null;
    for (const i of row.sort((a, b) => a.x - b.x)) {
      if (r && i.x - r.x1 < i.size * 0.8) r.x1 = Math.max(r.x1, i.x + i.w);
      else { r = { x0: i.x, x1: i.x + i.w, y: row[0].y }; runs.push(r); }
    }
  }
  let best = null;
  for (let x = left + (right - left) * 0.35; x < left + (right - left) * 0.65; x += 3) {
    let start = 0;
    const consider = (end) => {
      const part = runs.slice(start, end);
      const l = part.filter((r) => r.x1 <= x + 3);
      const r = part.filter((q) => q.x0 >= x - 3);
      const n = Math.min(new Set(l.map((q) => Math.round(q.y / 3))).size, new Set(r.map((q) => Math.round(q.y / 3))).size);
      if (n < 7 || (best && n <= best.n)) return;
      // "Supply voltage ....... 1.71 V": short bulleted keys with values beside them are one list
      const keyed = l.filter((q) => r.some((s) => Math.abs(s.y - q.y) < 3)).length > l.length * 0.8 &&
        l.filter((q) => q.x1 - q.x0 < (x - left) * 0.6).length > l.length * 0.8;
      if (!keyed) best = { n, x, top: part[0].y, bottom: part[part.length - 1].y };
    };
    for (let k = 0; k < runs.length; k++) {
      if (runs[k].x0 < x - 3 && runs[k].x1 > x + 3) { consider(k); start = k + 1; }
    }
    consider(runs.length);
  }
  if (!best) return itemsToLines(its, pageNumber);
  const inBand = (i) => i.y <= best.top + 0.1 && i.y >= best.bottom - 0.1;
  return [
    // above and below may have columns of their own
    ...columnLines(its.filter((i) => i.y > best.top + 0.1), pageNumber),
    ...itemsToLines(its.filter((i) => inBand(i) && i.x < best.x), pageNumber),
    ...itemsToLines(its.filter((i) => inBand(i) && i.x >= best.x), pageNumber),
    ...columnLines(its.filter((i) => i.y < best.bottom - 0.1), pageNumber),
  ];
}
