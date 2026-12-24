// Section headings and table captions: what is this part of the datasheet about?

/** Unify the many dash/minus/space characters datasheets use. */
export function normalize(s) {
  return s
    .replace(/[‐-―−﹣－]/g, '-')
    .replace(/[\u00a0\u2000-\u200b\u202f\u3000]/g, ' ')
    .replace(/²/g, '2') // I²C -> I2C
    .replace(/μ/g, 'µ')
    .replace(/\u2126/g, 'Ω')
    .replace(/º/g, '°')
    .replace(/℃/g, '°C')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isTocLine(text) {
  return /\.{4,}|(?:\. ){4,}|…{2,}/.test(text);
}

export const HEADINGS = {
  features: /^(?:key\s+|main\s+|general\s+)?features\b(?!\s+of)/i,
  applications: /^(?:typical\s+)?applications?$/i,
  description: /^(?:general\s+|device\s+|functional\s+|product\s+)?(?:description|overview)$/i,
  absMax: /(?:absolute\s+)?maximum\s+ratings?(?!\s*\(electrical)|limiting\s+values/i,
  recOp: /(?:recommended|general)\s+(?:dc\s+)?operating\s+(?:conditions?|ratings?)|^operating\s+(?:conditions?|ratings?|range)|recommended\s+(?:power\s+supply\s+)?(?:operating\s+)?characteristics/i,
  elec: /electrical\s+(?:characteristics?|specifications?)|dc\s+characteristics/i,
  pins: /pin\s*(?:configurations?|functions?|descriptions?|assignments?|definitions?|overview|list|out)\b|pinouts?\b|pin\s+connections?|terminal\s+(?:configuration|functions)/i,
  thermal: /thermal\s+(?:information|characteristics|resistance|data)/i,
  esd: /esd\s+(?:ratings?|caution)|electrical\s+sensitivity/i,
  ordering: /ordering\s+information|package\s+information|mechanical/i,
  timing: /(?:timing|switching)\s+(?:requirements|characteristics|diagrams?)/i,
  typical: /typical\s+(?:characteristics|performance)/i,
};

const NUMBERING = /^(?:\d+(?:\.\d+){0,4}\.?|[A-Z]\.\d+)\s+(?=\S)/;
const CAPTION = /^table\s*[A-Z]?\d+(?:[-.]\d+)*\s*[.:]?\s*/i;
const TAIL = /\s*(?:\(\d\)|†|\*|\((?:continued|cont\.?'?d?)\)|continued)\s*$/i;

function strip(text) {
  let t = text.replace(NUMBERING, '');
  while (TAIL.test(t)) t = t.replace(TAIL, '');
  return t.trim();
}

function match(t) {
  for (const [kind, re] of Object.entries(HEADINGS)) {
    const m = t.match(re);
    if (m) return { kind, len: m[0].length };
  }
  return null;
}

/** Kind of a section heading. Sentences that merely mention a section do not count. */
export function headingKind(text) {
  if (text.length > 90 || isTocLine(text) || CAPTION.test(text)) return null;
  const t = strip(normalize(text));
  if (!/^[A-Z]/.test(t) || /[.;,]$/.test(t) || /\b(?:see|refer|listed|the|is|are|cannot|unless|changed|added|deleted|updated|moved)\b/i.test(t)) return null;
  const m = match(t);
  return m && m.len >= t.length * 0.45 ? m.kind : null;
}

/** Table caption ("Table 7. Current characteristics"): its kind, or 'other'. */
export function captionKind(text) {
  const t = normalize(text);
  if (!CAPTION.test(t) || t.length > 130 || isTocLine(t)) return null;
  const rest = t.replace(CAPTION, '');
  // "Table 5 may cause ..." is a sentence, "Table 5: ... updated" a changelog
  if (!/^[A-Z]/.test(rest) || /\b(?:updated|added|removed|modified|corrected|changed)\b/i.test(rest)) return null;
  return match(rest)?.kind || 'other';
}

export function isNumberedHeading(line, bodySize) {
  const t = line.text;
  return /^\d+(?:\.\d+){1,4}\.?\s+[A-Z][A-Za-z]/.test(t) && t.length < 80 && line.size >= bodySize * 1.05 &&
    !/\d\s*[A-Za-z°µΩ]{1,4}$/.test(t);
}

/** Pages whose drawings are worth reading: the front plus every relevant table. */
export function pagesWithTables(pageLines) {
  const want = new Set([1, 2, 3]);
  const max = pageLines.length;
  pageLines.forEach((lines, i) => {
    if (lines.filter((l) => isTocLine(l.text)).length > 8) return;
    const kinds = new Set(lines.map((l) => captionKind(l.text) || headingKind(l.text)).filter(Boolean));
    const p = i + 1;
    if (kinds.has('absMax') || kinds.has('recOp') || kinds.has('elec')) { want.add(p); want.add(p + 1); }
    if (kinds.has('pins')) for (let k = 0; k <= 3; k++) want.add(p + k);
  });
  return [...want].filter((p) => p <= max).sort((a, b) => a - b).slice(0, 70);
}
