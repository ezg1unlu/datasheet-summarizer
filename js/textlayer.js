// Turns a PDF into positioned text lines using pdf.js.
// pdf.js is passed in so the same code runs in the browser (CDN build)
// and in Node tests (npm build).

/**
 * @typedef {{x:number, text:string, size:number}} Cell
 * @typedef {{page:number, y:number, size:number, text:string, cells:Cell[]}} Line
 */

/**
 * @param {any} pdfjsLib  the pdf.js module
 * @param {ArrayBuffer|Uint8Array} data  PDF bytes
 * @param {(done:number,total:number)=>void} [onProgress]
 * @returns {Promise<{lines: Line[], pageCount: number}>}
 */
export async function pdfToLines(pdfjsLib, data, onProgress) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    lines.push(...groupItemsIntoLines(content.items, p));
    page.cleanup();
    if (onProgress) onProgress(p, doc.numPages);
  }
  await doc.destroy();
  return { lines, pageCount: lines.length ? Math.max(...lines.map((l) => l.page)) : 0 };
}

/**
 * Groups pdf.js text items that share a baseline into lines, and splits each
 * line into cells wherever there is a wide horizontal gap (table columns).
 */
export function groupItemsIntoLines(items, pageNumber) {
  const parts = [];
  for (const it of items) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const [a, b, , d, x, y] = it.transform;
    if (Math.abs(b) > 0.01 && Math.abs(a) < 0.01) continue; // skip vertical text
    const size = Math.abs(d) || it.height || 10;
    parts.push({ x, y, size, width: it.width || 0, str: it.str });
  }
  parts.sort((p, q) => q.y - p.y || p.x - q.x);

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
      prevEnd = part.x + part.width;
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    const kept = cells.filter((c) => c.text);
    return {
      page: pageNumber,
      y: row.y,
      size: Math.max(...kept.map((c) => c.size)),
      text: kept.map((c) => c.text).join(' '),
      cells: kept,
    };
  }).filter((l) => l.text);
}
