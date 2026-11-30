// Turns a summary object into HTML (for the page) and Markdown (for export).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pageLink = (p) => (p ? `<a class="pg" href="#" data-page="${p}" title="Open page ${p} of the PDF">p.${p}</a>` : '');

/** Splits a row's values into min / typ / max columns. */
export function columns(row, kind) {
  const v = row.values;
  if (v.length === 1) return kind === 'absMax' ? ['', '', v[0]] : ['', v[0], ''];
  if (v.length === 2) return [v[0], '', v[1]];
  return v.slice(-3);
}

function fact(label, item, extra = '') {
  const value = item?.value;
  return `<div class="fact${value ? '' : ' missing'}">
    <div class="fact-label">${esc(label)}</div>
    <div class="fact-value">${value ? esc(value) : 'not found'} ${value ? pageLink(item.page) : ''}</div>
    ${extra}
  </div>`;
}

function specTable(title, rows, kind, hint) {
  if (!rows.length) return '';
  // drop the Typ column when no row has a typical value (common in abs-max tables)
  const hasTyp = rows.some((r) => columns(r, kind)[1] !== '');
  const typ = (x) => (hasTyp ? x : '');
  return `<section class="block">
    <h3>${esc(title)}</h3>
    ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
    <div class="table-wrap"><table>
      <thead><tr><th>Parameter</th><th class="n">Min</th>${typ('<th class="n">Typ</th>')}<th class="n">Max</th><th>Unit</th><th></th></tr></thead>
      <tbody>${rows.map((r) => {
        const [mn, ty, mx] = columns(r, kind);
        return `<tr><td>${esc(r.label)}</td><td class="n">${esc(mn)}</td>${typ(`<td class="n">${esc(ty)}</td>`)}<td class="n">${esc(mx)}</td><td>${esc(r.unit)}</td><td>${pageLink(r.page)}</td></tr>`;
      }).join('')}</tbody>
    </table></div>
  </section>`;
}

export function renderSummary(s) {
  if (!s.textFound) {
    return `<div class="empty-state"><h2>No text layer in this PDF</h2>
      <p>This looks like a scanned datasheet (images only). The summarizer reads the PDF's text,
      so it needs a PDF with selectable text. Try the manufacturer's original download.</p></div>`;
  }
  const chips = (list) => list.length
    ? list.map((x) => `<span class="chip" title="${esc(x.count)} mentions">${esc(x.value)}</span>`).join('')
    : '<span class="muted">not found</span>';

  const head = `<header class="sum-head">
    <div>
      <div class="part">${esc(s.part?.value || s.fileName || 'Unknown part')}</div>
      ${s.part?.family?.length ? `<div class="family">also: ${s.part.family.map(esc).join(', ')}</div>` : ''}
      <div class="title">${esc(s.title?.value || '')}</div>
    </div>
    <div class="meta">
      ${s.manufacturer ? `<div>${esc(s.manufacturer.value)}</div>` : ''}
      <div>${s.pageCount} pages</div>
      ${s.fileName ? `<div class="file">${esc(s.fileName)}</div>` : ''}
    </div>
  </header>`;

  const facts = `<section class="facts">
    ${fact('Supply voltage', s.supply, s.supply?.source ? `<div class="src">${esc(s.supply.source)}</div>` : '')}
    ${fact('Operating temperature', s.temperature)}
    ${fact('Storage temperature', s.storageTemperature)}
    ${s.i2cAddress ? fact('I2C address', s.i2cAddress) : ''}
    <div class="fact wide"><div class="fact-label">Interfaces</div><div class="chips">${chips(s.protocols)}</div></div>
    <div class="fact wide"><div class="fact-label">Packages</div><div class="chips">${chips(s.packages)}</div></div>
  </section>`;

  const desc = s.description ? `<section class="block"><h3>Overview ${pageLink(s.description.page)}</h3><p>${esc(s.description.value)}</p></section>` : '';

  const feats = s.features.length ? `<section class="block"><h3>Features ${pageLink(s.features[0].page)}</h3>
    <ul class="features">${s.features.map((f) => `<li class="${f.sub ? 'sub' : ''}">${esc(f.value)}</li>`).join('')}</ul></section>` : '';

  const freqs = s.frequencies.length ? `<section class="block"><h3>Speed / frequency mentions</h3>
    <ul class="plain">${s.frequencies.map((f) => `<li><b>${esc(f.value)}</b> <span class="muted">${esc(f.source)}</span> ${pageLink(f.page)}</li>`).join('')}</ul></section>` : '';

  const pins = s.pins.length ? `<section class="block"><h3>Pinout <span class="muted">(${s.pins.length} pins)</span> ${pageLink(s.pins[0].page)}</h3>
    <div class="table-wrap"><table class="pins">
      <thead><tr><th class="n">Pin</th><th>Name</th><th>Type</th><th>Description</th></tr></thead>
      <tbody>${s.pins.map((p) => `<tr><td class="n">${esc(p.number)}</td><td class="pin-name ${pinClass(p)}">${esc(p.name)}</td><td>${esc(p.type)}</td><td>${esc(p.description)}</td></tr>`).join('')}</tbody>
    </table></div></section>` : '<section class="block"><h3>Pinout</h3><p class="muted">No pin table recognised. Use search below (try "pin").</p></section>';

  return head + facts + desc +
    `<div class="cols"><div>${feats}${freqs}</div><div>${pins}</div></div>` +
    specTable('Absolute maximum ratings', s.absoluteMax, 'absMax', 'Stress limits. Exceeding these can damage the part; do not design to them.') +
    specTable('Recommended operating conditions', s.recommended, 'recOp', 'Design to these.') +
    `<p class="disclaimer">Extracted automatically with text rules, not read by a human. Check every value against the datasheet before you rely on it (click the p.N links).</p>`;
}

