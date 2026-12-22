"""Validate the saved budget and build a local, editable itinerary."""
import json
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from openpyxl import load_workbook

request = json.loads(Path("trip.json").read_text())
r, no = request["review"], request["number"]
d, p, b = r["data"], r["policy"], r["budget"]
amount = Decimal(str(b["total"]))
sheet = load_workbook("budget.xlsx", data_only=True)["出差预算"]
formulas = load_workbook("budget.xlsx")["出差预算"]
assert formulas["E9"].value == "=SUM(E6:E8)"
assert (no or "草稿") in sheet["A1"].value
for n, key in enumerate(("transport", "lodging", "local"), 6):
    assert formulas[f"E{n}"].data_type == "f"
    assert Decimal(str(sheet[f"E{n}"].value)) == Decimal(str(b[key]))
assert Decimal(str(sheet["E9"].value)) == amount
if not no:
    raise SystemExit(0)

from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
doc = Document()
doc.core_properties.author = "LZX Work"
page = doc.sections[0]
page.page_width, page.page_height = Cm(21), Cm(29.7)
page.left_margin = page.right_margin = Cm(2)
page.top_margin, page.bottom_margin = Cm(1.8), Cm(1.9)
normal = doc.styles["Normal"]
normal.font.name = "PingFang SC"
normal._element.rPr.rFonts.set(qn("w:eastAsia"), "苹方")
normal.font.size = Pt(10.5)
normal.paragraph_format.space_after = Pt(4)
blue, dark = "1F6FEB", "1F2328"

def write(par, text, size=10.5, color=dark, bold=False):
    run = par.add_run(str(text))
    run.font.size, run.bold = Pt(size), bold
    run.font.color.rgb = RGBColor.from_string(color)

def heading(text, large=False):
    h = doc.add_heading("", 1 if large else 2)
    h.paragraph_format.space_before = Pt(6 if large else 12)
    h.paragraph_format.space_after = Pt(6)
    write(h, text, 22 if large else 13, blue, True)

def table(rows, widths, header=False):
    t = doc.add_table(rows=0, cols=len(widths))
    t.autofit = False
    for col, width in zip(t.columns, widths):
        col.width = Cm(width)
    for i, values in enumerate(rows):
        row = t.add_row()
        props = row._tr.get_or_add_trPr()
        props.append(OxmlElement("w:cantSplit"))
        if not i and header:
            props.append(OxmlElement("w:tblHeader"))
        for j, (cell, text) in enumerate(zip(row.cells, values)):
            cell.width = Cm(widths[j])
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            tint = OxmlElement("w:shd")
            title = header and not i
            tint.set(qn("w:fill"), blue if title else ("F6F8FA" if i % 2 == 0 else "EBF2FC"))
            cell._tc.get_or_add_tcPr().append(tint)
            par = cell.paragraphs[0]
            par.paragraph_format.space_before = par.paragraph_format.space_after = Pt(5)
            write(par, text, 10, "FFFFFF" if title else dark, title or (not header and not j))

dept = request["department"]
write(page.footer.paragraphs[0], "LZX科技 · "+dept+" · 内部资料", 9, "56677B")
heading("出差行程单", True)
write(doc.add_paragraph(), no+"    /    "+request["status"]+"     ·     预算合计 "+format(amount,",.2f")+" 元", 12, dark, True)
table([
    ("出差人", r["applicant"]+"　"+dept+"　"+r["grade"]),
    ("目的地", d["destination"]+"（"+p["tier"]+"）"),
    ("起止日期", d["start_date"]+" 至 "+d["end_date"]+f'　{r["days"]} 天 {b["nights"]} 晚'),
    ("出差事由", d["purpose"]),
    ("拜访对象", d.get("visit_target") or "未填写")], [3.2, 13.8])
heading("每日安排")
start = date.fromisoformat(d["start_date"])
schedule = [("日期","时间","安排","地点")]
for i in range(r["days"]):
    label = "公务安排待确认"
    if not i:
        label = d["transport_mode"]+"出发，具体安排待确认"
    if i == r["days"]-1:
        label = d["transport_mode"]+("当日往返" if not i else "返程")
    schedule.append(((start+timedelta(days=i)).isoformat(), "待确认", label, d["destination"]))
table(schedule, [3.7,2.5,7.1,3.7], True)
heading("出行标准与待订事项")
write(doc.add_paragraph(), f'住宿标准为每晚 {p["limit"]} 元，申请每晚 {d["lodging_per_night"]} 元，共 {b["nights"]} 晚。')
if r["over"]:
    write(doc.add_paragraph(), d["over_standard_reason"], 10, "D93025")
write(doc.add_paragraph(), "飞机按经济舱，高铁按二等座估算。市内交通每日上限 150 元。")
write(doc.add_paragraph(), "依据《"+p["source"]["title"]+"》"+request["citation"]+" 第四至七条及附表。", 9, "56677B")
write(doc.add_paragraph(), "审批通过后请确认往返交通"+("、住宿" if b["nights"] else "")+"和会面时间。系统未代订。", 10.5, blue, True)
doc.save("itinerary.docx")
saved = Document("itinerary.docx")
assert no in saved.paragraphs[1].text and format(amount,",.2f") in saved.paragraphs[1].text
assert len(saved.tables[1].rows) == r["days"]+1
