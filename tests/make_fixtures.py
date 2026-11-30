"""Generates fictional datasheet PDFs that mimic common vendor layouts.

The parts (XCN1051, ZX2515, QMS280) are invented, so the fixtures can live in
the repo without redistributing anyone's datasheet.
Run:  python3 tests/make_fixtures.py
"""
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = Path(__file__).parent / "fixtures"
W, H = A4


class Doc:
    def __init__(self, name, header):
        OUT.mkdir(exist_ok=True)
        self.c = canvas.Canvas(str(OUT / name), pagesize=A4)
        self.header = header
        self.page = 1
        self.y = H - 60
        self._head()

    def _head(self):
        self.c.setFont("Helvetica", 8)
        self.c.drawString(40, H - 30, self.header)
        self.c.drawRightString(W - 40, H - 30, f"Page {self.page}")

    def new_page(self):
        self.c.showPage()
        self.page += 1
        self.y = H - 60
        self._head()

    def text(self, s, size=9, x=40, font="Helvetica", gap=None):
        if self.y < 60:
            self.new_page()
        self.c.setFont(font, size)
        self.c.drawString(x, self.y, s)
        self.y -= gap or size * 1.45

    def heading(self, s, size=12):
        self.y -= 6
        self.text(s, size, font="Helvetica-Bold")

    def row(self, cols, xs, size=8, font="Helvetica"):
        if self.y < 60:
            self.new_page()
        self.c.setFont(font, size)
        for col, x in zip(cols, xs):
            if col:
                self.c.drawString(x, self.y, col)
        self.y -= size * 1.6

    def save(self):
        self.c.save()


def ti_style():
    d = Doc("xcn1051.pdf", "XCN1051  SLLS9999B - MARCH 2024 - REVISED JUNE 2025")
    d.text("XCN1051 High-Speed CAN Transceiver With Standby Mode", 16, font="Helvetica-Bold")
    d.heading("1 Features")
    for f in [
        "• Meets the ISO 11898-2:2016 physical layer standard",
        "• Supports CAN FD data rates up to 5 Mbps",
        "• 4.5 V to 5.5 V supply voltage range",
        "• I/O voltage range supports 3.3 V and 5 V MCUs",
        "• Protection features:",
        "  – ±58 V bus fault protection",
        "  – Undervoltage protection on VCC",
        "• Operating temperature range: -40°C to 125°C",
        "• Available in SOIC-8 and VSON-8 packages",
    ]:
        d.text(f)
    d.heading("2 Applications")
    d.text("• Automotive body electronics and gateways")
    d.heading("3 Description")
    d.text("The XCN1051 is a high-speed Controller Area Network (CAN) transceiver that")
    d.text("meets the physical layer requirements of ISO 11898-2. The device is designed")
    d.text("for use in CAN FD networks up to 5 Mbps. A standby mode reduces current to 5 µA.")
    d.heading("Table of Contents")
    d.text("1 Features ............................................. 1")
    d.text("5 Pin Configuration and Functions ................ 3")
    d.text("6.1 Absolute Maximum Ratings ....................... 4")
    d.text("6.3 Recommended Operating Conditions ............. 4")
    d.new_page()

    d.heading("5 Pin Configuration and Functions")
    d.text("Table 5-1. Pin Functions", 9, font="Helvetica-Bold")
    xs = [40, 110, 150, 190]
    d.row(["NAME", "NO.", "I/O", "DESCRIPTION"], xs, font="Helvetica-Bold")
    for r in [
        ["TXD", "1", "I", "CAN transmit data input (low for dominant)"],
        ["GND", "2", "G", "Ground connection"],
        ["VCC", "3", "P", "5-V supply voltage"],
        ["RXD", "4", "O", "CAN receive data output (low for dominant)"],
        ["VIO", "5", "P", "I/O supply voltage"],
        ["CANL", "6", "I/O", "Low-level CAN bus input/output line"],
        ["CANH", "7", "I/O", "High-level CAN bus input/output line"],
        ["STB", "8", "I", "Standby mode control input"],
    ]:
        d.row(r, xs)
    d.text("(1) I = input, O = output, I/O = input or output, G = ground, P = power", 7)
    d.heading("6 Specifications")
    d.heading("6.1 Absolute Maximum Ratings", 11)
    xs = [40, 220, 300, 350, 400]
    d.row(["", "", "MIN", "MAX", "UNIT"], xs, font="Helvetica-Bold")
    for r in [
        ["Supply voltage", "VCC", "-0.3", "6", "V"],
        ["I/O supply voltage", "VIO", "-0.3", "6", "V"],
        ["CAN bus I/O voltage", "VBUS", "-58", "58", "V"],
        ["Logic input voltage", "VLOGIC", "-0.3", "VIO + 0.3", "V"],
        ["Receiver output current", "IO(RXD)", "", "8", "mA"],
        ["Junction temperature", "TJ", "-40", "165", "°C"],
        ["Storage temperature", "Tstg", "-65", "150", "°C"],
    ]:
        d.row(r, xs)
    d.heading("6.2 ESD Ratings", 11)
    d.row(["Human-body model (HBM), bus pins", "", "", "±8000", "V"], xs)
    d.heading("6.3 Recommended Operating Conditions", 11)
    xs = [40, 220, 300, 340, 380, 420]
    d.row(["", "", "MIN", "NOM", "MAX", "UNIT"], xs, font="Helvetica-Bold")
    for r in [
        ["Supply voltage", "VCC", "4.5", "5", "5.5", "V"],
        ["I/O supply voltage", "VIO", "1.8", "", "5.5", "V"],
        ["Operating ambient temperature", "TA", "-40", "", "125", "°C"],
    ]:
        d.row(r, xs)
    d.heading("6.4 Thermal Information", 11)
    d.row(["Junction-to-ambient thermal resistance", "RθJA", "", "110", "°C/W"], [40, 220, 300, 350, 400])
    d.save()


