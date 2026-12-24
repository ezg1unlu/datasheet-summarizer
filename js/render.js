// Turns a summary object into HTML (for the page) and Markdown (for export).

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pageLink = (p) => (p ? `<a class="pg" href="#" data-page="${p}" title="Open page ${p} of the PDF">p.${p}</a>` : '');

function fact(label, item, extra = '') {
  const value = item?.value;
  return `<div class="fact${value ? '' : ' missing'}">
    <div class="fact-label">${esc(label)}</div>
    <div class="fact-value">${value ? esc(value) : 'not found'} ${value ? pageLink(item.page) : ''}</div>
    ${extra}
  </div>`;
}

function specTable(title, rows, hint) {
  if (!rows.length) return '';
  // drop the Typ column when no row has a typical value (common in abs-max tables)
  const hasTyp = rows.some((r) => r.typ !== '');
  const typ = (x) => (hasTyp ? x : '');
  return `<section class="block">
    <h3>${esc(title)}</h3>
    ${hint ? `<p class="hint">${esc(hint)}</p>` : ''}
    <div class="table-wrap"><table class="limits">
      <thead><tr><th>Parameter</th><th class="n">Min</th>${typ('<th class="n">Typ</th>')}<th class="n">Max</th><th>Unit</th><th></th></tr></thead>
      <tbody>${rows.map((r) => {
        const name = `${r.symbol ? `<b class="sym">${esc(r.symbol)}</b> ` : ''}${esc(r.label)}${r.conditions ? `<div class="cond">${esc(r.conditions)}</div>` : ''}`;
        return `<tr><td>${name}</td><td class="n">${esc(r.min)}</td>${typ(`<td class="n">${esc(r.typ)}</td>`)}<td class="n">${esc(r.max)}</td><td>${esc(r.unit)}</td><td>${pageLink(r.page)}</td></tr>`;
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
    ? list.map((x) => `<span class="chip" title="${esc(x.count)} mention${x.count === 1 ? '' : 's'}">${esc(x.value)}</span>`).join('')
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
    ${fact('Operating temperature', s.temperature, s.temperature?.source ? `<div class="src">${esc(s.temperature.source)}</div>` : '')}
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

  const pins = `<section class="block" id="pinout">${renderPins(s, s.pinPackage || '')}</section>`;

  return head + facts + desc +
    `<div class="cols"><div>${feats}${freqs}</div><div>${pins}</div></div>` +
    specTable('Absolute maximum ratings', s.absoluteMax, 'Stress limits. Exceeding these can damage the part; do not design to them.') +
    specTable('Recommended operating conditions', s.recommended, 'Design to these.') +
    `<p class="disclaimer">Extracted automatically with text rules, not read by a human. Check every value against the datasheet before you rely on it (click the p.N links).</p>`;
}

/** Pins of one package, in pin order; with no package chosen, every pin as listed. */
export function pinsOf(s, pkg) {
  if (!pkg) return s.pins;
  const key = (t) => { const m = t.match(/^([A-Z]*)(\d+)/); return m ? [m[1], Number(m[2])] : ['~', 0]; };
  return s.pins.filter((p) => p.numbers?.[pkg]).map((p) => ({ ...p, number: p.numbers[pkg] }))
    .sort((a, b) => { const [x, n] = key(a.number); const [y, m] = key(b.number); return x < y ? -1 : x > y ? 1 : n - m; });
}

export function renderPins(s, pkg) {
  if (!s.pins.length) return '<h3>Pinout</h3><p class="muted">No pin table found. This datasheet may only show the pinout as a drawing; search below (try "pin").</p>';
  const list = pinsOf(s, pkg);
  const all = !pkg && s.pinPackages?.length;
  const count = pkg || !all ? new Set(list.flatMap((p) => p.number.split(/[,\s/]+/)).filter(Boolean)).size : 0;
  const pick = s.pinPackages?.length ? `<label class="pick">Package <select id="pkg"><option value="">All packages</option>${s.pinPackages.map((l) => `<option value="${esc(l)}"${l === pkg ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>` : '';
  const gaps = all ? [] : s.pinGaps?.[pkg] || [];
  const warn = gaps.length ? `<p class="warn">Pin ${gaps.slice(0, 12).map(esc).join(', ')}${gaps.length > 12 ? ' and others' : ''} not found in the pin table. Check the datasheet for ${gaps.length > 1 ? 'these' : 'it'}.</p>` : '';
  const nums = all ? s.pinPackages : ['Pin'];
  return `<h3>Pinout ${count ? `<span class="muted">(${count} pins)</span>` : ''} ${pageLink(s.pins[0].page)}</h3>${pick}${warn}
    <div class="table-wrap"><table class="pins">
      <thead><tr>${nums.map((n) => `<th class="n">${esc(n)}</th>`).join('')}<th>Name</th><th>Type</th><th>Description</th></tr></thead>
      <tbody>${list.map((p) => `<tr>${(all ? nums.map((n) => p.numbers[n] || '–') : [p.number]).map((n) => `<td class="n">${esc(n)}</td>`).join('')}<td class="pin-name ${pinClass(p)}">${esc(p.name)}</td><td class="type">${esc(p.type)}</td><td class="desc">${esc(p.description)}</td></tr>`).join('')}</tbody>
    </table></div>`;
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
    const pkg = s.pinPackage || '';
    out.push('', `## Pinout${pkg ? ` (${pkg})` : ''}`, '');
    const many = !pkg && s.pinPackages?.length ? s.pinPackages : null;
    out.push(`| ${(many || ['Pin']).map(cell).join(' | ')} | Name | Type | Description |`, `|${'---|'.repeat((many || [1]).length + 3)}`);
    pinsOf(s, pkg).forEach((p) => out.push(`| ${(many ? many.map((m) => p.numbers[m] || '-') : [p.number]).map(cell).join(' | ')} | ${cell(p.name)} | ${cell(p.type)} | ${cell(p.description)} |`));
  }
  for (const [title, rows] of [['Absolute maximum ratings', s.absoluteMax], ['Recommended operating conditions', s.recommended]]) {
    if (!rows.length) continue;
    out.push('', `## ${title}`, '', '| Parameter | Min | Typ | Max | Unit |', '|---|---|---|---|---|');
    rows.forEach((r) => out.push(`| ${[[r.symbol, r.label, r.conditions && `(${r.conditions})`].filter(Boolean).join(' '), r.min, r.typ, r.max, r.unit].map(cell).join(' | ')} |`));
  }
  out.push('', '---', '_Generated by datasheet-summarizer. Values were extracted automatically; verify them against the datasheet._');
  return out.join('\n');
}
