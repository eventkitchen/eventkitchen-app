#!/usr/bin/env python3
"""Erzeugt die Excel-Tabellen "Weihnachtsmärkte <Jahr> Umsätze.xlsx" und "… Stunden.xlsx"
vollständig aus den Daten der Event-Kitchen-App (keine Mac-Verbindung nötig).

Aufruf:
  python3 excel_build.py daten.json umsatz.xlsx stunden.xlsx

daten.json:
  {"days": {"lev": {...}, "man": {...}, "lin": {...}},   # kv-Dokumente days:<stand>
   "cfg":  {"plan": {...}, "emp": [...], "empType": {...}},  # kv-Dokument cfg
   "team": {"list": [{"id": "ma01", "n": "Name", "st": "lev", "art": "Minijob"}]},   # optional, kv-Dokument team
   "zeit": {"ma01": {"e": {"2026-12-01": {"st": "lev", "b": "10:00", "e": "20:30", "pa": 30}}}},  # optional, selbst eingetragene Stunden
   "events": {"list": [...]}}   # optional, kv-Dokument events (Namen der Events)
Selbst eingetragene Stunden (zeit) haben Vorrang vor dem Abendabschluss des Stands.
Gibt einen kurzen JSON-Bericht aus.
"""
import json, sys, datetime as dt
import openpyxl
from openpyxl.styles import Font, PatternFill, Border, Side, Alignment
from openpyxl.worksheet.datavalidation import DataValidation

STANDS = [("man", "Mannheim"), ("lev", "Leverkusen"), ("lin", "Lindau")]
WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
EUR = '#,##0.00\\ \\€'
DATE = 'dd\\.mm\\.yyyy'
HINWEIS = ("Wird automatisch aus der Event-Kitchen-App erzeugt (Abendabschluss). "
           "Änderungen bitte in der App machen – Änderungen hier werden beim nächsten Abgleich überschrieben.")

F = "Arial"
thin = Side(style="thin", color="FFBFBFBF")
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
FILL_HEAD = PatternFill("solid", fgColor="FFD9D9D9")
FILL_IN = PatternFill("solid", fgColor="FFFFF2CC")
FILL_CALC = PatternFill("solid", fgColor="FFE2EFDA")


def d(s):
    return dt.date.fromisoformat(s)


def title(ws, t, cols):
    ws["A1"] = t
    ws["A1"].font = Font(name=F, bold=True, size=14)
    ws.row_dimensions[1].height = 18
    ws["A2"] = HINWEIS
    ws["A2"].font = Font(name=F, size=9, italic=True, color="FF666666")
    for i, (h, w) in enumerate(cols, start=1):
        c = ws.cell(4, i, h)
        c.font = Font(name=F, bold=True, size=11)
        c.fill = FILL_HEAD
        c.border = BORDER
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w


def cell(ws, r, c, v=None, fmt=None, fill=None, bold=False, center=False):
    x = ws.cell(r, c, v)
    x.font = Font(name=F, size=11, bold=bold)
    x.border = BORDER
    if fmt:
        x.number_format = fmt
    if fill:
        x.fill = fill
    if center:
        x.alignment = Alignment(horizontal="center")
    return x


def num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def tm(s):
    try:
        h, m = [int(x) for x in str(s).split(":")[:2]]
        return dt.time(h % 24, m)
    except Exception:
        return None


def q(name):
    return "'" + name.replace("'", "''") + "'"