def microchip_style():
    d = Doc("zx2515.pdf", "ZX2515   © 2025 Zentrix Semiconductor   DS20009999C")
    d.text("ZX2515", 22, font="Helvetica-Bold")
    d.text("Stand-Alone CAN Controller with SPI Interface", 14, font="Helvetica-Bold")
    d.heading("Features:", 11)
    for f in [
        "• Implements CAN V2.0B at 1 Mb/s",
        "• High-Speed SPI Interface (10 MHz):",
        "   - SPI modes 0,0 and 1,1",
        "• Low-power CMOS technology:",
        "   - Operates from 2.7V-5.5V",
        "   - 5 mA active current (typical)",
        "• Temperature ranges supported:",
        "   - Industrial (I): -40°C to +85°C",
        "   - Extended (E): -40°C to +125°C",
    ]:
        d.text(f)
    d.heading("Description", 11)
    d.text("Zentrix Semiconductor's ZX2515 is a stand-alone Controller Area Network (CAN)")
    d.text("controller that implements the CAN specification, Version 2.0B. It is capable of")
    d.text("transmitting and receiving both standard and extended data and remote frames.")
    d.text("The ZX2515 interfaces with microcontrollers via an industry standard Serial")
    d.text("Peripheral Interface (SPI).")
    d.heading("Package Types", 11)
    d.text("18-Lead PDIP/SOIC        20-Lead TSSOP        20-Lead QFN (4x4)")
    d.new_page()

    d.heading("TABLE 1-1: PINOUT DESCRIPTIONS", 11)
    xs = [40, 100, 160, 200, 250]
    d.row(["Name", "PDIP/SOIC Pin #", "TSSOP Pin #", "I/O/P Type", "Description"], xs, font="Helvetica-Bold")
    for r in [
        ["TXCAN", "1", "1", "O", "Transmit output pin to CAN bus"],
        ["RXCAN", "2", "2", "I", "Receive input pin from CAN bus"],
        ["CLKOUT", "3", "3", "O", "Clock output pin with programmable prescaler"],
        ["OSC2", "7", "7", "O", "Oscillator output"],
        ["OSC1", "8", "8", "I", "Oscillator input"],
        ["VSS", "9", "10", "P", "Ground reference for logic and I/O pins"],
        ["INT", "12", "13", "O", "Interrupt output pin"],
        ["SCK", "13", "14", "I", "Clock input pin for SPI interface"],
        ["SI", "14", "16", "I", "Data input pin for SPI interface"],
        ["SO", "15", "17", "O", "Data output pin for SPI interface"],
        ["CS", "16", "18", "I", "Chip select input pin for SPI interface"],
        ["RESET", "17", "19", "I", "Active-low device Reset input"],
        ["VDD", "18", "20", "P", "Positive supply for logic and I/O pins"],
    ]:
        d.row(r, xs)
    d.new_page()
    d.heading("13.0 ELECTRICAL CHARACTERISTICS", 12)
    d.heading("Absolute Maximum Ratings †", 11)
    for s in [
        "VDD...........................................................................-0.3V to 7.0V",
        "DC Input or Output Voltage w.r.t. VSS ......................-0.3V to VDD + 0.3V",
        "Storage temperature ..............................................-65°C to +150°C",
        "Ambient temp. with power applied ..........................-40°C to +125°C",
        "ESD protection on all pins .....................................≥ 4 kV",
    ]:
        d.text(s, 9)
    d.text("† NOTICE: Stresses above those listed may cause permanent damage.", 7)
    d.heading("DC CHARACTERISTICS", 11)
    xs = [40, 90, 270, 310, 350, 390]
    d.row(["Sym.", "Characteristic", "Min.", "Max.", "Units", "Conditions"], xs, font="Helvetica-Bold")
    d.row(["VDD", "Supply Voltage", "2.7", "5.5", "V", ""], xs)
    d.row(["IDD", "Supply Current", "", "10", "mA", "VDD = 5.5V, FOSC = 25 MHz"], xs)
    d.save()


