"""Per-site weed inspection PDF (ReportLab)."""
from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
import os
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (Image as RLImage, KeepTogether, PageBreak, Paragraph, SimpleDocTemplate,
                                Spacer, Table, TableStyle)

from . import imaging
from .config import Settings
from .db import get_meta
from .service import PATCH_CLASS_LABEL, ServiceError, sanitize_site_id

WEED_STATUSES = ("Prohibited Noxious", "Noxious", "Review required", "Clean site")
RANK = {"Prohibited Noxious": 0, "Noxious": 1, "Review required": 2, "Clean site": 3, "Not regulated": 4}

QA_LABEL = {
    "SR_APPROVED": "Senior verified",
    "CREW_SCREENED": "Crew checked",
    "NEEDS_SR_CHECK": "Awaiting senior check",
    "AI_ONLY": "AI suggestion only",
    "AI_PENDING": "Not yet tagged",
}


def _tz() -> ZoneInfo:
    try:
        return ZoneInfo(os.getenv("FLORAPLOT_TZ", "America/Edmonton"))
    except Exception:  # missing tzdata on Windows: install the 'tzdata' package
        return ZoneInfo("UTC")


def local(ts: str | None, fmt: str = "%Y-%m-%d") -> str:
    """Field dates in local time, so an evening walk isn't dated tomorrow."""
    if not ts:
        return ""
    try:
        d = datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return ts[:10]
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d.astimezone(_tz()).strftime(fmt)


def qa_text(o: dict) -> str:
    base = QA_LABEL.get(o["review_status"], o["review_status"])
    if o["record_type"] == "CLEAN_SITE":
        return base
    if o["review_status"] in ("AI_ONLY", "NEEDS_SR_CHECK") and o.get("ai_confidence"):
        return f"{base} ({o['ai_confidence']} AI confidence)"
    return base


def _p(text: object, style: ParagraphStyle) -> Paragraph:
    return Paragraph(escape("" if text is None else str(text)), style)


