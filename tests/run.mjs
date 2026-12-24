// Node test runner: parses the fixture PDFs with pdf.js and checks the summary.
// Usage: node tests/run.mjs            (assertions)
//        node tests/run.mjs --dump x.pdf (print the summary of any PDF)
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdf } from '../js/textlayer.js';
import { summarize } from '../js/extract.js';

const dir = path.dirname(fileURLToPath(import.meta.url));

async function summarizeFile(file) {
  const data = await readFile(file);
  const { lines, ...rest } = await readPdf(pdfjs, new Uint8Array(data));
  return summarize(lines, { ...rest, fileName: path.basename(file) });
}

if (process.argv[2] === '--dump') {
  const s = await summarizeFile(process.argv[3]);
  console.log(JSON.stringify(s, null, 2));
  process.exit(0);
}

const fx = (n) => path.join(dir, 'fixtures', n);
const lim = (r) => [r.min, r.max];
const has = (list, value) => list.some((x) => x.value === value);
let failed = 0;

async function test(name, file, check) {
  try {
    check(await summarizeFile(fx(file)));
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name}\n  ${e.message.split('\n').join('\n  ')}`);
  }
}

await test('TI-style transceiver', 'xcn1051.pdf', (s) => {
  assert.equal(s.part.value, 'XCN1051');
  assert.match(s.title.value, /High-Speed CAN Transceiver/);
  assert.equal(s.supply.value, '4.5 V to 5.5 V');
  assert.equal(s.temperature.value, '-40 °C to 125 °C');
  assert.equal(s.storageTemperature.value, '-65 °C to 150 °C');
  assert.ok(has(s.protocols, 'CAN'), 'CAN detected');
  assert.ok(has(s.protocols, 'CAN FD'), 'CAN FD detected');
  assert.ok(has(s.packages, 'SOIC-8'));
  assert.equal(s.pins.length, 8);
  assert.ok(!/\(1\)/.test(s.pins[7].description), 'footnote kept out of pins');
  assert.deepEqual(s.pins[0], { number: '1', numbers: { '': '1' }, name: 'TXD', type: 'I', description: 'CAN transmit data input (low for dominant)', page: 2 });
  assert.equal(s.pins.find((p) => p.name === 'CANH').type, 'I/O');
  const bus = s.absoluteMax.find((r) => /bus/i.test(r.label));
  assert.deepEqual(lim(bus), ['-58', '58']);
  const logic = s.absoluteMax.find((r) => /Logic input/.test(r.label));
  assert.deepEqual(lim(logic), ['-0.3', 'VIO + 0.3']);
  assert.equal(s.recommended.length, 3);
  assert.ok(s.features.length >= 6, 'features');
  assert.ok(s.features.some((f) => /bus fault/.test(f.value)), 'sub-bullet merged');
  assert.match(s.description.value, /^The XCN1051 is a high-speed/);
});

await test('Microchip-style controller', 'zx2515.pdf', (s) => {
  assert.equal(s.part.value, 'ZX2515');
  assert.equal(s.title.value, 'Stand-Alone CAN Controller with SPI Interface');
  assert.equal(s.supply.value, '2.7 V to 5.5 V');
  assert.equal(s.temperature.value, '-40 °C to 85 °C');
  assert.ok(has(s.protocols, 'SPI') && has(s.protocols, 'CAN'));
  assert.ok(!has(s.protocols, 'CAN FD'));
  assert.ok(has(s.packages, 'TSSOP-20'));
  assert.equal(s.pins.length, 13);
  assert.equal(s.pins.find((p) => p.name === 'VDD').number, '18 / 20');
  const vdd = s.absoluteMax.find((r) => /VDD/.test(r.symbol + r.label));
  assert.deepEqual(lim(vdd), ['-0.3', '7.0']);
  assert.match(s.description.value, /^Zentrix Semiconductor's ZX2515 is a stand-alone .* Version 2\.0B\./);
  assert.deepEqual(s.packages.map((p) => p.value).sort(), ['PDIP-18', 'QFN-20', 'SOIC-18', 'TSSOP-20']);
  assert.ok(s.features.find((f) => f.value === 'SPI modes 0,0 and 1,1').sub, 'sub-bullet');
  const esd = s.absoluteMax.find((r) => /ESD/.test(r.label));
  assert.deepEqual([esd.label, esd.max, esd.unit], ['ESD protection on all pins', '≥ 4', 'kV']);
});

await test('Sensor with I2C address', 'qms280.pdf', (s) => {
  assert.equal(s.part.value, 'QMS280');
  assert.equal(s.supply.value, '1.71 V to 3.6 V');
  assert.equal(s.temperature.value, '-40 °C to 85 °C');
  assert.ok(has(s.protocols, 'I2C') && has(s.protocols, 'SPI'));
  assert.equal(s.i2cAddress.value, '0x76');
  assert.ok(has(s.packages, 'LGA-8'));
  assert.equal(s.pins.length, 8);
  assert.equal(s.pins[2].name, 'SDI');
  assert.equal(s.pins[2].type, 'In/Out');
  assert.equal(s.features.length, 5, 'symbol-font bullets split into items');
  assert.match(s.features[1].value, /^Digital interface I2C/);
  assert.equal(s.manufacturer, null);
  assert.ok(s.frequencies.some((f) => f.value === '3.4 MHz'));
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
