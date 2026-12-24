// Rebuilds real table cells from the lines drawn on a PDF page.
//
// Datasheet tables are full of merged cells ("V" written once for four rows),
// wrapped labels and rotated headers. Reading them as plain text lines mixes
// columns up, so this module uses the ruling lines: vertical rules give the
// column borders, horizontal rules give the rows *per column*, and a merged
// cell is simply a cell that no rule crosses.

/**
 * @typedef {{x:number,y:number,w:number,size:number,str:string,rot:boolean}} Item
 * @typedef {{text:string, lines:{y:number,text:string}[], top:number, bottom:number, c0:number, c1:number}} Cell
 * @typedef {{page:number, left:number, right:number, top:number, bottom:number, cols:number[], rows:Cell[][]}} Table
 */

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Matrix from PDF user space to an upright page with y pointing up. */
export function uprightMatrix(page) {
  const vp = page.getViewport({ scale: 1 });
  return mul([1, 0, 0, -1, 0, vp.height], vp.transform);
}

// Symbol-font characters that PDFs map to the private use area
const SYMBOLS = {
  '\uf020': ' ', '\uf02d': '-', '\uf02b': '+', '\uf03c': '<', '\uf03e': '>', '\uf0a3': '≤', '\uf0b3': '≥',
  '\uf0b1': '±', '\uf0b0': '°', '\uf06d': 'µ', '\uf057': 'Ω', '\uf0b4': '×', '\uf0b7': '•', '\uf0a7': '•',
  '\uf044': 'Δ', '\uf053': 'Σ', '\uf071': 'θ', '\uf028': '(', '\uf029': ')',
};
const fixChars = (s) => s.replace(/[\uf020-\uf0ff]/g, (c) => SYMBOLS[c] ?? c).replace(/[\u0000-\u001f\u00ad]/g, (c) => (c === '\u00ad' ? '-' : ' '));

/**
 * Some fonts carry a dash glyph without a usable character code, and pdf.js
 * drops it: "-40" would silently turn into "40". The drawing commands still
 * contain an empty "show text" at that spot, so put the sign back when the
 * hole is as wide as a dash and a number starts right after it.
 */
export function recoverLostDashes(opList, OPS, base, items) {
  const out = [];
  const { fnArray, argsArray } = opList;
  let ctm = base;
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0];
  let size = 0;
  let fresh = true;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const a = argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, a);
    else if (fn === OPS.beginText) { tm = [1, 0, 0, 1, 0, 0]; fresh = true; }
    else if (fn === OPS.setTextMatrix) { tm = Array.isArray(a[0]) || a[0]?.length ? [...a[0]] : [...a]; fresh = true; }
    else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText) { tm = mul(tm, [1, 0, 0, 1, a[0], a[1]]); fresh = true; }
    else if (fn === OPS.setFont) size = Math.abs(a[1]);
    else if (fn === OPS.showText) {
      const glyphs = a[0].filter((g) => g && typeof g === 'object');
      if (!glyphs.length && fresh) {
        const m = mul(ctm, tm);
        const s = size * Math.hypot(m[2], m[3]);
        const next = items.find((it) => !it.rot && Math.abs(it.y - m[5]) < 1 && it.x - m[4] > s * 0.3 && it.x - m[4] < s * 0.95 && /^\d/.test(it.str));
        if (next) out.push({ x: m[4], y: m[5], w: next.x - m[4], size: s, str: '-', rot: false });
      }
      fresh = false;
    }
  }
  return out;
}

/** Text items in upright page coordinates; rotated text keeps its box centre. */
export function placeItems(items, base) {
  const out = [];
  for (const it of items) {
    if (!it.str || !it.str.trim() || !it.transform) continue;
    const str = fixChars(it.str);
    if (!str.trim()) continue;
    const [a, b, c, d, x, y] = mul(base, it.transform);
    const size = Math.hypot(c, d) || it.height || 10;
    const w = it.width || 0;
    if (Math.abs(b) > Math.abs(a)) {
      const dir = Math.sign(b);
      out.push({ x: x - dir * size * 0.35, y: y + (dir * w) / 2, w: 0, size, str, rot: true, dir });
    } else if (a > 0) {
      // bold faked by printing the same words twice
      const twin = out.slice(-6).some((o) => !o.rot && o.str === str && Math.abs(o.x - x) < 1 && Math.abs(o.y - y) < 1);
      if (!twin) out.push({ x, y, w, size, str, rot: false });
    }
  }
  return out;
}

