# Datasheet Summarizer

**Drop a component datasheet PDF and get a one-page summary: pinout, supply voltage, absolute maximum ratings, interfaces and packages. Every value links back to the page it came from.**

**Live demo:** https://ezg1unlu.github.io/datasheet-summarizer/

It runs entirely in the browser. There is no server, no AI model and no API key, and the PDF never leaves your computer.

![Summary of a CAN transceiver datasheet](docs/screenshot.png)

## Why

A typical IC datasheet is 30–200 pages, but when you are wiring a part onto a breadboard or a PCB you need about ten facts: which pin is which, what voltage it runs on, what will destroy it, and how to talk to it. This tool pulls those facts onto one page and tells you where each one came from, so you can check it in seconds.

## What it extracts

| Field | How it is found |
|---|---|
| Part number, title | Largest text on page 1 plus how often each part-number-shaped token repeats (running headers) |
| Supply voltage | *Recommended Operating Conditions* rows labelled supply / VCC / VDD; falls back to phrases like "2.7 V to 5.5 V supply" |
| Operating / storage temperature | Recommended-conditions and absolute-maximum rows; falls back to "-40 °C to 125 °C" style ranges |
| Absolute maximum ratings | Table rows under the heading, parsed **backwards from the unit** so conditions in the middle of a row stay in the label. Handles `VCC + 0.3`, dot leaders and `≥ 4 kV` |
| Recommended operating conditions | Same row parser, min / typ / max columns |
| Pinout | *Pin Configuration / Pin Functions* tables in both layouts: `1 TXD I …` and `TXD 1 I …`, including one column per package (`18 / 20`) |
| Interfaces | Counts of I2C, SPI, UART, CAN, CAN FD, LIN, USB, I2S, SWD and others; front-page mentions rank first |
| Packages | `SOIC-8`, `LQFP64`, `20-Lead TSSOP`, `18-pin PDIP/SOIC` … |
| I2C address, speed figures | "slave address 0x76", "up to 3.4 MHz" |
| Features, overview | The bulleted *Features* list (including sub-bullets and Symbol-font bullets that extract as a stray `n`) and the first sentences of *Description* |

Plus a full-text search over the datasheet, and export to Markdown, JSON or a printable one-pager.

## How it works

```
PDF ──pdf.js──▶ text items with x/y/font size
          │
          ▼  js/textlayer.js
     lines + table cells (grouped by baseline, split on wide gaps)
          │
          ▼  js/extract.js
     sections (headings, TOC hits rejected by scoring) ─▶ rules per field
          │
          ▼  js/render.js
     HTML summary · Markdown · JSON
```

- **Sections.** A heading such as *Absolute Maximum Ratings* can appear several times (table of contents, the real table, a "continued" table). Every occurrence is parsed and the one that yields the most valid rows wins, which discards table-of-contents hits without special cases.
- **Row parsing.** Datasheet rows look like `Logic input voltage  VLOGIC  -0.3  VIO + 0.3  V`. The parser finds the unit at the end, then walks left collecting numbers, separators (`to`, `~`, `-`) and relative limits (`VIO + 0.3`) until it reaches text. Whatever is left is the label.
- **Headings vs. table rows.** `1 GND Supply Ground` looks like a numbered heading. Numbered headings are only accepted when their font is larger than the body text.

## Run it

It is a static site, so any web server works:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` straight from disk will not work, because browsers block ES modules on `file://`.

## Tests

```bash
npm install            # pdf.js for Node
npm run fixtures       # regenerate the sample PDFs (needs: pip install reportlab)
npm test
```

`tests/make_fixtures.py` builds three **fictional** datasheets (a TI-style CAN transceiver, a Microchip-style CAN controller and a sensor with an I2C address) that copy common vendor layouts without redistributing anyone's real document. `tests/run.mjs` runs the full pipeline on them and checks the extracted values. CI runs the tests on every push.

To see what the extractor makes of a real datasheet:

```bash
node tests/run.mjs --dump path/to/datasheet.pdf
```

## Limitations

- Needs a PDF with a text layer; scanned datasheets are detected and reported, not OCR'd.
- Rules are tuned on common layouts (TI, ST, Microchip, Bosch-style). Unusual layouts can produce gaps or wrong rows, which is why every value carries a page link. **Always verify before you design with a value.**
- Large MCU pin tables (100+ pins across many packages) are truncated at 120 rows.

## Roadmap

- [ ] Test against a larger set of real datasheets and record accuracy per field
- [ ] Pinout diagram drawn from the pin table
- [ ] Side-by-side comparison of two parts
- [ ] Electrical characteristics table

## License

MIT

---

### Türkçe özet

Bir entegrenin datasheet PDF'ini sürükleyip bırakırsın, araç pinout, besleme gerilimi, mutlak maksimum değerler, haberleşme arayüzleri ve kılıf bilgisini tek sayfada çıkarır. Her değerin yanında datasheet'teki sayfa numarası bulunur, tıklayınca o sayfa açılır. Yapay zeka veya sunucu kullanılmaz: kural tabanlı ayrıştırma tamamen tarayıcıda çalışır ve PDF bilgisayarından çıkmaz.
