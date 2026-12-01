"""Generate an original, redistributable 24-page demonstration annual report PDF.

Output: examples/sample-annual-report.pdf
All company names and financial figures are fictional and created specifically
to demonstrate verifiable PDF evidence retrieval, multi-year column alignment,
and unit/segment disambiguation in PDF Decompiler MCP.
"""

from pathlib import Path
import fitz

OUT_PATH = Path(__file__).resolve().parents[1] / "evaluation" / "samples" / "sample-annual-report.pdf"
PAGE_W, PAGE_H = 612, 792
ZEBRA = (0.93, 0.95, 0.98)
DARK = (0.12, 0.16, 0.22)
MUTED = (0.38, 0.42, 0.48)
RULE = (0.25, 0.30, 0.38)


def add_header_footer(page, page_num: int):
    page.insert_text((48, 34), "NORTHWIND INSTRUMENTS, INC. — FY2024 ANNUAL REPORT (ORIGINAL DEMO SAMPLE)", fontsize=7.5, fontname="helv", color=MUTED)
    page.draw_line((48, 40), (PAGE_W - 48, 40), color=(0.82, 0.85, 0.89), width=0.5)
    page.insert_text((PAGE_W / 2 - 8, PAGE_H - 28), str(page_num), fontsize=8.5, fontname="helv", color=MUTED)


def add_filler_page(doc, page_num: int, section_title: str, paragraphs: list[str]):
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    add_header_footer(page, page_num)
    page.insert_text((48, 72), section_title, fontsize=14, fontname="hebo", color=DARK)
    y = 102
    for para in paragraphs:
        rect = fitz.Rect(48, y, PAGE_W - 48, y + 115)
        page.insert_textbox(rect, para, fontsize=9.5, fontname="helv", color=DARK, lineheight=1.35)
        y += 96


def add_segment_page_6(doc):
    """Page 6: Segment summary in USD THOUSANDS — realistic second-best misleading match."""
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    add_header_footer(page, 6)
    page.insert_text((48, 72), "Item 2. Segment Performance Highlights (Unaudited)", fontsize=13.5, fontname="hebo", color=DARK)
    page.insert_textbox(
        fitz.Rect(48, 90, PAGE_W - 48, 150),
        "Note on units: Regional segment tables in this section are presented in USD thousands "
        "(unlike the audited consolidated financial statements beginning on page 14, which are "
        "presented in USD millions). Segment net income excludes corporate interest, tax provisions, "
        "and unallocated shared R&D overhead.",
        fontsize=9.2, fontname="helv", color=DARK, lineheight=1.35,
    )
    page.insert_text((48, 166), "INDUSTRIAL SENSORS SEGMENT — INCOME SUMMARY", fontsize=10.5, fontname="hebo", color=DARK)
    page.insert_text((48, 180), "(in USD thousands)", fontsize=9.0, fontname="heit", color=MUTED)

    y = 200
    page.draw_line((48, y), (564, y), color=RULE, width=0.8)
    page.insert_text((52, y + 13), "Segment Metric", fontsize=8.8, fontname="hebo", color=DARK)
    page.insert_text((360, y + 13), "FY2022", fontsize=8.8, fontname="hebo", color=DARK)
    page.insert_text((435, y + 13), "FY2023", fontsize=8.8, fontname="hebo", color=DARK)
    page.insert_text((510, y + 13), "FY2024", fontsize=8.8, fontname="hebo", color=DARK)
    page.draw_line((48, y + 19), (564, y + 19), color=RULE, width=0.6)

    seg_rows = [
        ("Segment revenue", "$ 198,400", "$ 224,900", "$ 261,500"),
        ("Segment gross profit", "89,280", "103,450", "122,905"),
        ("Segment operating income", "35,100", "41,800", "48,200"),
        ("Segment net income (pre-allocation)", "$ 31,400", "$ 37,600", "$ 44,900"),
    ]
    ry = y + 34
    for label, v22, v23, v24 in seg_rows:
        page.insert_text((52, ry), label, fontsize=8.8, fontname="helv", color=DARK)
        page.insert_text((352, ry), v22, fontsize=8.8, fontname="helv", color=DARK)
        page.insert_text((427, ry), v23, fontsize=8.8, fontname="helv", color=DARK)
        page.insert_text((502, ry), v24, fontsize=8.8, fontname="helv", color=DARK)
        ry += 18
    page.draw_line((48, ry - 4), (564, ry - 4), color=RULE, width=0.8)