/** Collects horizontal and vertical line segments (strokes and thin fills). */
export function collectRules(opList, OPS, base, width = Infinity) {
  const h = [];
  const v = [];
  let ctm = base;
  const stack = [];
  const { fnArray, argsArray } = opList;
  const add = (p, q) => {
    if (!p || !q) return;
    // page backgrounds and trim marks are not table borders
    const x0 = Math.min(p[0], q[0]);
    const x1 = Math.max(p[0], q[0]);
    if (x0 < 6 && (x1 > width - 6 || x1 < 6) || x0 > width - 6) return;
    const dx = Math.abs(p[0] - q[0]);
    const dy = Math.abs(p[1] - q[1]);
    if (dy <= 2.2 && dx > 4) h.push({ x0: Math.min(p[0], q[0]), x1: Math.max(p[0], q[0]), y: (p[1] + q[1]) / 2 });
    else if (dx <= 2.2 && dy > 2.5) v.push({ x: (p[0] + q[0]) / 2, y0: Math.min(p[1], q[1]), y1: Math.max(p[1], q[1]) });
  };
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (args?.[0]) ctm = mul(ctm, args[0]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === OPS.constructPath) {
      const next = fnArray[i + 1];
      if (next === OPS.clip || next === OPS.eoClip || next === OPS.endPath) continue;
      const [ops, co] = args;
      const pt = (x, y) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
      let k = 0;
      let cur = null;
      let start = null;
      for (const op of ops) {
        if (op === OPS.moveTo) { cur = start = pt(co[k], co[k + 1]); k += 2; }
        else if (op === OPS.lineTo) {
          const p = pt(co[k], co[k + 1]);
          k += 2;
          if (cur) add(cur, p);
          cur = p;
        } else if (op === OPS.rectangle) {
          const p = pt(co[k], co[k + 1]);
          const q = pt(co[k] + co[k + 2], co[k + 1] + co[k + 3]);
          k += 4;
          const thin = Math.abs(p[0] - q[0]) <= 2.2 || Math.abs(p[1] - q[1]) <= 2.2;
          if (thin) add(p, q);
          else {
            add(p, [q[0], p[1]]); add([p[0], q[1]], q);
            add(p, [p[0], q[1]]); add([q[0], p[1]], q);
          }
        } else if (op === OPS.curveTo) { cur = pt(co[k + 4], co[k + 5]); k += 6; }
        else if (op === OPS.curveTo2 || op === OPS.curveTo3) { cur = pt(co[k + 2], co[k + 3]); k += 4; }
        else if (op === OPS.closePath && cur && start) { add(cur, start); cur = start; }
      }
    }
  }
  return { h, v };
}

const JOIN = 3.6; // rules of neighbouring cells may stop this far apart

function mergeSpans(spans, gap = JOIN) {
  const s = [...spans].sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + gap) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Groups numbers that differ by at most tol; returns the group means. */
function cluster(values, tol) {
  const s = [...values].sort((a, b) => a - b);
  const out = [];
  for (const v of s) {
    const g = out[out.length - 1];
    if (g && v - g.max <= tol) { g.max = v; g.sum += v; g.n++; } else out.push({ max: v, sum: v, n: 1 });
  }
  return out.map((g) => ({ at: g.sum / g.n, n: g.n }));
}

const covered = (spans, a, b) => spans.reduce((s, [p, q]) => s + Math.max(0, Math.min(b, q) - Math.max(a, p)), 0) / Math.max(0.1, b - a);

