"""
Zero-dependency pure-Python A4 PDF generator for TruthLens Telegram reports.

Produces standards-compliant PDF 1.4 documents using built-in Helvetica /
Helvetica-Bold Type1 fonts so reports download cleanly inside Telegram on
every host without extra wheels (no reportlab/fpdf2 needed on 512 MB tiers).
"""

from __future__ import annotations

import textwrap
from typing import Any

# A4 portrait in points
_PAGE_W = 595
_PAGE_H = 842
_MARGIN_X = 44
_TOP_Y = 788
_BOTTOM_Y = 54
_CONTENT_W = _PAGE_W - 2 * _MARGIN_X


def _pdf_safe(text: Any) -> str:
    """Sanitize arbitrary Unicode into clean WinAnsi / ASCII PDF string text."""
    raw = str(text if text is not None else "")
    replacements = {
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2013": "-",
        "\u2014": "--",
        "\u2026": "...",
        "\u2022": "-",
        "\u00a0": " ",
        "\u2192": "->",
        "\u2265": ">=",
        "\u2264": "<=",
    }
    for src, dst in replacements.items():
        raw = raw.replace(src, dst)
    cleaned = raw.encode("latin-1", errors="replace").decode("latin-1")
    # Replace '?' runs left by non-Latin scripts cleanly without crashing PDF viewers
    return " ".join(cleaned.replace("\r", " ").split())


def _pdf_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def _wrap_lines(text: str, max_chars: int) -> list[str]:
    safe = _pdf_safe(text)
    if not safe:
        return []
    return textwrap.wrap(safe, width=max_chars, break_long_words=True, break_on_hyphens=True)


def _assemble_pdf(pages_ops: list[str]) -> bytes:
    """Build a valid PDF 1.4 byte buffer with Pages, Helvetica fonts, and xref table."""
    objects: list[bytes] = []

    def add_obj(body: bytes | str) -> int:
        raw = body.encode("latin-1") if isinstance(body, str) else body
        objects.append(raw)
        return len(objects)  # 1-based object number

    catalog_id = add_obj("")  # placeholder (1)
    pages_id = add_obj("")    # placeholder (2)
    font_reg_id = add_obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    font_bold_id = add_obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")

    page_ids: list[int] = []
    for ops in pages_ops:
        stream_bytes = ops.encode("latin-1", errors="replace")
        content_obj = (
            f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("latin-1")
            + stream_bytes
            + b"\nendstream"
        )
        content_id = add_obj(content_obj)
        page_id = add_obj(
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 {_PAGE_W} {_PAGE_H}] "
            f"/Resources << /Font << /F1 {font_reg_id} 0 R /F2 {font_bold_id} 0 R >> >> "
            f"/Contents {content_id} 0 R >>"
        )
        page_ids.append(page_id)

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[catalog_id - 1] = f"<< /Type /Catalog /Pages {pages_id} 0 R >>".encode("latin-1")
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("latin-1")

    buf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(buf))
        buf.extend(f"{idx} 0 obj\n".encode("latin-1"))
        buf.extend(obj)
        buf.extend(b"\nendobj\n")

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("latin-1"))

    buf.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root {catalog_id} 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("latin-1")
    )
    return bytes(buf)


