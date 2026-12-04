"""Builds data/ShopNow_Support_Data.xlsx (Team Directory and Incident History tabs) from the CSV files."""

import csv
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font

DATA = Path(__file__).resolve().parents[1] / "data"
TABS = {"Team Directory": "team_directory.csv", "Incident History": "incident_history.csv"}

workbook = Workbook()
workbook.remove(workbook.active)
for tab, filename in TABS.items():
    sheet = workbook.create_sheet(tab)
    with (DATA / filename).open(newline="", encoding="utf-8") as handle:
        for row in csv.reader(handle):
            sheet.append(row)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for column in sheet.columns:
        width = min(max(len(str(cell.value or "")) for cell in column) + 2, 60)
        sheet.column_dimensions[column[0].column_letter].width = width
        for cell in column:
            cell.alignment = Alignment(wrap_text=True, vertical="top")

output = DATA / "ShopNow_Support_Data.xlsx"
workbook.save(output)
print(f"Wrote {output}")