/** Joins positioned items into reading-order lines; sub/superscripts stay inline. */
export function joinItems(items) {
  const upright = items.filter((i) => !i.rot);
  const rot = items.filter((i) => i.rot);
  const lines = [];
  const add = (it) => {
    let best = null;
    for (const l of lines) {
      const d = Math.abs(l.y - it.y);
      const tol = it.size < l.size * 0.86 ? l.size * 0.62 : l.size * 0.4;
      if (d <= tol && (!best || d < best.d)) best = { l, d };
    }
    if (best) best.l.items.push(it);
    else lines.push({ y: it.y, size: it.size, items: [it] });
  };
  // big text first, so that subscripts attach to an existing baseline
  [...upright].sort((a, b) => (b.size - a.size > 0.8 || a.size - b.size > 0.8 ? b.size - a.size : b.y - a.y)).forEach(add);
  lines.sort((a, b) => b.y - a.y);
  const out = lines.map((l) => {
    l.items.sort((a, b) => a.x - b.x);
    let text = '';
    let end = null;
    const runs = [];
    for (const it of l.items) {
      // a small raised digit after a number is a footnote mark ("300" + "6" is
      // not 3006), except after a 10, where it is a power of ten
      if (it.size < l.size * 0.8 && it.y > l.y + 1.5 && /^\s*\d{1,2}\s*$/.test(it.str) && /\d\s*$/.test(text)) {
        if (/(?:^|\D)10\s*$/.test(text)) { text += `^${it.str.trim()}`; end = it.x + it.w; if (runs.length) runs[runs.length - 1].text += `^${it.str.trim()}`; }
        continue;
      }
      // raised, small "(1)" is a footnote mark, not data
      if (it.size < l.size * 0.86 && it.y > l.y + 0.5 && /^\s*(?:\(\d{1,2}\)\s*)+$/.test(it.str)) continue;
      if (end !== null && it.x - end > it.size * 0.16 && !/\s$/.test(text)) text += ' ';
      const gap = end === null ? Infinity : it.x - end;
      if (gap > Math.max(it.size, l.size) * 0.75) runs.push({ x0: it.x, x1: it.x + it.w, text: it.str });
      else {
        const r = runs[runs.length - 1];
        r.text += (gap > it.size * 0.16 ? ' ' : '') + it.str;
        r.x1 = Math.max(r.x1, it.x + it.w);
      }
      text += it.str;
      end = Math.max(end ?? -Infinity, it.x + it.w);
    }
    for (const r of runs) r.text = r.text.replace(/\s+/g, ' ').trim();
    return { y: l.y, text: text.replace(/\s+/g, ' ').trim(), runs: runs.filter((r) => r.text) };
  }).filter((l) => l.text);
  if (rot.length) {
    const dir = rot[0].dir;
    const cols = cluster(rot.map((r) => r.x), 3).sort((a, b) => dir * (a.at - b.at));
    const text = cols.map((c) => rot.filter((r) => Math.abs(r.x - c.at) <= 4)
      .sort((a, b) => dir * (a.y - b.y)).map((r) => r.str).join('')).join(' ');
    const t = text.replace(/\s+/g, ' ').trim();
    out.push({ y: rot[0].y, text: t, runs: [{ x0: rot[0].x, x1: rot[0].x, text: t }] });
  }
  return out;
}

/** One text item can run across a border ("H10 H11"): cut it at the space there. */
function splitAtBorders(items, edges) {
  return items.flatMap((it) => {
    if (it.rot || !/\S\s+\S/.test(it.str)) return [it];
    const e = edges.find((b) => b.spans && b.x > it.x + 3 && b.x < it.x + it.w - 3 && covered(b.spans, it.y, it.y + it.size * 0.6) > 0.9);
    if (!e) return [it];
    const at = ((e.x - it.x) / it.w) * it.str.length;
    const gaps = [...it.str.matchAll(/\s+/g)].map((m) => ({ a: m.index, b: m.index + m[0].length }));
    const g = gaps.reduce((p, q) => (Math.abs((q.a + q.b) / 2 - at) < Math.abs((p.a + p.b) / 2 - at) ? q : p));
    if (Math.abs((g.a + g.b) / 2 - at) > Math.max(3, it.str.length * 0.3)) return [it];
    const w = it.w / it.str.length;
    return [{ ...it, str: it.str.slice(0, g.a), w: Math.min(g.a * w, e.x - it.x - 0.5) },
      ...splitAtBorders([{ ...it, str: it.str.slice(g.b), x: Math.max(it.x + g.b * w, e.x + 0.5), w: it.w - g.b * w }], edges)];
  });
}

/** Cell text; side-by-side blocks inside one cell are read block by block. */
function cellLines(items) {
  const up = items.filter((i) => !i.rot);
  if (up.length < 2 || up.length !== items.length) return joinItems(items);
  const size = Math.max(...up.map((i) => i.size));
  const spans = mergeSpans(up.map((i) => [i.x, i.x + i.w]), size * 0.7);
  if (spans.length < 2) return joinItems(items);
  const blocks = spans.map(([a, b]) => joinItems(up.filter((i) => i.x >= a - 0.1 && i.x <= b)));
  if (blocks.every((b) => b.length <= 1)) return joinItems(items);
  return blocks.flat();
}

/**
 * Some tables leave out a border: "A0    1" in one cell is really a name and a
 * pin number. When most cells of a column show two texts with the same empty
 * strip between them, the strip is a column border.
 */