def sensor_style():
    d = Doc("qms280.pdf", "QMS280 Digital Humidity, Pressure and Temperature Sensor  |  Kestrel Sensortec")
    d.text("QMS280", 20, font="Helvetica-Bold")
    d.text("Combined humidity, pressure and temperature sensor", 13, font="Helvetica-Bold")
    d.heading("Key features", 11)
    for f in [
        "▪ Package 2.5 mm x 2.5 mm x 0.93 mm LGA-8 metal lid",
        "▪ Digital interface I2C (up to 3.4 MHz) and SPI (3 and 4 wire, up to 10 MHz)",
        "▪ Supply voltage VDD 1.71 V to 3.6 V",
        "▪ Current consumption 3.6 µA @ 1 Hz humidity and temperature",
        "▪ Operating range -40 to +85 °C, 0-100 % rel. humidity, 300-1100 hPa",
    ]:
        d.text(f)
    d.heading("Typical applications", 11)
    d.text("▪ Home automation, weather stations, indoor navigation")
    d.new_page()
    d.heading("1. Specification", 12)
    d.heading("1.1 Absolute maximum ratings", 11)
    xs = [40, 230, 330, 380, 430]
    d.row(["Parameter", "Condition", "Min", "Max", "Unit"], xs, font="Helvetica-Bold")
    d.row(["Voltage at any supply pin", "VDD and VDDIO pin", "-0.3", "4.25", "V"], xs)
    d.row(["Voltage at any interface pin", "", "-0.3", "VDDIO + 0.3", "V"], xs)
    d.row(["Storage temperature", "≤ 65% rel. H.", "-45", "+85", "°C"], xs)
    d.row(["Pressure", "", "0", "20 000", "hPa"], xs)
    d.heading("1.2 Pin configuration", 11)
    xs = [40, 80, 150, 210]
    d.row(["Pin", "Name", "I/O Type", "Description"], xs, font="Helvetica-Bold")
    for r in [
        ["1", "GND", "Supply", "Ground"],
        ["2", "CSB", "In", "Chip select"],
        ["3", "SDI", "In/Out", "Serial data input (SDA in I2C mode)"],
        ["4", "SCK", "In", "Serial clock (SCL in I2C mode)"],
        ["5", "SDO", "In/Out", "Serial data output / I2C address select"],
        ["6", "VDDIO", "Supply", "Digital / interface supply"],
        ["7", "GND", "Supply", "Ground"],
        ["8", "VDD", "Supply", "Analog supply"],
    ]:
        d.row(r, xs)
    d.heading("5. Digital interfaces", 12)
    d.text("The 7-bit device address is 111011x. The 6 MSB bits are fixed. The last bit")
    d.text("is changeable by SDO value. Connecting SDO to GND results in slave address 0x76.")
    d.text("The I2C interface supports standard, fast and high speed modes.")
    d.save()


if __name__ == "__main__":
    ti_style()
    microchip_style()
    sensor_style()
    print("fixtures written to", OUT)