/** Colour-codes pins by role, the way people mark up a pinout by hand. */
function pinClass(p) {
  const n = p.name.toUpperCase();
  if (/^(GND|VSS|AGND|DGND|PGND|EP|PAD)/.test(n) || /^G(ROUND)?$/i.test(p.type)) return 'gnd';
  if (/^(V[A-Z0-9]*|AVDD|DVDD)$/.test(n) || /^(P|PWR|POWER|SUPPLY)$/i.test(p.type)) return 'pwr';
  if (/^(NC|DNC|N\/C)$/.test(n)) return 'nc';
  return '';
}

// ---------------------------------------------------------------- markdown

export function toMarkdown(s) {
  const out = [];
  const pg = (p) => (p ? ` (p.${p})` : '');
  out.push(`# ${s.part?.value || s.fileName || 'Datasheet summary'}`);
  if (s.title) out.push(`*${s.title.value}*`);
  out.push('');
  if (s.manufacturer) out.push(`- **Manufacturer:** ${s.manufacturer.value}`);
  out.push(`- **Supply voltage:** ${s.supply ? s.supply.value + pg(s.supply.page) : 'not found'}`);
  out.push(`- **Operating temperature:** ${s.temperature ? s.temperature.value + pg(s.temperature.page) : 'not found'}`);
  if (s.storageTemperature) out.push(`- **Storage temperature:** ${s.storageTemperature.value}${pg(s.storageTemperature.page)}`);
  if (s.i2cAddress) out.push(`- **I2C address:** ${s.i2cAddress.value}${pg(s.i2cAddress.page)}`);
  out.push(`- **Interfaces:** ${s.protocols.map((p) => p.value).join(', ') || 'not found'}`);
  out.push(`- **Packages:** ${s.packages.map((p) => p.value).join(', ') || 'not found'}`);
  if (s.description) out.push('', '## Overview', s.description.value);
  if (s.features.length) {
    out.push('', '## Features');
    s.features.forEach((f) => out.push(`${f.sub ? '  ' : ''}- ${f.value}`));
  }
  const cell = (x) => String(x ?? '').replace(/\|/g, '\\|');
  if (s.pins.length) {
    out.push('', '## Pinout', '', '| Pin | Name | Type | Description |', '|---|---|---|---|');
    s.pins.forEach((p) => out.push(`| ${cell(p.number)} | ${cell(p.name)} | ${cell(p.type)} | ${cell(p.description)} |`));
  }
  for (const [title, rows, kind] of [['Absolute maximum ratings', s.absoluteMax, 'absMax'], ['Recommended operating conditions', s.recommended, 'recOp']]) {
    if (!rows.length) continue;
    out.push('', `## ${title}`, '', '| Parameter | Min | Typ | Max | Unit |', '|---|---|---|---|---|');
    rows.forEach((r) => out.push(`| ${[r.label, ...columns(r, kind), r.unit].map(cell).join(' | ')} |`));
  }
  out.push('', '---', '_Generated by datasheet-summarizer. Values were extracted automatically; verify them against the datasheet._');
  return out.join('\n');
}