class _DocBuilder:
    def __init__(self, header_title: str, subtitle: str):
        self.header_title = _pdf_safe(header_title)
        self.subtitle = _pdf_safe(subtitle)
        self.pages: list[list[str]] = []
        self.y = _TOP_Y
        self._new_page()

    def _new_page(self) -> None:
        ops: list[str] = []
        if not self.pages:
            # Dark teal branded top banner on page 1
            ops.append("0.035 0.090 0.125 rg")
            ops.append(f"0 {_PAGE_H - 72} {_PAGE_W} 72 re f")
            ops.append("0.078 0.902 0.722 rg")
            ops.append(f"0 {_PAGE_H - 75} {_PAGE_W} 3 re f")
            ops.append("1 1 1 rg")
            ops.append(f"BT /F2 17 Tf {_MARGIN_X} {_PAGE_H - 36} Td ({_pdf_escape(self.header_title)}) Tj ET")
            ops.append("0.72 0.85 0.88 rg")
            ops.append(f"BT /F1 9 Tf {_MARGIN_X} {_PAGE_H - 54} Td ({_pdf_escape(self.subtitle)}) Tj ET")
            self.y = _PAGE_H - 102
        else:
            ops.append("0.078 0.902 0.722 rg")
            ops.append(f"{_MARGIN_X} {_PAGE_H - 34} {_CONTENT_W} 1.5 re f")
            ops.append("0.25 0.32 0.38 rg")
            ops.append(f"BT /F2 8 Tf {_MARGIN_X} {_PAGE_H - 28} Td ({_pdf_escape(self.header_title)}) Tj ET")
            self.y = _PAGE_H - 56
        self.pages.append(ops)

    def _ensure_space(self, needed: float) -> None:
        if self.y - needed < _BOTTOM_Y:
            self._new_page()

    def section(self, title: str) -> None:
        self._ensure_space(34)
        self.y -= 8
        ops = self.pages[-1]
        ops.append("0.04 0.38 0.34 rg")
        ops.append(f"BT /F2 10.5 Tf {_MARGIN_X} {self.y:.1f} Td ({_pdf_escape(_pdf_safe(title).upper())}) Tj ET")
        self.y -= 5
        ops.append("0.78 0.84 0.87 RG 0.6 w")
        ops.append(f"{_MARGIN_X} {self.y:.1f} m {_PAGE_W - _MARGIN_X} {self.y:.1f} l S")
        self.y -= 13

    def kv(self, label: str, value: Any) -> None:
        val_lines = _wrap_lines(str(value), 74) or ["n/a"]
        self._ensure_space(13 * len(val_lines) + 2)
        ops = self.pages[-1]
        ops.append("0.20 0.25 0.30 rg")
        ops.append(f"BT /F2 9 Tf {_MARGIN_X} {self.y:.1f} Td ({_pdf_escape(_pdf_safe(label) + ':')}) Tj ET")
        ops.append("0.08 0.11 0.14 rg")
        for idx, line in enumerate(val_lines):
            y_pos = self.y - idx * 12.5
            ops.append(f"BT /F1 9 Tf {_MARGIN_X + 115} {y_pos:.1f} Td ({_pdf_escape(line)}) Tj ET")
        self.y -= 12.5 * len(val_lines) + 2

    def paragraph(self, text: Any, *, font: str = "/F1", size: float = 9.2, indent: float = 0.0) -> None:
        max_chars = max(40, int((_CONTENT_W - indent) / (size * 0.54)))
        lines = _wrap_lines(str(text), max_chars)
        for line in lines:
            self._ensure_space(size + 4)
            ops = self.pages[-1]
            ops.append("0.10 0.13 0.16 rg")
            ops.append(f"BT {font} {size:.1f} Tf {_MARGIN_X + indent:.1f} {self.y:.1f} Td ({_pdf_escape(line)}) Tj ET")
            self.y -= size + 3.6
        self.y -= 3

    def bullet(self, text: Any) -> None:
        self.paragraph(f"- {text}", indent=8.0, size=8.8)

    def build(self) -> bytes:
        total = len(self.pages)
        rendered: list[str] = []
        for idx, ops in enumerate(self.pages, start=1):
            ops.append("0.82 0.86 0.89 RG 0.5 w")
            ops.append(f"{_MARGIN_X} 38 m {_PAGE_W - _MARGIN_X} 38 l S")
            ops.append("0.42 0.48 0.54 rg")
            ops.append(
                f"BT /F1 8 Tf {_MARGIN_X} 26 Td (Generated by TruthLens Misinformation Intelligence Platform) Tj ET"
            )
            ops.append(
                f"BT /F2 8 Tf {_PAGE_W - _MARGIN_X - 56} 26 Td (Page {idx} of {total}) Tj ET"
            )
            rendered.append("\n".join(ops))
        return _assemble_pdf(rendered)