function splitHiddenColumns(table) {
  for (let c = 0; c < table.cols.length - 1; c++) {
    const own = [...new Set(table.rows.map((r) => r[c]))].filter((x) => x.c0 === x.c1 && x.text);
    const two = own.filter((x) => x.lines.some((l) => l.runs.length === 2 && l.runs[1].x0 - l.runs[0].x1 > 6));
    if (two.length < 3 || two.length < own.length * 0.6) continue;
    const pairs = two.flatMap((x) => x.lines.filter((l) => l.runs.length === 2));
    const a = Math.max(...pairs.map((l) => l.runs[0].x1));
    const b = Math.min(...pairs.map((l) => l.runs[1].x0));
    if (b - a < 3) continue;
    const at = (a + b) / 2;
    const made = new Map();
    const conv = (cell) => {
      if (made.has(cell)) return made.get(cell);
      let out;
      if (cell.c0 === c && cell.c1 === c) {
        out = [(r) => (r.x0 + r.x1) / 2 < at, (r) => (r.x0 + r.x1) / 2 >= at].map((side, k) => {
          const lines = cell.lines.map((l) => ({ y: l.y, runs: l.runs.filter(side) })).filter((l) => l.runs.length)
            .map((l) => ({ ...l, text: l.runs.map((r) => r.text).join(' ') }));
          return { ...cell, lines, text: lines.map((l) => l.text).join(' '), c0: c + k, c1: c + k };
        });
      } else {
        const moved = { ...cell, c0: cell.c0 > c ? cell.c0 + 1 : cell.c0, c1: cell.c1 >= c ? cell.c1 + 1 : cell.c1 };
        out = [moved, moved];
      }
      made.set(cell, out);
      return out;
    };
    table.rows = table.rows.map((r) => r.flatMap((cell, i) => (i === c ? conv(cell) : [conv(cell)[0]])));
    table.cols.splice(c + 1, 0, at);
    c++;
  }
  return table;
}

/**
 * @param {Item[]} items
 * @param {{h:any[], v:any[]}} rules
 * @returns {Table[]}
 */
