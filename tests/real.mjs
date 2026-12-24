// Checks the extractor against real manufacturer datasheets.
//
//   npm run test:real
//
// The PDFs are not part of this repository (they belong to their manufacturers).
// They are downloaded from the official sites into tests/real-pdfs/ (git-ignored)
// on the first run. Expected values were checked against the printed tables.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdf } from '../js/textlayer.js';
import { summarize } from '../js/extract.js';

const TI = 'https://www.ti.com/lit/ds/symlink/';
const ST = 'https://www.st.com/resource/en/datasheet/';
const MC = 'https://ww1.microchip.com/downloads/en/DeviceDoc/';
const BO = 'https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/';
const ES = 'https://www.espressif.com/sites/default/files/documentation/';

// pins: distinct pin numbers per package column ('' = only one)
// abs / rec: [text in symbol+label+conditions, min, max, unit]
const PARTS = {
  sn65hvd230: { url: `${TI}sn65hvd230.pdf`, supply: '3 V to 3.6 V', temp: '-40 °C to 85 °C', storage: '-40 °C to 85 °C', pins: { '': 8 },
    abs: [['Supply voltage, VCC', '-0.3', '6', 'V'], ['bus terminal', '-4', '16', 'V'], ['transient', '-25', '25', 'V'], ['Digital Input', '-0.5', 'VCC + 0.5', 'V'], ['Receiver output', '-11', '11', 'mA']],
    rec: [['High-level output current, IOH Driver', '-40', '', 'mA'], ['Low-level output current, IOL Receiver', '', '8', 'mA']] },
  stm32f103c8: { url: `${ST}stm32f103c8.pdf`, supply: '2 V to 3.6 V', temp: '-40 °C to 85 °C', storage: '-65 °C to 150 °C',
    pins: { LFBGA100: 100, 'LQFP48/UFQFPN48': 48, TFBGA64: 64, LQFP64: 64, LQFP100: 100, VFQFPN36: 36 }, package: 'LQFP48/UFQFPN48',
    pin: { 'LQFP48/UFQFPN48': { 1: 'VBAT', 10: 'PA0-WKUP', 32: 'PA11', 33: 'PA12', 34: 'PA13', 37: 'PA14', 44: 'BOOT0', 48: 'VDD_3' } },
    abs: [['External main supply', '-0.3', '4.0', 'V'], ['5 V tolerant pin', 'VSS - 0.3', 'VDD + 4.0', 'V'], ['IVDD', '', '150', 'mA'], ['TJ', '', '150', '°C']],
    rec: [['fHCLK', '0', '72', 'MHz'], ['VBAT', '1.8', '3.6', 'V'], ['VIN I/O input voltage Standard IO', '-0.3', 'VDD + 0.3', 'V']] },
  stm32f411re: { url: `${ST}stm32f411re.pdf`, supply: '1.7 V to 3.6 V', storage: '-65 °C to 150 °C', package: 'LQFP64',
    pins: { UFQFPN48: 48, LQFP64: 64, WLCSP49: 49, LQFP100: 100, UFBGA100: 100 }, abs: [['VIN Input voltage for BOOT0', 'VSS', '9.0', 'V'], ['ΣIVDD', '', '160', 'mA']] },
  stm32g031k8: { url: `${ST}stm32g031k8.pdf`, supply: '1.7 V to 3.6 V', package: 'LQFP32/UFQFPN32', pins: { SO8N: 8, TSSOP20: 20, 'LQFP32/UFQFPN32': 32, 'LQFP48/UFQFPN48': 48 }, abs: [['VREF+', '-0.3', 'Min(VDD + 0.4, 4.0)', 'V']] },
  l7805: { url: `${ST}l78.pdf`, storage: '-65 °C to 150 °C', abs: [['for VO= 5 to 18 V', '', '35', 'V'], ['for VO= 20, 24 V', '', '40', 'V'], ['L78xxAB', '-40', '125', '°C']] },
  l298: { url: `${ST}l298.pdf`, storage: '-40 °C to 150 °C', pins: { 'MW.15': 15, 'Power SO': 20 }, abs: [['VSS Logic supply', '', '7', 'V'], ['VI, Ven', '-0.3', '7', 'V'], ['DC operation', '', '2', 'A']] },
  mcp2515: { url: `${MC}MCP2515-Stand-Alone-CAN-Controller-with-SPI-20001801J.pdf`, supply: '2.7 V to 5.5 V', temp: '-40 °C to 85 °C', storage: '-65 °C to 150 °C',
    pins: { 'PDIP/SOIC': 18, TSSOP: 20, QFN: 21 }, abs: [['VDD', '', '7.0', 'V'], ['All Inputs', '-0.6', 'VDD + 1.0', 'V']] },
  mcp2551: { url: `${MC}20001667G.pdf`, supply: '4.5 V to 5.5 V', pins: { '': 8 }, abs: [['CANH, CANL', '-42', '42', 'V']] },
  mcp3008: { url: `${MC}21295d.pdf`, supply: '2.7 V to 5.5 V', pins: { 'PDIP, SOIC, TSSOP': 14, 'PDIP, SOIC': 16 }, abs: [['All Inputs', '-0.6', 'VDD + 0.6', 'V']] },
  atmega328p: { url: `${MC}Atmel-7810-Automotive-Microcontrollers-ATmega328P_Datasheet.pdf`, supply: '2.7 V to 5.5 V', temp: '-40 °C to 125 °C', pins: { '': 0 }, abs: [['Voltage on RESET', '-0.5', '13.0', 'V']] },
  lm358: { url: `${TI}lm358.pdf`, storage: '-65 °C to 150 °C', pins: { LCCC: 20 }, rec: [['LM2904', '3', '26', 'V']] },
  ne555: { url: `${TI}ne555.pdf`, supply: '4.5 V to 16 V', temp: '0 °C to 70 °C', pins: { 'FK (LCCC)': 20 }, abs: [['VCC', '', '18', 'V']] },
  tcan1051: { url: `${TI}tcan1051-q1.pdf`, supply: '4.5 V to 5.5 V', pins: { '(H), (G), (HG)': 8 }, abs: [['with the "H" Suffix', '-70', '70', 'V'], ['IO(RXD)', '-8', '8', 'mA']] },
  lm1117: { url: `${TI}lm1117.pdf`, supply: 'up to 15 V', pins: { 'SOT-223': 4, WSON: 8 }, abs: [['Maximum input voltage', '', '20', 'V']] },
  drv8825: { url: `${TI}drv8825.pdf`, supply: '8.2 V to 45 V', pins: { '': 28 }, abs: [['Power supply voltage', '-0.3', '47', 'V']], rec: [['VREF input', '1', '3.5', 'V']] },
  ads1115: { url: `${TI}ads1115.pdf`, supply: '2 V to 5.5 V', temp: '-40 °C to 125 °C', pins: { ADS1115: 10 }, abs: [['Analog input voltage', 'GND - 0.3', 'VDD + 0.3', 'V']] },
  ina219: { url: `${TI}ina219.pdf`, supply: '3 V to 5.5 V', pins: { 'SOT-23': 8, SOIC: 8 }, abs: [['SCL', 'GND - 0.3', 'VS + 0.3', 'V']] },
  tps5430: { url: `${TI}tps5430.pdf`, supply: '5.5 V to 36 V', pins: { '': 8 }, abs: [['VIN to GND, TPS5430', '-0.3', '40', 'V'], ['VIN to GND, TPS5431', '-0.3', '25', 'V']] },
  sn74hc595: { url: `${TI}sn74hc595.pdf`, supply: '2 V to 6 V', temp: '-40 °C to 85 °C', abs: [['IIK', '', '±20', 'mA']], rec: [['VIH High-level input voltage VCC = 4.5 V', '3.15', '', 'V'], ['VIL Low-level input voltage VCC = 6 V', '', '1.8', 'V']] },
  tca9548a: { url: `${TI}tca9548a.pdf`, supply: '1.65 V to 5.5 V', pins: { 'VQFN (RGE)': 24 }, rec: [['VIH High-level input voltage SCL, SDA', '0.7 × VCC', '6', 'V']] },
  msp430g2553: { url: `${TI}msp430g2553.pdf`, supply: '1.8 V to 3.6 V', storage: '-55 °C to 150 °C', pins: { 'PW20, N20': 20, PW28: 28 }, abs: [['VCC to VSS', '-0.3', '4.1', 'V']] },
  cc1101: { url: `${TI}cc1101.pdf`, supply: '1.8 V to 3.6 V', temp: '-40 °C to 85 °C', pins: { '': 20 }, abs: [['digital pin', '-0.3', 'VDD + 0.3, max 3.9', 'V']] },
  bme280: { url: `${BO}bst-bme280-ds002.pdf`, supply: '1.71 V to 3.6 V', temp: '-40 °C to 85 °C', pins: { '': 8 }, i2c: /0x76|0x77/, abs: [['supply pin', '-0.3', '4.25', 'V'], ['CDM', '', '±500', 'V']] },
  bmp388: { url: `${BO}bst-bmp388-ds001.pdf`, supply: '1.65 V to 3.6 V', pins: { '': 10 }, abs: [['Overpressure', '', '2000000', 'Pa']] },
  ads1256: { url: `${TI}ads1256.pdf`, storage: '-60 °C to 150 °C', abs: [['AVDD to AGND', '-0.3', '6', 'V'], ['DVDD to DGND', '-0.3', '3.6', 'V']], absCount: 12 },
  stm32l476rg: { url: `${ST}stm32l476rg.pdf`, supply: '1.71 V to 3.6 V', package: 'LQFP64', pins: { LQFP64: 64, WLCSP81: 81, LQFP100: 100, LQFP144: 144 } },
  stm32f407vg: { url: `${ST}stm32f407vg.pdf`, supply: '1.8 V to 3.6 V', package: 'LQFP100', pins: { LQFP64: 64, LQFP100: 100, LQFP144: 144, LQFP176: 176 } },
  esp32: { url: `${ES}esp32_datasheet_en.pdf`, temp: '-40 °C to 125 °C', storage: '-40 °C to 150 °C', pins: { '': 49 }, abs: [['Allowed input voltage', '-0.3', '3.6', 'V']] },
  'esp32-c3': { url: `${ES}esp32-c3_datasheet_en.pdf`, supply: '3.0 V to 3.6 V', storage: '-40 °C to 150 °C', pins: { '': 33 } },
};

