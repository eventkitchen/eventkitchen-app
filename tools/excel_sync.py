#!/usr/bin/env python3
"""Überträgt Abendabschlüsse aus der Event-Kitchen-App in die beiden Excel-Tabellen.

Aufruf:
  python3 excel_sync.py days.json umsatz.xlsx stunden.xlsx [--dry-run]

days.json: {"days:lev": {...}, "days:man": {...}, "days:lin": {...}} – die Dokumente aus der Tabelle kv.
Übertragen wird nur, was in der App eingegeben wurde (ts > 1 bzw. Stunden ohne src="excel").
Bestehende Formeln, Formatierungen und manuelle Einträge an anderen Tagen bleiben unverändert.
Gibt am Ende einen JSON-Bericht aus.
"""
import json, sys, datetime, copy
import openpyxl

STAND_SHEET = {"lev": "Leverkusen", "man": "Mannheim", "lin": "Lindau"}
WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]


def date_rows(ws):
    rows = {}
    for r in range(5, ws.max_row + 1):
        v = ws.cell(r, 1).value
        if isinstance(v, datetime.datetime):
            v = v.date()
        if isinstance(v, datetime.date):
            rows[v.isoformat()] = r
    return rows


def header_cols(ws):
    cols = {}
    for c in range(1, ws.max_column + 1):
        h = ws.cell(4, c).value
        if isinstance(h, str):
            h = h.lower()
            if h.startswith("bar"): cols["bar"] = c
            elif h.startswith("karte"): cols["karte"] = c
            elif h.startswith("gutschein"): cols["gut"] = c
            elif h.startswith("notiz"): cols["note"] = c
            elif h.startswith("beginn"): cols["b"] = c
            elif h.startswith("ende"): cols["e"] = c
            elif h.startswith("pause"): cols["pa"] = c
    return cols


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def to_time(s):
    h, m = [int(x) for x in str(s).split(":")[:2]]
    return datetime.time(h % 24, m)


def same_time(cell_val, t):
    if isinstance(cell_val, datetime.datetime):
        cell_val = cell_val.time()
    if isinstance(cell_val, datetime.time):
        return cell_val.hour == t.hour and cell_val.minute == t.minute
    if isinstance(cell_val, (int, float)):  # Excel-Bruchteil eines Tages
        mins = round(float(cell_val) % 1 * 1440)
        return mins == t.hour * 60 + t.minute
    return False


def sync_umsatz(wb, docs, rep):
    for st, sheet in STAND_SHEET.items():
        days = docs.get("days:" + st) or {}
        if sheet not in wb.sheetnames:
            rep["warnungen"].append(f"Blatt {sheet} fehlt in der Umsatztabelle")
            continue
        ws = wb[sheet]
        rows, cols = date_rows(ws), header_cols(ws)
        for k, d in sorted(days.items()):
            if not isinstance(d, dict) or not (d.get("ts") or 0) > 1 or d.get("sum") is not None:
                continue
            r = rows.get(k)
            if not r:
                rep["warnungen"].append(f"{sheet}: kein Datum {k} in der Tabelle")
                continue
            vals = {"bar": num(d.get("bar")) or 0, "karte": num(d.get("karte")) or 0, "gut": num(d.get("gut")) or 0}
            changed = False
            for key in ("bar", "karte", "gut"):
                if key not in cols:
                    continue
                cell = ws.cell(r, cols[key])
                if num(cell.value) != vals[key] and not (cell.value in (None, "") and vals[key] == 0 and key == "gut"):
                    if cell.value not in (None, "") and num(cell.value) != vals[key]:
                        rep["ueberschrieben"].append(f"{sheet} {k} {key}: {cell.value} → {vals[key]:g}")
                    cell.value = vals[key]
                    changed = True
            if "gut" not in cols and vals["gut"] > 0 and "note" in cols:
                nc = ws.cell(r, cols["note"])
                txt = f"Gutscheine {vals['gut']:g} € (nicht in Gesamt)"
                if txt not in str(nc.value or ""):
                    nc.value = (str(nc.value) + " · " if nc.value else "") + txt
                    changed = True
            if changed:
                rep["umsatz"].append(f"{sheet} {k}")