def build_site_pdf(conn: sqlite3.Connection, s: Settings, site_raw: str, scope: str = "weeds") -> Path:
    site = sanitize_site_id(site_raw)
    if scope not in ("weeds", "all"):
        raise ServiceError(400, "scope must be weeds or all")
    rows = [dict(r) for r in conn.execute(
        "SELECT * FROM observations WHERE site_id = ? AND review_status != 'REJECTED'", (site,)).fetchall()]
    if not rows:
        raise ServiceError(404, f"no records for site {site}")
    if scope == "weeds":
        rows = [o for o in rows if (o["alberta_status"] or "") in WEED_STATUSES]
        if not rows:
            raise ServiceError(404, f"no regulated weeds or clean-site records for site {site} yet")
    rows.sort(key=lambda o: (RANK.get(o["alberta_status"] or "", 9), o["species_latin"] or "", o["captured_at"] or ""))

    s.reports_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M")
    out = s.reports_dir / f"{site}_weed_log_{stamp}.pdf"

    st = getSampleStyleSheet()
    title = ParagraphStyle("t", parent=st["Heading1"], fontSize=15, spaceAfter=4)
    h2 = ParagraphStyle("h2", parent=st["Heading2"], fontSize=12, spaceBefore=8, spaceAfter=4)
    small = ParagraphStyle("s", parent=st["Normal"], fontSize=8.5, leading=10.5)
    note = ParagraphStyle("n", parent=small, textColor=colors.HexColor("#444444"))
    ital = ParagraphStyle("i", parent=small, fontName="Helvetica-Oblique")
    head = ParagraphStyle("h", parent=small, fontName="Helvetica-Bold", textColor=colors.white)

    reg = json.loads(get_meta(conn, "regulation", "{}") or "{}")
    crews = sorted({o["crew_user"] for o in rows})
    dates = sorted({local(o["captured_at"] or o["created_at"]) for o in rows})
    story: list = [
        _p(f"Weed inspection log: site {site}", title),
        _p(f"Generated {local(datetime.now(timezone.utc).isoformat(), '%Y-%m-%d %H:%M')} local time · "
           f"Field dates {dates[0]} to {dates[-1]} · Crew {', '.join(crews)} · "
           f"Coordinates NAD83(CSRS) / UTM zone 11N (EPSG:2955)", note),
        Spacer(1, 6),
    ]
    reg_line = (f"Regulatory status follows the {reg.get('name', 'Alberta Weed Control Regulation')}"
                f" (list effective {reg.get('list_effective', '2026-01-28')}).") if reg else \
        "Regulatory status follows the Alberta Weed Control Regulation."
    if reg and not reg.get("confirmed_by_person"):
        reg_line += " Species statuses in this system have not yet been confirmed by a person against the official schedule."
    story.append(_p(reg_line + " Records marked 'AI suggestion only' are computer suggestions from photos and are not "
                    "identifications until checked by crew or a senior reviewer. Phone GPS positions are typically "
                    "accurate to 3–10 m.", note))

    # summary by species
    summary: dict[str, dict] = defaultdict(lambda: {"n": 0, "area": 0.0, "verified": 0})
    for o in rows:
        k = o["species_latin"] or "—"
        sm = summary[k]
        sm["n"] += 1
        sm["area"] += o["patch_area_m2"] or 0
        sm["verified"] += o["review_status"] == "SR_APPROVED"
        sm["common"], sm["status"] = o["species_common"], o["alberta_status"]
    story.append(_p("Summary", h2))
    data = [[_p(h, head) for h in ("Common name", "Latin name", "Alberta status", "Records",
                                   "Senior verified", "Mapped patch area")]]
    for latin, sm in sorted(summary.items(), key=lambda kv: (RANK.get(kv[1]["status"] or "", 9), kv[0])):
        data.append([_p(sm["common"], small), _p(latin if latin not in ("UNKNOWN", "NONE_OBSERVED") else "—", ital),
                     _p(sm["status"], small), _p(sm["n"], small), _p(sm["verified"], small),
                     _p(f"{sm['area']:.1f} m²" if sm["area"] else "—", small)])
    story.append(_table(data, [1.5, 1.55, 1.2, 0.75, 0.9, 1.0]))

    # detail
    story.append(_p("Records", h2))
    data = [[_p(h, head) for h in ("#", "Common / Latin", "Status", "QA", "Stage / patch", "UTM E, N", "Date")]]
    for i, o in enumerate(rows, 1):
        utm = f"{o['easting']:.0f}, {o['northing']:.0f}" if o["easting"] is not None else "No GPS"
        if o["gps_accuracy_m"]:
            utm += f" (±{o['gps_accuracy_m']:.0f} m)"
        latin = o["species_latin"] if o["species_latin"] not in (None, "UNKNOWN", "NONE_OBSERVED") else ""
        name = Paragraph(f"{escape(o['species_common'] or '')}<br/><i>{escape(latin)}</i>", small)
        patch = PATCH_CLASS_LABEL.get(o["patch_class"], "—")
        if o["patch_area_m2"]:
            patch += f", mapped {o['patch_area_m2']:.1f} m²"
        data.append([_p(i, small), name, _p(o["alberta_status"], small), _p(qa_text(o), small),
                     _p(f"{o['phenology'] if o['phenology'] not in ('unknown', 'n/a') else '—'} / {patch}", small),
                     _p(utm, small), _p(local(o["captured_at"] or o["created_at"]), small)])
    story.append(_table(data, [0.3, 1.7, 1.0, 1.2, 1.15, 1.15, 0.9]))

    # photo plates, 2-up
    story.append(PageBreak())
    story.append(_p(f"Photo log: site {site}", title))
    cards = []
    for i, o in enumerate(rows, 1):
        ph = conn.execute("SELECT photo_uuid, file_path FROM photos WHERE obs_uuid = ? ORDER BY angle_index, fid",
                          (o["obs_uuid"],)).fetchall()
        img_cell = _p("[no photo]", small)
        if ph:
            src = s.data_dir / ph[0]["file_path"]
            if src.exists():
                th = imaging.make_thumb(src, s.thumbs_dir / f"{ph[0]['photo_uuid']}_r.jpg", side=900)
                img_cell = RLImage(str(th), width=3.3 * inch, height=2.4 * inch, kind="proportional")
        latin = o["species_latin"] if o["species_latin"] not in (None, "UNKNOWN", "NONE_OBSERVED") else ""
        cap = Paragraph(
            f"<b>Photo {i}: {escape(o['species_common'] or '')}</b> <i>{escape(latin)}</i><br/>"
            f"{escape(o['alberta_status'] or '')} · {escape(qa_text(o))}<br/>"
            f"{escape(local(o['captured_at'] or o['created_at'], '%Y-%m-%d %H:%M'))} · "
            f"{len(ph)} photo{'s' if len(ph) != 1 else ''} on file"
            + (f"<br/>{escape(o['notes'][:160])}" if o["notes"] else ""), small)
        card = Table([[img_cell], [cap]], colWidths=[3.5 * inch])
        card.setStyle(TableStyle([("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                                  ("ALIGN", (0, 0), (-1, 0), "CENTER"),
                                  ("LEFTPADDING", (0, 0), (-1, -1), 5), ("RIGHTPADDING", (0, 0), (-1, -1), 5)]))
        cards.append(card)
    grid = [cards[i:i + 2] + ([""] if len(cards[i:i + 2]) == 1 else []) for i in range(0, len(cards), 2)]
    for pair in grid:
        t = Table([pair], colWidths=[3.65 * inch, 3.65 * inch])
        t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("BOTTOMPADDING", (0, 0), (-1, -1), 10)]))
        story.append(KeepTogether(t))

    doc = SimpleDocTemplate(str(out), pagesize=letter, leftMargin=0.55 * inch, rightMargin=0.55 * inch,
                            topMargin=0.55 * inch, bottomMargin=0.6 * inch,
                            title=f"Weed inspection log {site}", author="FloraPlot")
    doc.build(story, onFirstPage=_footer, onLaterPages=_footer)
    return out


def _table(data: list, widths_in: list[float]) -> Table:
    t = Table(data, colWidths=[w * inch for w in widths_in], repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F3B2D")),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F5F8F5")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def _footer(canvas, doc) -> None:
    canvas.saveState()
    canvas.setFont("Helvetica", 7.5)
    canvas.setFillColor(colors.HexColor("#666666"))
    canvas.drawString(0.55 * inch, 0.35 * inch, "FloraPlot weed inspection log")
    canvas.drawRightString(letter[0] - 0.55 * inch, 0.35 * inch, f"Page {doc.page}")
    canvas.restoreState()