def build_umsatz(days, plan, year, path, rep):
    wb = openpyxl.Workbook()
    ov = wb.active
    ov.title = "Übersicht"
    title(ov, f"Weihnachtsmärkte {year} – Umsätze", [("Markt", 14), ("Zeitraum", 20), ("Bar", 13), ("Karte", 13), ("Gutscheine", 13),
                                                     ("Gesamtumsatz", 15), ("Kartenanteil", 12), ("Tage mit Umsatz", 15), ("Ø pro Tag", 13)])
    r0 = 5
    for i, (st, name) in enumerate(STANDS):
        p = plan.get(st)
        if not p:
            continue
        ws = wb.create_sheet(name)
        title(ws, f"Weihnachtsmarkt {name} {year}", [("Datum", 12), ("Tag", 6), ("Bar (€)", 13), ("Karte (€)", 13),
                                                     ("Gutscheine (€)", 14), ("Gesamt (€)", 13), ("Notiz", 40)])
        ws.freeze_panes = "A5"
        a, b = d(p["from"]), d(p["to"])
        r = 5
        day = a
        dd = days.get(st) or {}
        while day <= b:
            k = day.isoformat()
            e = dd.get(k) or {}
            cell(ws, r, 1, dt.datetime(day.year, day.month, day.day), DATE)
            cell(ws, r, 2, WD[day.weekday()], center=True)
            bar = karte = gut = None
            note = e.get("note") or None
            if e:
                if e.get("sum") is not None and e.get("bar") is None:
                    bar = num(e.get("sum"))
                    note = ((note + " · ") if note else "") + "nur Tagessumme"
                else:
                    bar, karte, gut = num(e.get("bar")) or 0, num(e.get("karte")) or 0, num(e.get("gut")) or 0
                rep["umsatz_tage"] += 1
            cell(ws, r, 3, bar, EUR, FILL_IN)
            cell(ws, r, 4, karte, EUR, FILL_IN)
            cell(ws, r, 5, gut if gut else None, EUR, FILL_IN)
            cell(ws, r, 6, f'=IF(COUNT(C{r}:E{r})=0,"",SUM(C{r}:E{r}))', EUR, FILL_CALC)
            cell(ws, r, 7, note, fill=FILL_IN)
            r += 1
            day += dt.timedelta(days=1)
        last = r - 1
        cell(ws, r, 1, "Gesamt", bold=True, fill=FILL_CALC)
        cell(ws, r, 2, None, fill=FILL_CALC)
        for c, col in ((3, "C"), (4, "D"), (5, "E"), (6, "F")):
            cell(ws, r, c, f"=SUM({col}5:{col}{last})", EUR, FILL_CALC, bold=True)
        cell(ws, r, 7, None, fill=FILL_CALC)
        ro = r0 + i
        cell(ov, ro, 1, name)
        cell(ov, ro, 2, f"{a:%d.%m.}–{b:%d.%m.%Y}")
        for c, col in ((3, "C"), (4, "D"), (5, "E"), (6, "F")):
            cell(ov, ro, c, f"={q(name)}!{col}{r}", EUR)
        cell(ov, ro, 7, f"=IF(F{ro}=0,0,D{ro}/F{ro})", "0.0%")
        cell(ov, ro, 8, f"=COUNT({q(name)}!F5:F{last})")
        cell(ov, ro, 9, f"=IF(H{ro}=0,0,F{ro}/H{ro})", EUR)
    rt = r0 + len(STANDS)
    cell(ov, rt, 1, "Gesamt", bold=True, fill=FILL_CALC)
    cell(ov, rt, 2, None, fill=FILL_CALC)
    for c, col in ((3, "C"), (4, "D"), (5, "E"), (6, "F")):
        cell(ov, rt, c, f"=SUM({col}{r0}:{col}{rt-1})", EUR, FILL_CALC, bold=True)
    cell(ov, rt, 7, f"=IF(F{rt}=0,0,D{rt}/F{rt})", "0.0%", FILL_CALC, bold=True)
    cell(ov, rt, 8, f"=SUM(H{r0}:H{rt-1})", None, FILL_CALC, bold=True)
    cell(ov, rt, 9, f"=IF(H{rt}=0,0,F{rt}/H{rt})", EUR, FILL_CALC, bold=True)
    wb.save(path)