def add_employee_sheet(wb, name, rep):
    tpl = next((ws for ws in wb.worksheets if ws.title != "Übersicht"), None)
    if tpl is None:
        return None
    ws = wb.copy_worksheet(tpl)
    ws.title = name[:31]
    ws.cell(1, 1).value = f"Stunden {name} – Weihnachtsmärkte 2026"
    cols = header_cols(ws)
    for r in date_rows(ws).values():
        for key in ("b", "e", "pa", "note"):
            if key in cols:
                ws.cell(r, cols[key]).value = None
    ov = wb["Übersicht"] if "Übersicht" in wb.sheetnames else None
    if ov is not None:
        gr = next((r for r in range(5, ov.max_row + 1) if str(ov.cell(r, 1).value or "").strip().lower() == "gesamt"), None)
        if gr:
            ov.move_range(f"A{gr}:D{gr}", rows=1)
            for c in range(1, 5):
                src = ov.cell(gr - 1, c)
                dst = ov.cell(gr, c)
                dst._style = copy.copy(src._style)
            q = "'" + ws.title.replace("'", "''") + "'"
            last = max(date_rows(ws).values())
            total_row = last + 1
            ov.cell(gr, 1).value = name
            ov.cell(gr, 2).value = "neu (aus App)"
            ov.cell(gr, 3).value = f"={q}!F{total_row}"
            ov.cell(gr, 4).value = f"=COUNT({q}!F5:F{last})"
            ov.cell(gr + 1, 3).value = f"=SUM(C5:C{gr})"
    rep["neue_blaetter"].append(name)
    return ws


def sync_stunden(wb, docs, rep):
    sheets = {ws.title.strip().lower(): ws for ws in wb.worksheets if ws.title != "Übersicht"}
    for st, sheet_name in STAND_SHEET.items():
        days = docs.get("days:" + st) or {}
        for k, d in sorted(days.items()):
            for h in (d or {}).get("hours") or []:
                if h.get("src") == "excel" or not h.get("name") or not h.get("b") or not h.get("e"):
                    continue
                name = h["name"].strip()
                ws = sheets.get(name.lower())
                if ws is None:
                    ws = add_employee_sheet(wb, name, rep)
                    if ws is None:
                        continue
                    sheets[name.lower()] = ws
                rows, cols = date_rows(ws), header_cols(ws)
                r = rows.get(k)
                if not r:
                    rep["warnungen"].append(f"{name}: kein Datum {k} im Blatt")
                    continue
                tb, te, pa = to_time(h["b"]), to_time(h["e"]), int(round(num(h.get("pa")) or 0))
                cb, ce, cp = ws.cell(r, cols["b"]), ws.cell(r, cols["e"]), ws.cell(r, cols["pa"])
                if same_time(cb.value, tb) and same_time(ce.value, te) and (num(cp.value) or 0) == pa:
                    continue
                if cb.value not in (None, ""):
                    rep["ueberschrieben"].append(f"{name} {k}: {cb.value}–{ce.value}/{cp.value} → {h['b']}–{h['e']}/{pa}")
                for cell, val, fmt in ((cb, tb, "h:mm"), (ce, te, "h:mm"), (cp, pa, "0")):
                    cell.value = val
                    if cell.number_format in ("General", None):
                        cell.number_format = fmt
                if "note" in cols:
                    nc = ws.cell(r, cols["note"])
                    if not nc.value:
                        nc.value = sheet_name
                rep["stunden"].append(f"{name} {k}")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    days_json, umsatz_path, stunden_path = args[:3]
    docs = json.load(open(days_json, encoding="utf-8"))
    rep = {"umsatz": [], "stunden": [], "neue_blaetter": [], "ueberschrieben": [], "warnungen": []}
    wb_u = openpyxl.load_workbook(umsatz_path)
    sync_umsatz(wb_u, docs, rep)
    wb_s = openpyxl.load_workbook(stunden_path)
    sync_stunden(wb_s, docs, rep)
    rep["geaendert_umsatz"] = bool(rep["umsatz"])
    rep["geaendert_stunden"] = bool(rep["stunden"] or rep["neue_blaetter"])
    if not dry:
        if rep["geaendert_umsatz"]:
            wb_u.save(umsatz_path)
        if rep["geaendert_stunden"]:
            wb_s.save(stunden_path)
    print(json.dumps(rep, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