export function buildTables(items, rules, page) {
  // 1. horizontal levels
  const levels = cluster(rules.h.map((r) => r.y), 1.6).map(({ at }) => {
    const raw = rules.h.filter((r) => Math.abs(r.y - at) <= 2.2);
    return { y: at, raw, spans: mergeSpans(raw.map((r) => [r.x0, r.x1])) };
  }).sort((a, b) => b.y - a.y);
  // 2. vertical borders
  const verts = cluster(rules.v.filter((r) => r.y1 - r.y0 > 5).map((r) => r.x), 6.5).map(({ at }) => ({
    x: at,
    spans: mergeSpans(rules.v.filter((r) => Math.abs(r.x - at) <= 6.5).map((r) => [r.y0, r.y1])),
  }));

  // 3. table regions: stacks of rules joined by vertical borders, or (for
  //    tables drawn with horizontal rules only) stacks of similar width
  const wide = [];
  levels.forEach((lv) => lv.spans.forEach(([a, b]) => { if (b - a >= 60) wide.push({ y: lv.y, a, b }); }));
  const regions = [];
  const used = new Set();
  for (const w of wide) {
    if (used.has(w)) continue;
    const reg = { left: w.a, right: w.b, top: w.y, bottom: w.y };
    used.add(w);
    let grew = true;
    while (grew) {
      grew = false;
      for (const o of wide) {
        if (used.has(o) || o.y > reg.top + 1) continue;
        const overlap = Math.min(o.b, reg.right) - Math.max(o.a, reg.left);
        if (overlap < 0.9 * (o.b - o.a) && overlap < 0.9 * (reg.right - reg.left)) continue;
        if (o.a < reg.left - 25 || o.b > reg.right + 25) continue;
        const gapTop = reg.bottom;
        const joined = o.y >= gapTop - 4 || verts.some((vt) => vt.x >= reg.left - 4 && vt.x <= reg.right + 4 &&
          (1 - covered(vt.spans, o.y, gapTop)) * (gapTop - o.y) < 4);
        const same = Math.abs(o.a - reg.left) < 4 && Math.abs(o.b - reg.right) < 4;
        const textBetween = () => joinItems(items.filter((i) => i.y < gapTop && i.y > o.y && i.x > reg.left - 5 && i.x < reg.right + 5));
        if (joined || (same && gapTop - o.y < 140 && !textBetween().some((l) =>
          /^(?:\d+(?:\.\d+)+\s+[A-Z]|\(\d+\)\s|table\s+\d|figure\s+\d|notes?:)/i.test(l.text) || l.text.length > 150))) {
          reg.left = Math.min(reg.left, o.a);
          reg.right = Math.max(reg.right, o.b);
          reg.bottom = Math.min(reg.bottom, o.y);
          used.add(o);
          grew = true;
        }
      }
    }
    if (reg.top - reg.bottom > 12) regions.push(reg);
  }

  const tables = [];
  for (const reg of regions) {
    const inside = verts.map((vt) => ({ x: vt.x, spans: vt.spans.map(([a, b]) => [Math.max(a, reg.bottom), Math.min(b, reg.top)]).filter(([a, b]) => b - a > 5) }))
      .filter((vt) => vt.x > reg.left - 5 && vt.x < reg.right + 5 && vt.spans.length);
    let edges = inside.filter((vt) => vt.x > reg.left + 6 && vt.x < reg.right - 6);
    if (!edges.length) {
      // no vertical rules: cells often still draw their own piece of each rule
      const ends = levels.filter((l) => l.y <= reg.top + 1 && l.y >= reg.bottom - 1)
        .flatMap((l) => l.raw.flatMap((r) => [r.x0, r.x1])).filter((x) => x > reg.left + 6 && x < reg.right - 6);
      edges = cluster(ends, 3).filter((e) => e.n >= 4).map((e) => ({ x: e.at, spans: null }));
    }
    if (!edges.length || edges.length > 40) continue;
    const cols = [reg.left, ...edges.map((e) => e.x), reg.right];
    const n = cols.length - 1;
    const lv = levels.filter((l) => l.y <= reg.top + 1 && l.y >= reg.bottom - 1);
    const mine = splitAtBorders(items, edges).filter((i) => i.y < reg.top + 1 && i.y > reg.bottom - 1 &&
      i.x + Math.min(i.w, 4) / 2 > reg.left - 2 && i.x < reg.right + 2);

    // row borders per column
    const colLevels = [];
    for (let c = 0; c < n; c++) {
      const pad = Math.min(3, (cols[c + 1] - cols[c]) * 0.15);
      const ys = lv.filter((l) => covered(l.spans, cols[c] + pad, cols[c + 1] - pad) > 0.85).map((l) => l.y);
      if (!ys.length || ys[0] < reg.top - 2) ys.unshift(reg.top);
      if (ys[ys.length - 1] > reg.bottom + 2) ys.push(reg.bottom);
      colLevels.push(ys);
    }
    const all = cluster(colLevels.flat(), 2).map((g) => g.at).sort((a, b) => b - a);
    const cache = new Map();
    const cellAt = (c, y) => {
      const ys = colLevels[c];
      let i = 0;
      while (i < ys.length - 2 && ys[i + 1] > y) i++;
      const top = ys[i];
      const bottom = ys[i + 1];
      // merged across columns where no vertical border separates them
      const open = (e) => e.spans && covered(e.spans, bottom + 1, top - 1) < 0.4 &&
        covered(e.spans, Math.max(bottom, y - 3), Math.min(top, y + 3)) < 0.4;
      let c0 = c;
      let c1 = c;
      while (c0 > 0 && open(edges[c0 - 1])) c0--;
      while (c1 < n - 1 && open(edges[c1])) c1++;
      const key = `${c0}|${c1}|${Math.round(top)}|${Math.round(bottom)}`;
      if (!cache.has(key)) {
        const its = mine.filter((it) => {
          const x = it.rot ? it.x : it.x + Math.min(it.w / 2, 6);
          const yy = it.rot ? it.y : it.y + it.size * 0.3;
          return x >= cols[c0] - 1 && x < cols[c1 + 1] + (c1 === n - 1 ? 3 : -0.5) && yy < top + 0.5 && yy > bottom - 0.5;
        });
        const lines = cellLines(its);
        cache.set(key, { text: lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim(), lines, top, bottom, c0, c1 });
      }
      return cache.get(key);
    };
    const rows = [];
    for (let i = 0; i + 1 < all.length; i++) {
      if (all[i] - all[i + 1] < 4) continue;
      const y = (all[i] + all[i + 1]) / 2;
      const row = Array.from({ length: n }, (_, c) => cellAt(c, y));
      if (row.some((c) => c.text)) rows.push(row);
    }
    if (rows.length) tables.push(splitHiddenColumns({ page, left: reg.left, right: reg.right, top: reg.top, bottom: reg.bottom, cols, rows }));
  }
  return tables.sort((a, b) => b.top - a.top);
}