def build_stunden(days, plan, cfg, year, path, rep, team=None, zeit=None, events=None):
    starts = [d(p["from"]) for p in plan.values() if p.get("from")]
    a = (min(starts) - dt.timedelta(days=1)) if starts else dt.date(year, 11, 18)
    b = dt.date(year, 12, 31)
    names = list(cfg.get("emp") or [])
    per = {}  # name -> {datum: (eintrag, [stände])}
    for st, sname in STANDS:
        for k, e in (days.get(st) or {}).items():
            for h in (e or {}).get("hours") or []:
                n = (h.get("name") or "").strip()
                if not n or not h.get("b") or not h.get("e"):
                    continue
                if n not in names:
                    names.append(n)
                slot = per.setdefault(n, {}).get(k)
                if slot:
                    slot[1].append(sname)
                else:
                    per[n][k] = (h, [sname])
    # Team aus der App: Beschäftigungsart, neue Mitarbeiter, selbst eingetragene Stunden
    tlist = [m for m in ((team or {}).get("list") or []) if isinstance(m, dict) and m.get("n")]
    tby = {m.get("id"): m for m in tlist}
    sname_of = dict(STANDS)
    for e in ((events or {}).get("list") or []):
        if isinstance(e, dict) and e.get("id") and e.get("n"):
            sname_of.setdefault(e["id"], e["n"])
    for mid, z in (zeit or {}).items():
        n = ((tby.get(mid) or {}).get("n") or mid).strip()
        for k, x in (((z or {}).get("e")) or {}).items():
            if not isinstance(x, dict) or not x.get("b") or not x.get("e"):
                continue
            try:
                dk = d(k)
            except ValueError:
                continue
            if not (a <= dk <= b):
                continue
            if n not in names:
                names.append(n)
            per.setdefault(n, {})[k] = ({"b": x["b"], "e": x["e"], "pa": x.get("pa") or 0},
                                        [sname_of.get(x.get("st"), x.get("st") or "") + " (selbst)"])
            rep["selbst"] = rep.get("selbst", 0) + 1
    for m in tlist:
        if not m.get("del") and m.get("art") != "Inhaber" and m.get("st") in dict(STANDS) and m["n"] not in names:
            names.append(m["n"])
    plan_h = cfg.get("planHours") or {}  # vorab geplante Zeiten: {name: {datum: {b, e, pa}}}
    for n in plan_h:
        if n not in names:
            names.append(n)
    types = dict(cfg.get("empType") or {})
    for m in tlist:
        if m.get("art"):
            types[m["n"]] = m["art"]
    wb = openpyxl.Workbook()
    ov = wb.active
    ov.title = "Übersicht"
    title(ov, f"Weihnachtsmärkte {year} – Stunden", [("Mitarbeiter", 18), ("Beschäftigung", 14), ("Gesamtstunden", 16), ("Arbeitstage", 14), ("Märkte", 26)])
    for i, n in enumerate(names):
        ws = wb.create_sheet(n[:31])
        title(ws, f"Stunden {n} – Weihnachtsmärkte {year}", [("Datum", 13), ("Tag", 6), ("Beginn", 10), ("Ende", 10),
                                                             ("Pause (Min.)", 12), ("Stunden", 10), ("Notiz", 40)])
        ws.freeze_panes = "A5"
        r, day, maerkte = 5, a, set()
        while day <= b:
            k = day.isoformat()
            cell(ws, r, 1, dt.datetime(day.year, day.month, day.day), DATE)
            cell(ws, r, 2, WD[day.weekday()], center=True)
            h, sts = per.get(n, {}).get(k, (None, []))
            geplant = False
            if not h and (plan_h.get(n) or {}).get(k):
                h, sts, geplant = plan_h[n][k], [], True
            cell(ws, r, 3, tm(h["b"]) if h else None, "h:mm", FILL_IN)
            cell(ws, r, 4, tm(h["e"]) if h else None, "h:mm", FILL_IN)
            cell(ws, r, 5, int(round(num(h.get("pa")) or 0)) if h else None, "0", FILL_IN)
            cell(ws, r, 6, f'=IF(OR(C{r}="",D{r}=""),"",ROUND(MOD(IF(D{r}>=1,D{r}/24,D{r})-IF(C{r}>=1,C{r}/24,C{r}),1)*24-N(E{r})/60,2))', "0.00", FILL_CALC)
            cell(ws, r, 7, "geplant" if geplant else (" + ".join(sts) if sts else None), fill=FILL_IN)
            if h and not geplant:
                rep["stunden_eintraege"] += 1
                maerkte.update(sts)
            elif geplant:
                rep["geplant"] = rep.get("geplant", 0) + 1
            r += 1
            day += dt.timedelta(days=1)
        last = r - 1
        cell(ws, r, 1, "Gesamt", bold=True, fill=FILL_CALC)
        for c in range(2, 8):
            cell(ws, r, c, f"=SUM(F5:F{last})" if c == 6 else None, "0.00" if c == 6 else None, FILL_CALC, bold=True)
        dv1 = DataValidation(type="time", operator="between", formula1="0", formula2="0.999305555555556", allow_blank=True,
                             showErrorMessage=True, error="Bitte mit Doppelpunkt eingeben, z. B. 9:00 statt 9.")
        dv2 = DataValidation(type="whole", operator="between", formula1="0", formula2="600", allow_blank=True,
                             showErrorMessage=True, error="Bitte ganze Minuten eingeben, z. B. 30.")
        ws.add_data_validation(dv1)
        ws.add_data_validation(dv2)
        dv1.add(f"C5:D{last}")
        dv2.add(f"E5:E{last}")
        ro = 5 + i
        cell(ov, ro, 1, n)
        cell(ov, ro, 2, types.get(n, ""))
        cell(ov, ro, 3, f"={q(ws.title)}!F{r}", "0.00")
        cell(ov, ro, 4, f"=COUNT({q(ws.title)}!F5:F{last})")
        cell(ov, ro, 5, ", ".join(sorted(maerkte)) or None)
    rt = 5 + len(names)
    cell(ov, rt, 1, "Gesamt", bold=True, fill=FILL_CALC)
    cell(ov, rt, 2, None, fill=FILL_CALC)
    cell(ov, rt, 3, f"=SUM(C5:C{rt-1})", "0.00", FILL_CALC, bold=True)
    cell(ov, rt, 4, f"=SUM(D5:D{rt-1})", None, FILL_CALC, bold=True)
    cell(ov, rt, 5, None, fill=FILL_CALC)
    rep["mitarbeiter"] = names
    wb.save(path)


def main():
    src, up, sp = sys.argv[1:4]
    data = json.load(open(src, encoding="utf-8"))
    days, cfg = data.get("days") or {}, data.get("cfg") or {}
    plan = cfg.get("plan") or {}
    years = [d(p["from"]).year for p in plan.values() if p.get("from")]
    year = max(years) if years else dt.date.today().year
    rep = {"umsatz_tage": 0, "stunden_eintraege": 0}
    build_umsatz(days, plan, year, up, rep)
    build_stunden(days, plan, cfg, year, sp, rep, data.get("team"), data.get("zeit"), data.get("events"))
    print(json.dumps(rep, ensure_ascii=False))


if __name__ == "__main__":
    main()
