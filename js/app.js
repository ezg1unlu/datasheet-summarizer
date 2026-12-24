import { readPdf } from './textlayer.js';
import { summarize } from './extract.js';
import { renderSummary, renderPins, toMarkdown } from './render.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build';
let pdfjsPromise;
function loadPdfJs() {
  pdfjsPromise ??= import(`${PDFJS}/pdf.min.mjs`).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
    return lib;
  });
  return pdfjsPromise;
}

const $ = (id) => document.getElementById(id);
const state = { summary: null, lines: [], pdfUrl: null };

function show(el, on = true) { el.hidden = !on; }

function setProgress(done, total, label) {
  show($('progress'), true);
  $('progress').querySelector('.bar').style.width = `${total ? (done / total) * 100 : 5}%`;
  $('progress').querySelector('.label').textContent = label;
}

async function handle(bytes, fileName) {
  show($('error'), false);
  show($('result'), false);
  setProgress(0, 0, 'Loading PDF reader…');
  try {
    const pdfjs = await loadPdfJs();
    if (state.pdfUrl) URL.revokeObjectURL(state.pdfUrl);
    state.pdfUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    // pdf.js may transfer the buffer to its worker, so give it a copy
    const { lines, ...meta } = await readPdf(pdfjs, bytes.slice(0), (d, t) => setProgress(d, t, `Reading page ${d} of ${t}…`));
    state.lines = lines;
    state.summary = summarize(lines, { ...meta, fileName });
    $('summary').innerHTML = renderSummary(state.summary);
    document.title = `${state.summary.part?.value || fileName} · Datasheet Summarizer`;
    show($('intro'), false);
    show($('progress'), false);
    show($('result'), true);
    $('q').value = '';
    $('hits').innerHTML = '';
    window.scrollTo({ top: 0 });
  } catch (err) {
    console.error(err);
    show($('progress'), false);
    $('error').textContent = /password/i.test(err?.message || '')
      ? 'This PDF is password-protected.'
      : `Could not read this file as a PDF (${err?.message || err}).`;
    show($('error'), true);
  }
}

async function handleFile(file) {
  if (!file) return;
  if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) {
    $('error').textContent = 'Please choose a PDF file.';
    return show($('error'), true);
  }
  handle(new Uint8Array(await file.arrayBuffer()), file.name);
}

// ---- input
$('file').addEventListener('change', (e) => handleFile(e.target.files[0]));
const drop = $('drop');
drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => handleFile(e.dataTransfer.files[0]));
// allow dropping anywhere on the page
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { if (!drop.contains(e.target)) { e.preventDefault(); handleFile(e.dataTransfer.files[0]); } });

document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', async () => {
  const name = b.dataset.sample;
  const res = await fetch(`tests/fixtures/${name}`);
  handle(new Uint8Array(await res.arrayBuffer()), name);
}));

$('again').addEventListener('click', () => {
  show($('result'), false);
  show($('intro'), true);
  $('file').value = '';
  document.title = 'Datasheet Summarizer';
});

// ---- package picker: exports follow the chosen package
$('summary').addEventListener('change', (e) => {
  if (e.target.id !== 'pkg') return;
  state.summary.pinPackage = e.target.value || null;
  $('pinout').innerHTML = renderPins(state.summary, e.target.value);
});

// ---- page links open the original PDF at that page
$('summary').addEventListener('click', (e) => {
  const a = e.target.closest('a.pg');
  if (!a) return;
  e.preventDefault();
  window.open(`${state.pdfUrl}#page=${a.dataset.page}`, '_blank');
});
$('hits').addEventListener('click', (e) => {
  const a = e.target.closest('a.pg');
  if (!a) return;
  e.preventDefault();
  window.open(`${state.pdfUrl}#page=${a.dataset.page}`, '_blank');
});

// ---- exports
const baseName = () => (state.summary.part?.value || state.summary.fileName || 'datasheet').replace(/\.pdf$/i, '');
function download(text, name, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('copy-md').addEventListener('click', async (e) => {
  await navigator.clipboard.writeText(toMarkdown(state.summary));
  const b = e.currentTarget;
  b.textContent = 'Copied ✓';
  setTimeout(() => { b.textContent = 'Copy Markdown'; }, 1500);
});
$('dl-md').addEventListener('click', () => download(toMarkdown(state.summary), `${baseName()}-summary.md`, 'text/markdown'));
$('dl-json').addEventListener('click', () => download(JSON.stringify(state.summary, null, 2), `${baseName()}-summary.json`, 'application/json'));
$('print').addEventListener('click', () => window.print());

// ---- full-text search
const escHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
$('q').addEventListener('input', (e) => {
  const q = e.target.value.trim();
  if (q.length < 2) { $('hits').innerHTML = ''; return; }
  const src = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(src, 'i'); // no "g": test() must not keep state between lines
  const hits = state.lines.filter((l) => re.test(l.text)).slice(0, 60);
  $('hits').innerHTML = hits.length
    ? hits.map((l) => `<li><a class="pg" href="#" data-page="${l.page}">p.${l.page}</a> ${escHtml(l.text).replace(new RegExp(src, 'gi'), (m) => `<mark>${m}</mark>`)}</li>`).join('')
    : '<li class="muted">No matches.</li>';
});