const dir = new URL('./real-pdfs/', import.meta.url);
await mkdir(dir, { recursive: true });
const only = process.argv.slice(2);
let checks = 0;
let bad = 0;
let skipped = 0;
for (const [name, want] of Object.entries(PARTS)) {
  if (only.length && !only.includes(name)) continue;
  const file = new URL(`${name}.pdf`, dir);
  if (!existsSync(file)) {
    try {
      const res = await fetch(want.url, { headers: { 'user-agent': 'Mozilla/5.0' } });
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error(`HTTP ${res.status}`);
      await writeFile(file, buf);
    } catch (e) { skipped++; console.log(`- ${name}: could not download (${e.message})`); continue; }
  }
  const { lines, ...meta } = await readPdf(pdfjs, new Uint8Array(await readFile(file)));
  const s = summarize(lines, { ...meta, fileName: `${name}.pdf` });
  const errs = [];
  const eq = (what, got, exp) => { checks++; if (got !== exp) { errs.push(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(exp)}`); } };
  if (want.supply) eq('supply', s.supply?.value, want.supply);
  if (want.temp) eq('temperature', s.temperature?.value, want.temp);
  if (want.storage) eq('storage', s.storageTemperature?.value, want.storage);
  if (want.package) eq('package', s.pinPackage, want.package);
  if (want.absCount) eq('number of absolute maximum rows', s.absoluteMax.length, want.absCount);
  if (want.i2c) eq('i2c', want.i2c.test(s.i2cAddress?.value || ''), true);
  for (const [pkg, n] of Object.entries(want.pins || {})) {
    eq(`pins ${pkg}`, new Set(s.pins.flatMap((p) => ((pkg ? p.numbers[pkg] : p.number) || '').split(/[,\s/]+/)).filter(Boolean)).size, n);
  }
  for (const [pkg, map] of Object.entries(want.pin || {})) for (const [n, nm] of Object.entries(map)) eq(`pin ${n}`, s.pins.find((p) => p.numbers[pkg] === n)?.name, nm);
  for (const [list, rows] of [['absoluteMax', want.abs], ['recommended', want.rec]]) {
    for (const [text, min, max, unit] of rows || []) {
      const r = s[list].filter((x) => [x.symbol, x.label, x.conditions].filter(Boolean).join(' ').includes(text));
      const hit = r.find((x) => x.min === min && x.max === max && x.unit === unit);
      eq(`${list} "${text}"`, hit ? 'ok' : r.map((x) => `${x.min}..${x.max} ${x.unit}`).join('; ') || 'row missing', 'ok');
    }
  }
  bad += errs.length;
  console.log(`${errs.length ? '✗' : '✓'} ${name}${errs.map((e) => `\n    ${e}`).join('')}`);
}
console.log(`\n${checks - bad}/${checks} checks passed${skipped ? `, ${skipped} not downloaded` : ''}`);
process.exit(bad ? 1 : 0);