def build_claim_pdf_bytes(detail: dict[str, Any], live_session: dict[str, Any] | None = None) -> bytes:
    """Build a multi-section A4 PDF report for a verified/tracked TruthLens claim."""
    brief = detail.get("brief") or {}
    det = detail.get("detector") or {}
    orig = detail.get("origin") or {}
    spr = detail.get("spread") or {}
    nar = detail.get("narrative") or {}
    meth = detail.get("methodology") or {}
    evidence = nar.get("evidence") or []
    chain = meth.get("audit_chain_integrity") or {}

    cid = str(brief.get("id") or "claim")
    doc = _DocBuilder(
        "TRUTHLENS INVESTIGATION REPORT",
        f"Claim ID: {cid}  |  Grounded Multi-Agent Dossier (Detect -> Trace -> Predict -> Counter)",
    )

    doc.section("Executive Summary")
    doc.kv("Claim ID", cid)
    doc.kv("Core Claim", brief.get("claim") or "")
    doc.kv("Domain / Language", f"{brief.get('domain', 'other')}  |  {str(brief.get('language', 'en')).upper()}")
    doc.kv("Severity", f"{det.get('severity', 'n/a')}/10 ({brief.get('severity_band', 'n/a')})")
    doc.kv("Confidence", f"{round(float(det.get('confidence') or 0) * 100)}%")
    doc.kv("Review Status", brief.get("review_status") or "pending")
    if brief.get("published_at"):
        doc.kv("Local Release", f"{brief.get('published_at')} ({brief.get('published_channel', 'internal_register')})")

    doc.section("Stage 1 - Claim Detector")
    doc.paragraph(det.get("rationale") or "No detector rationale recorded.")
    if det.get("harm"):
        doc.kv("Potential Harm", det["harm"])
    if det.get("techniques"):
        doc.kv("Techniques", ", ".join(str(x) for x in det["techniques"]))
    if det.get("keywords"):
        doc.kv("Flagged Phrases", ", ".join(str(x) for x in det["keywords"]))

    doc.section("Stage 2 - Origin Tracing")
    doc.kv("Earliest Source", f"{orig.get('source') or 'Unknown'} ({orig.get('first_seen') or 'undated'})")
    doc.kv("Observed Outlets", orig.get("outlet_count", 0))
    doc.kv("Origin Confidence", f"{round(float(orig.get('confidence') or 0) * 100)}%")
    if orig.get("summary"):
        doc.paragraph(orig["summary"])
    for item in (orig.get("timeline") or [])[:8]:
        ts = str(item.get("published_at") or item.get("timestamp") or "undated")[:19]
        doc.bullet(f"{ts} | {item.get('outlet') or item.get('platform') or 'Outlet'} [{item.get('platform') or ''}] {item.get('url') or ''}")

    doc.section("Stage 3 - Spread Intelligence")
    doc.kv("Risk Score", f"{round(float(spr.get('risk_score') or 0) * 100)}%")
    doc.kv("Reproduction R0", spr.get("r0", "n/a"))
    doc.kv("Current Reach Est.", f"~{int(spr.get('current_reach') or 0):,}")
    doc.kv("6h Uncontained", f"~{int(spr.get('projected_6h_uncontained') or 0):,}")
    doc.kv("6h Contained", f"~{int(spr.get('projected_6h_contained') or 0):,} (-{spr.get('reduction_pct', 0)}%)")
    doc.kv("Velocity", f"{spr.get('velocity_outlets_per_day', 0)} outlets/day")
    for drv in (spr.get("drivers") or [])[:6]:
        doc.bullet(drv)

    doc.section("Stage 4 - Counter-Narrative & Grounded Evidence")
    if nar.get("status") == "drafted" and evidence:
        doc.paragraph(nar.get("text") or "", font="/F1", size=9.2)
    else:
        doc.paragraph(
            "Refusal gate active (no_evidence): no vetted fact-check sufficiently matched this claim, "
            "so TruthLens refused to fabricate citations."
        )
    for idx, ev in enumerate(evidence[:8], 1):
        doc.bullet(
            f"[{idx}] {ev.get('publisher') or 'Source'} ({ev.get('source_type') or ''}) "
            f"{ev.get('url') or ''} -- {str(ev.get('excerpt') or '')[:220]}"
        )

    if live_session:
        buckets = live_session.get("evidence_buckets") or {}
        doc.section("Live Investigation Snapshot")
        doc.kv("Session ID", live_session.get("session_id") or "")
        doc.kv("Monitoring Status", live_session.get("status") or "idle")
        doc.kv(
            "Bucket Counts",
            f"Official={len(buckets.get('officially_confirmed') or [])} | "
            f"Supporting={len(buckets.get('supporting') or [])} | "
            f"Contradicting={len(buckets.get('contradicting') or [])} | "
            f"Unverified Social={len(buckets.get('unverified_social') or [])}",
        )
        for gap in (buckets.get("missing_information") or [])[:4]:
            doc.bullet(f"Gap: {gap}")

    doc.section("Audit Chain Integrity & Limitations")
    cstatus = str(chain.get("status") or ("intact" if chain.get("verified") else "not_chained"))
    doc.kv("SHA-256 Chain", f"{cstatus} ({chain.get('events_chained', 0)} chained events; tip {str(chain.get('tip_hash') or '')[:20]})")
    doc.kv("Pipeline Stages", ", ".join(meth.get("langgraph_stages_executed") or []) or "n/a")
    for ev in (meth.get("audit_trail") or [])[-10:]:
        doc.bullet(f"{str(ev.get('timestamp') or '')[:19]} | {ev.get('action') or ''} -- {str(ev.get('details') or '')[:140]}")
    doc.paragraph(
        "Limitations: Spread projection is a weighted heuristic over observed platform proxies. "
        "Origin tracing reflects earliest observed sighting in ingested material. Publication logs locally "
        "to Neo4j and transmits nothing externally. Non-Latin text is transliterated/replaced in WinAnsi PDF fonts.",
        size=8.0,
    )
    return doc.build()


def build_analytics_pdf_bytes(title: str, analytics_summary: str, overview: dict[str, Any] | None = None) -> bytes:
    """Build a concise PDF snapshot for Analytics AI (/ask) answers."""
    doc = _DocBuilder("TRUTHLENS ANALYTICS BRIEF", title[:90])
    m = (overview or {}).get("metrics") or {}
    if overview and m:
        doc.section("Verified Backend Snapshot")
        doc.kv("Claims in Window", overview.get("sample_size", 0))
        doc.kv("Total Stored Claims", overview.get("total_stored_claims", 0))
        doc.kv("High/Critical Flagged", m.get("flagged_high_critical", 0))
        doc.kv("Evidence Docs", m.get("indexed_evidence_docs", 0))
        doc.kv("Grounded Rate", f"{m.get('grounded_evidence_rate_pct', 0)}%")
    doc.section("Analytics Response")
    for para in (analytics_summary or "").split("\n"):
        if para.strip():
            doc.paragraph(para.strip())
    doc.section("Methodology Note")
    doc.paragraph(
        "All counts come strictly from Neo4j and ChromaDB via TruthLens's read-only analytics adapter. "
        "Observed counts are not population-adjusted rates."
    )
    return doc.build()