def add_income_statement_page_14(doc):
    """Page 14: Audited Consolidated Statements of Operations with zebra-shaded per-column bands."""
    page = doc.new_page(width=PAGE_W, height=PAGE_H)
    add_header_footer(page, 14)

    page.insert_text((185, 68), "NORTHWIND INSTRUMENTS, INC.", fontsize=10.5, fontname="hebo", color=DARK)
    page.insert_text((140, 84), "CONSOLIDATED STATEMENTS OF OPERATIONS", fontsize=11.0, fontname="hebo", color=DARK)
    page.insert_text((196, 98), "(in USD millions, except per share data)", fontsize=8.8, fontname="heit", color=MUTED)

    # Super-header + rule across the three year columns (mimicking SEC/Workiva filings)
    page.insert_text((405, 120), "Year Ended December 31,", fontsize=8.5, fontname="hebo", color=DARK)
    page.draw_line((356, 126), (564, 126), color=RULE, width=0.7)
    page.insert_text((376, 138), "2022", fontsize=8.5, fontname="hebo", color=DARK)
    page.insert_text((450, 138), "2023", fontsize=8.5, fontname="hebo", color=DARK)
    page.insert_text((524, 138), "2024", fontsize=8.5, fontname="hebo", color=DARK)

    rows = [
        ("Net product sales", "$", "412.6", "$", "488.3", "$", "561.8", False),
        ("Net service and calibration sales", "", "89.4", "", "104.7", "", "122.6", False),
        ("Total net sales", "", "502.0", "", "593.0", "", "684.4", True),
        ("Cost of sales", "", "241.5", "", "279.8", "", "318.2", False),
        ("Research and development", "", "78.2", "", "91.4", "", "104.8", False),
        ("Selling, general and administrative", "", "72.8", "", "85.6", "", "100.4", False),
        ("Total operating expenses", "", "392.5", "", "456.8", "", "523.4", True),
        ("Operating income", "", "109.5", "", "136.2", "", "161.0", True),
        ("Interest income", "", "4.2", "", "6.8", "", "9.1", False),
        ("Interest expense", "", "(7.6)", "", "(6.4)", "", "(5.9)", False),
        ("Other income (expense), net", "", "1.1", "", "(0.8)", "", "1.4", False),
        ("Income before income taxes", "", "107.2", "", "135.8", "", "165.6", True),
        ("Provision for income taxes", "", "(22.7)", "", "(26.6)", "", "(37.2)", False),
        ("Net income", "$", "84.5", "$", "109.2", "$", "128.4", True),
        ("Basic earnings per share", "$", "2.78", "$", "3.56", "$", "4.21", False),
        ("Diluted earnings per share", "$", "2.71", "$", "3.48", "$", "4.12", False),
        ("Weighted-average shares — Basic (millions)", "", "30.4", "", "30.7", "", "30.5", False),
        ("Weighted-average shares — Diluted (millions)", "", "31.2", "", "31.4", "", "31.2", False),
    ]

    row_h = 16.0
    y0 = 146.0
    # Draw per-column zebra-shaded filled rects with 8pt spacer gaps (same geometry as SEC filings!)
    for idx, (label, s22, v22, s23, v23, s24, v24, is_bold) in enumerate(rows):
        ry = y0 + idx * row_h
        if idx % 2 == 0:
            page.draw_rect(fitz.Rect(48, ry, 356, ry + row_h), fill=ZEBRA, color=None, width=0)
            page.draw_rect(fitz.Rect(356, ry, 420, ry + row_h), fill=ZEBRA, color=None, width=0)
            page.draw_rect(fitz.Rect(428, ry, 492, ry + row_h), fill=ZEBRA, color=None, width=0)
            page.draw_rect(fitz.Rect(500, ry, 564, ry + row_h), fill=ZEBRA, color=None, width=0)
        font = "hebo" if is_bold else "helv"
        ty = ry + 11.5
        page.insert_text((52, ty), label, fontsize=8.5, fontname=font, color=DARK)
        if s22:
            page.insert_text((360, ty), s22, fontsize=8.5, fontname=font, color=DARK)
        page.insert_text((382, ty), v22, fontsize=8.5, fontname=font, color=DARK)
        if s23:
            page.insert_text((432, ty), s23, fontsize=8.5, fontname=font, color=DARK)
        page.insert_text((454, ty), v23, fontsize=8.5, fontname=font, color=DARK)
        if s24:
            page.insert_text((504, ty), s24, fontsize=8.5, fontname=font, color=DARK)
        page.insert_text((526, ty), v24, fontsize=8.5, fontname=font, color=DARK)

        if label in ("Total net sales", "Total operating expenses", "Operating income", "Income before income taxes"):
            page.draw_line((356, ry + 1), (420, ry + 1), color=RULE, width=0.5)
            page.draw_line((428, ry + 1), (492, ry + 1), color=RULE, width=0.5)
            page.draw_line((500, ry + 1), (564, ry + 1), color=RULE, width=0.5)
        if label == "Net income":
            for x0, x1 in [(356, 420), (428, 492), (500, 564)]:
                page.draw_line((x0, ry + 1), (x1, ry + 1), color=RULE, width=0.6)
                page.draw_line((x0, ry + row_h - 1.5), (x1, ry + row_h - 1.5), color=RULE, width=0.6)
                page.draw_line((x0, ry + row_h + 0.5), (x1, ry + row_h + 0.5), color=RULE, width=0.6)

    page.insert_text((48, y0 + len(rows) * row_h + 20), "See accompanying notes to consolidated financial statements.", fontsize=8.2, fontname="heit", color=MUTED)


