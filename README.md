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
| Absolute maximum ratings | Real table cells, rebuilt from the lines drawn on the page: symbol, parameter, conditions, min / typ / max, unit. Handles merged cells, `VCC + 0.3`, and dot-leader lists without a table |
| Recommended operating conditions | Same table reader. When two parts share a table side by side, the block of the opened part is used |
| Pinout | Pin tables of any column order, across pages, with one number column per package and a **package picker**. Missing pin numbers are reported instead of hidden |
| Interfaces | Counts of I2C, SPI, UART, CAN, CAN FD, LIN, USB, I2S, SWD and others; front-page mentions rank first |
| Packages | `SOIC-8`, `LQFP64`, `20-Lead TSSOP`, `18-pin PDIP/SOIC` … |
| I2C address, speed figures | "slave address 0x76", "up to 3.4 MHz" |
| Features, overview | The bulleted *Features* list (including sub-bullets and Symbol-font bullets that extract as a stray `n`) and the first sentences of *Description* |

Plus a full-text search over the datasheet, and export to Markdown, JSON or a printable one-pager.

## How it works

```
PDF ──pdf.js──▶ text items (x, y, size)  +  drawn lines and rectangles
          │                                   │
          ▼  js/textlayer.js                  ▼  js/tables.js
     text lines, page columns            table cells (merged cells, rotated headers)
          │                                   │
          └──────────────┬────────────────────┘
                         ▼  js/sections.js: which chapter is this table in?
              js/specs.js (ratings) · js/pins.js (pinout) · js/extract.js (the rest)
                         ▼  js/render.js
              HTML summary · Markdown · JSON
```

- **Tables are read as tables.** Vertical rules give the column borders, horizontal rules give the rows *per column*. A merged cell is simply a cell no rule crosses, so a unit written once for four rows reaches all four. Where a border is missing, text alignment decides.
- **Lost minus signs.** Some PDFs carry a dash glyph that pdf.js drops, turning -40 into 40. The drawing commands still show the gap, and the sign is put back.
- **Sections.** Each table is assigned to the heading and caption above it, so electrical characteristics are not mistaken for absolute maximum ratings.
- **Wrong is worse than missing.** Results that do not look like names, numbers or complete tables are dropped and shown as "not found".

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

`npm run test:real` checks 29 real datasheets (TI, ST, Microchip, Bosch, Espressif) against values from their printed tables. The PDFs belong to their manufacturers and are not in this repository; the script downloads them from the official sites on first use.

To see what the extractor makes of a real datasheet:

```bash
node tests/run.mjs --dump path/to/datasheet.pdf
```

## Limitations

- Needs a PDF with a text layer; scanned datasheets are detected and reported, not OCR'd.
- Tested on layouts from TI, ST, Microchip, Bosch and Espressif. Other layouts can produce gaps or wrong rows, which is why every value carries a page link. **Always verify before you design with a value.**
- Pinouts that exist only as a drawing (no table) are not read.

## Roadmap

- [x] Test against real datasheets
- [ ] Pinout diagram drawn from the pin table
- [ ] Side-by-side comparison of two parts
- [ ] Electrical characteristics table

## License

MIT

---

### Türkçe özet

Bir entegrenin datasheet PDF'ini sürükleyip bırakırsın, araç pinout, besleme gerilimi, mutlak maksimum değerler, haberleşme arayüzleri ve kılıf bilgisini tek sayfada çıkarır. Her değerin yanında datasheet'teki sayfa numarası bulunur, tıklayınca o sayfa açılır. Yapay zeka veya sunucu kullanılmaz: kural tabanlı ayrıştırma tamamen tarayıcıda çalışır ve PDF bilgisayarından çıkmaz.