def main():
    doc = fitz.open()
    # Cover page 1
    p1 = doc.new_page(width=PAGE_W, height=PAGE_H)
    p1.insert_text((48, 180), "NORTHWIND INSTRUMENTS, INC.", fontsize=22, fontname="hebo", color=DARK)
    p1.insert_text((48, 212), "FY2024 Annual Financial Report", fontsize=16, fontname="helv", color=MUTED)
    p1.draw_line((48, 232), (564, 232), color=RULE, width=1.2)
    p1.insert_textbox(
        fitz.Rect(48, 255, 564, 380),
        "Original demonstration document created for PDF Decompiler MCP. All entities, operations, "
        "and financial figures in this 24-page report are fictional and redistributable under the "
        "repository license.\n\n"
        "Table of Contents:\n"
        "  Item 1. Business Overview & Risk Factors .................... Pages 2–5\n"
        "  Item 2. Segment Performance Highlights (USD thousands) ...... Page 6\n"
        "  Item 3. Operational & Supply-Chain Commentary ............... Pages 7–13\n"
        "  Item 4. Consolidated Statements of Operations (USD millions)  Page 14\n"
        "  Item 5. Balance Sheet, Cash Flows & Footnotes ............... Pages 15–24",
        fontsize=9.5, fontname="helv", color=DARK, lineheight=1.45,
    )

    topics = {
        2: "Item 1. Business Overview",
        3: "Item 1A. Risk Factors — Supply Chain & Calibration Standards",
        4: "Item 1A. Risk Factors — International Operations & Currency",
        5: "Item 1B. Unresolved Operational Matters & Properties",
        7: "Item 3. Management's Discussion — Industrial Sensors",
        8: "Item 3. Management's Discussion — Precision Optics",
        9: "Item 3. Management's Discussion — Calibration Services",
        10: "Item 3. Liquidity and Capital Resources",
        11: "Item 3. Critical Accounting Estimates",
        12: "Item 3. Quantitative Disclosures About Market Risk",
        13: "Item 4. Controls, Procedures & Audit Summary",
        15: "Item 5. Consolidated Balance Sheets (Summary)",
        16: "Item 5. Consolidated Statements of Cash Flows (Summary)",
        17: "Note 1. Summary of Significant Accounting Policies",
        18: "Note 2. Revenue Recognition Disaggregation",
        19: "Note 3. Property, Plant and Equipment",
        20: "Note 4. Debt Facilities and Lease Commitments",
        21: "Note 5. Income Taxes and Effective Rate Reconciliation",
        22: "Note 6. Commitments, Contingencies and Warranties",
        23: "Note 7. Geographic Revenue Distribution",
        24: "Note 8. Subsequent Events and Certifications",
    }

    for pg in range(2, 25):
        if pg == 6:
            add_segment_page_6(doc)
        elif pg == 14:
            add_income_statement_page_14(doc)
        else:
            title = topics[pg]
            paras = [
                f"{title}: Northwind Instruments, Inc. designs and manufactures precision acoustic, thermal, and optical metrology instruments for industrial laboratories across North America, Europe, and Asia-Pacific. During fiscal year 2024, engineering teams expanded automated calibration throughput while maintaining ISO/IEC 17025 traceability across all production lines.",
                f"Section {pg}.2 — Operational Review: Capital expenditures remained disciplined as the company prioritized firmware diagnostics, modular sensor enclosures, and multi-year calibration service agreements. Management monitors gross margin stability, working capital turnover, and regional distributor lead times on a quarterly basis.",
                f"Section {pg}.3 — Reference Note: Audited consolidated financial figures are reported in USD millions beginning on page 14. Segment-level managerial summaries in earlier sections are reported in USD thousands and exclude unallocated corporate overhead and tax provisions.",
            ]
            add_filler_page(doc, pg, title, paras)

    doc.save(str(OUT_PATH), garbage=4, deflate=True)
    doc.close()
    print(f"Generated {OUT_PATH} ({OUT_PATH.stat().st_size:,} bytes, 24 pages)")


if __name__ == "__main__":
    main()
