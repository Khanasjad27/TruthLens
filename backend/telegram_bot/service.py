"""
Service layer bridging the TruthLens Telegram Bot to the real backend modules.

Every function calls the exact same Neo4j, ChromaDB, LangGraph, analytics,
translation, and ingestion functions that power the web portal. Nothing invents
scores, verdicts, citations, or counts.
"""

from __future__ import annotations

import base64
import json
import os
import re
import threading
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable

from agents.claim_detector import DetectorUnavailable, detect_claim
from agents.narrative_drafter import draft_narrative
from graph.neo4j_client import (
    claim_usage_by_evidence,
    create_audit_event,
    list_claims,
    save_review,
    upsert_claim,
)
from ingestion import evidence_fetcher
from ingestion.ingestion_manager import fetch_single_post
from ingestion.link_probe import probe_link
from language import CORE_LANGUAGES, PULL_ORDER, detect_language
import llm as groq_llm
from storage.vector_store import (
    SOURCE_USER,
    add_document,
    classify_domain,
    count_documents,
    list_documents,
)
from translate import LANGUAGE_NAMES as TRANSLATE_NAMES, translate_fields, translate_text
from voice import analytics_adapter as aa
from workflow.graph import _claim_id, misinformation_graph

_URL_RE = re.compile(r"https?://\S+", re.IGNORECASE)

# Runtime hooks injected from `main.py` at startup so Telegram shares the exact
# live `pull_job` / `_evidence_run` / `wait_for_seeding` singletons with FastAPI.
_HOOKS: dict[str, Callable[..., Any]] = {}
_HOOKS_LOCK = threading.Lock()


def register_runtime_hooks(**hooks: Callable[..., Any]) -> None:
    with _HOOKS_LOCK:
        _HOOKS.update({k: v for k, v in hooks.items() if callable(v)})


def _get_hook(name: str) -> Callable[..., Any] | None:
    with _HOOKS_LOCK:
        return _HOOKS.get(name)


def _extract_first_url(text: str) -> str:
    m = _URL_RE.search(text or "")
    if not m:
        return ""
    return m.group(0).rstrip(".,);]>\"'")


def _resolve_claim_text(claim_id_or_text: str) -> tuple[str, dict | None]:
    """Resolve `clm-xxxxxxxxxx` to its persisted Neo4j claim text."""
    target = (claim_id_or_text or "").strip()
    if not target:
        return "", None
    claims = list_claims(limit=300)
    low = target.lower()
    for c in claims:
        if (c.get("id") or "").lower() == low or (c.get("claim") or "").lower() == low:
            return str(c.get("claim") or c.get("original_text") or target), c
    return target, None


# ---------------------------------------------------------------- Dashboard / Overview

def fetch_dashboard_overview(time_period: str = "all") -> dict[str, Any]:
    try:
        data = aa.get_current_analytics(time_period=time_period, scope="global")
        data["db_reachable"] = True
        return data
    except Exception as exc:
        return {
            "db_reachable": False,
            "error": f"Database unreachable ({type(exc).__name__}): check Neo4j configuration.",
            "metrics": {},
            "top_claims": [],
        }


# ---------------------------------------------------------------- Claim Investigation & Quick Detect

def quick_detect_only(text: str) -> dict[str, Any]:
    """Run Stage 1 Claim Detector rubric without mutating Neo4j."""
    cleaned = (text or "").strip()
    if not cleaned:
        return {"ok": False, "error": "Please provide statement text to run Claim Detector."}
    try:
        res = detect_claim(cleaned[:2500])
        return {
            "ok": True,
            "claim": res.claim,
            "confidence": res.confidence,
            "is_misinformation": res.is_misinformation,
            "severity": res.severity,
            "status": res.status,
            "category": res.category,
            "rationale": res.rationale,
            "harm": res.harm,
            "techniques": res.techniques,
            "keywords": res.keywords,
        }
    except DetectorUnavailable as exc:
        return {"ok": False, "error": f"Claim Detector unavailable: {exc}"}
    except Exception as exc:
        return {"ok": False, "error": f"Detection failed ({type(exc).__name__}): {exc}"}


def investigate_text_or_url(
    raw_input: str,
    *,
    source_hint: str = "telegram_bot",
    author_hint: str = "",
) -> dict[str, Any]:
    """Run a user-supplied claim or URL through the full 4-agent LangGraph pipeline."""
    wait_fn = _get_hook("wait_for_seeding")
    if wait_fn:
        wait_fn()

    cleaned = (raw_input or "").strip()
    url = _extract_first_url(cleaned)
    non_url_text = _URL_RE.sub("", cleaned).strip() if url else cleaned

    link_info = None
    if url:
        link = probe_link(url)
        if not link.platform or "private or internal" in link.error:
            return {
                "ok": False,
                "error": link.error or "That URL cannot be safely probed.",
            }
        link_info = link.as_dict()
        claim_text = non_url_text or link.text
    else:
        claim_text = cleaned

    if not claim_text:
        err = link_info.get("error") if link_info else ""
        return {
            "ok": False,
            "error": (
                f"Could not extract text from that link ({err}). Please paste the claim text directly."
                if err
                else "Please provide the claim text or a valid public post URL."
            ),
        }

    if len(claim_text) > 2500:
        claim_text = claim_text[:2500]

    if link_info:
        post = fetch_single_post(
            claim_text,
            source=link_info.get("platform") or source_hint,
            url=link_info.get("url") or url,
            author=author_hint or link_info.get("author") or "",
            published_at=link_info.get("published_at") or "",
        )
        post["source"] = link_info.get("site_name") or link_info.get("platform") or source_hint
    else:
        post = fetch_single_post(claim_text, source=source_hint, author=author_hint)

    post["find_sightings"] = True

    state = {
        "text": post["text"],
        "post_source": post.get("source", ""),
        "platform": post.get("platform", "") or "telegram",
        "url": post.get("url", ""),
        "author": post.get("author", ""),
        "published_at": post.get("published_at", ""),
        "suspicion_score": float(post.get("suspicion_score", 0.0)),
        "language": post.get("language", ""),
        "find_sightings": True,
    }

    try:
        result = misinformation_graph.invoke(state)
    except DetectorUnavailable as exc:
        return {"ok": False, "error": f"AI Detector unavailable right now: {exc}"}
    except Exception as exc:
        return {"ok": False, "error": f"Pipeline failed ({type(exc).__name__}): {exc}"}

    aa.invalidate_analytics_cache()

    if result.get("detection_status") == "dropped":
        return {
            "ok": True,
            "dropped": True,
            "claim_tested": result.get("claim") or claim_text,
            "severity": result.get("severity", 1),
            "confidence": result.get("detection_confidence", 0.0),
            "rationale": result.get("detection_rationale") or "",
            "drop_code": result.get("detection_drop_code") or "",
            "drop_reason": result.get("detection_drop_reason") or "",
        }

    canonical = result.get("claim") or claim_text
    cid = _claim_id(canonical)
    detail = aa.get_investigation_details(cid)
    return {
        "ok": True,
        "dropped": False,
        "claim_id": cid,
        "detail": detail,
        "link": link_info,
    }


def list_filtered_claims(
    *,
    severity: str = "",
    domain: str = "",
    language: str = "",
    review_status: str = "",
    search_query: str = "",
    sort_by: str = "recent",
    limit: int = 200,
) -> dict[str, Any]:
    try:
        all_claims = list_claims(limit=limit)
    except Exception as exc:
        return {
            "error": f"Unable to query claims ({type(exc).__name__}): check Neo4j connectivity.",
            "claims": [],
            "total_all": 0,
        }

    out = list(all_claims)
    q = (search_query or "").strip().lower()
    if q:
        words = q.split()
        out = [
            c
            for c in out
            if all(
                w
                in " ".join(
                    str(c.get(f) or "")
                    for f in (
                        "id",
                        "claim",
                        "original_text",
                        "category",
                        "post_source",
                        "source",
                        "detection_keywords",
                        "detection_techniques",
                    )
                ).lower()
                for w in words
            )
        ]
    if severity:
        sev_l = severity.strip().lower()
        out = [c for c in out if aa.severity_band(c.get("severity")) == sev_l]
    if domain:
        dom_l = domain.strip().lower()
        out = [c for c in out if str(c.get("category") or "other").lower() == dom_l]
    if language:
        lang_l = language.strip().lower()
        if lang_l == "reg":
            out = [c for c in out if str(c.get("language") or "en").lower() != "en"]
        else:
            out = [c for c in out if str(c.get("language") or "en").lower() == lang_l]
    if review_status:
        rs = review_status.strip().lower()
        if rs == "pending":
            out = [c for c in out if not c.get("review_status")]
        else:
            out = [c for c in out if str(c.get("review_status") or "").lower() == rs]

    if sort_by == "oldest":
        out = list(reversed(out))
    elif sort_by == "severity":
        out.sort(key=lambda c: (int(c.get("severity") or 0), float(c.get("detection_confidence") or 0.0)), reverse=True)
    elif sort_by == "confidence":
        out.sort(key=lambda c: float(c.get("detection_confidence") or 0.0), reverse=True)

    return {"claims": out, "total_all": len(all_claims), "error": ""}


def get_claim_detail(claim_id_or_query: str) -> dict[str, Any]:
    try:
        return aa.get_investigation_details(claim_id_or_query)
    except Exception as exc:
        return {"data_available": False, "error": f"Lookup failed ({type(exc).__name__}): {exc}"}


def translate_claim_view(detail: dict[str, Any], target_lang: str) -> dict[str, str] | None:
    if not target_lang or target_lang == "en" or target_lang not in TRANSLATE_NAMES:
        return None
    brief = detail.get("brief") or {}
    det = detail.get("detector") or {}
    nar = detail.get("narrative") or {}
    payload: dict[str, str] = {}
    if brief.get("claim"):
        payload["claim"] = str(brief["claim"])
    if det.get("rationale"):
        payload["rationale"] = str(det["rationale"])
    if det.get("harm"):
        payload["harm"] = str(det["harm"])
    if nar.get("text") and nar.get("status") == "drafted":
        payload["rebuttal"] = str(nar["text"])
    if not payload:
        return None
    try:
        return translate_fields(payload, target_lang)
    except Exception:
        return None


# ---------------------------------------------------------------- HITL Edit, Review & Publish

def edit_claim_narrative(claim_id: str, edited_text: str) -> dict[str, Any]:
    cleaned = (edited_text or "").strip()
    if not cleaned:
        return {"ok": False, "error": "Edited counter-narrative text cannot be empty."}
    try:
        claim_text, node = _resolve_claim_text(claim_id)
        if not node:
            return {"ok": False, "error": "Claim not found."}
        if node.get("narrative_status") != "drafted":
            return {
                "ok": False,
                "error": "Cannot edit narrative when no grounded evidence draft exists yet. Index or refresh live evidence first.",
            }
        upsert_claim(
            claim_text,
            {
                "narrative": cleaned[:3000],
            },
        )
        create_audit_event(
            claim_text,
            "narrative_edited",
            "Human analyst edited counter-narrative text via TruthLens Telegram.",
        )
        aa.invalidate_analytics_cache()
        return {"ok": True, "claim_id": node.get("id") or claim_id}
    except Exception as exc:
        return {"ok": False, "error": f"Failed to save edit ({type(exc).__name__}): {exc}"}


def review_claim_decision(claim_id: str, approved: bool) -> dict[str, Any]:
    try:
        claim_text, node = _resolve_claim_text(claim_id)
        if not claim_text:
            return {"ok": False, "error": "Claim not found."}
        save_review(claim_text, approved)
        create_audit_event(
            claim_text,
            "review_approved" if approved else "review_rejected",
            "Human reviewer approved the claim via TruthLens Telegram"
            if approved
            else "Human reviewer rejected the claim via TruthLens Telegram",
        )
        aa.invalidate_analytics_cache()
        return {
            "ok": True,
            "claim_id": node.get("id") if node else claim_id,
            "status": "approved" if approved else "rejected",
        }
    except Exception as exc:
        return {"ok": False, "error": f"Could not save review ({type(exc).__name__}): {exc}"}


def publish_claim_correction(claim_id: str, channel: str = "telegram_internal_register") -> dict[str, Any]:
    try:
        claim_text, node = _resolve_claim_text(claim_id)
        if not node:
            return {"ok": False, "error": "Claim not found."}
        if node.get("narrative_status") != "drafted" or not (node.get("narrative") or "").strip():
            return {
                "ok": False,
                "error": "Cannot publish: no grounded counter-narrative exists for this claim yet.",
            }
        published_at = datetime.now(timezone.utc).isoformat()
        upsert_claim(
            claim_text,
            {
                "published_at": published_at,
                "published_channel": channel,
            },
        )
        create_audit_event(
            claim_text,
            "narrative_published",
            f"Counter-narrative released to '{channel}' via TruthLens Telegram. "
            "Recorded locally; no external submission was made.",
        )
        aa.invalidate_analytics_cache()
        return {
            "ok": True,
            "claim_id": node.get("id") or claim_id,
            "published_at": published_at,
            "channel": channel,
            "transmitted_externally": False,
        }
    except Exception as exc:
        return {"ok": False, "error": f"Publish failed ({type(exc).__name__}): {exc}"}


def refresh_claim_evidence_sync(claim_id: str) -> dict[str, Any]:
    hook = _get_hook("refresh_claim_evidence")
    try:
        claim_text, node = _resolve_claim_text(claim_id)
        if not node:
            return {"ok": False, "error": "Claim not found."}
        if hook:
            out = hook(node)
            aa.invalidate_analytics_cache()
            return {"ok": True, **out}

        original = node.get("original_text") or claim_text
        lang = node.get("language") or detect_language(original)
        found = evidence_fetcher.gather_live_evidence(
            claim_text,
            original,
            lang,
            exclude_urls={node.get("url", "")},
        )
        result = draft_narrative(claim_text, found.docs)
        used_ids = set(result.source_ids)
        used_live = [d for d in found.docs if d["id"] in used_ids]
        evidence_fetcher.store_live_evidence(used_live, domain=node.get("category") or "")
        upsert_claim(
            claim_text,
            {
                "narrative": result.narrative,
                "narrative_confidence": float(result.confidence),
                "narrative_status": result.status,
                "rag_sources": json.dumps(result.sources),
                "rag_source_ids": json.dumps(result.source_ids),
                "rag_source_count": len(result.sources),
                "rag_source_meta": json.dumps(result.source_meta),
                "evidence_live_count": len(used_live),
            },
        )
        create_audit_event(
            claim_text,
            "evidence_refreshed",
            f"{len(found.docs)} candidate document(s) fetched live via Telegram request; "
            f"status={result.status}",
        )
        aa.invalidate_analytics_cache()
        return {
            "ok": True,
            "claim_id": node.get("id") or claim_id,
            "live_found": len(found.docs),
            "drafted": result.status == "drafted",
            "sources": len(result.sources),
        }
    except Exception as exc:
        return {"ok": False, "error": f"Evidence refresh failed ({type(exc).__name__}): {exc}"}


# ---------------------------------------------------------------- Evidence Store

def fetch_evidence_store(
    *,
    limit: int = 300,
    source_filter: str = "",
    domain_filter: str = "",
    search_query: str = "",
) -> dict[str, Any]:
    docs = list_documents(limit=limit)
    try:
        usage = claim_usage_by_evidence()
    except Exception:
        usage = {}
    by_type: dict[str, int] = {}
    for d in docs:
        d["used_by"] = usage.get(d["id"], [])
        st = d.get("source_type") or "seed"
        by_type[st] = by_type.get(st, 0) + 1

    filtered = docs
    if source_filter:
        filtered = [d for d in filtered if (d.get("source_type") or "seed") == source_filter]
    if domain_filter:
        filtered = [d for d in filtered if (d.get("domain") or "other") == domain_filter]
    if search_query:
        words = search_query.strip().lower().split()
        filtered = [
            d
            for d in filtered
            if all(
                w in f"{d.get('text', '')} {d.get('publisher', '')} {d.get('domain', '')} {d.get('url', '')}".lower()
                for w in words
            )
        ]

    return {
        "count": count_documents(),
        "documents": filtered,
        "by_type": by_type,
    }


def add_user_evidence(raw_text: str) -> dict[str, Any]:
    cleaned = (raw_text or "").strip()
    if not cleaned:
        return {"ok": False, "error": "Please enter the verified fact-check statement."}
    url = _extract_first_url(cleaned)
    text_body = _URL_RE.sub("", cleaned).strip() if url else cleaned
    if not text_body:
        text_body = f"Verified fact-check reference: {url}"

    new_id = f"doc-{_claim_id(text_body)}"
    add_document(
        new_id,
        text_body,
        publisher="Added via Telegram",
        domain=classify_domain(text_body),
        source_type=SOURCE_USER,
        url=url,
        language=detect_language(text_body),
        fetched_at=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        origin="telegram",
    )
    aa.invalidate_analytics_cache()
    return {"ok": True, "id": new_id, "count": count_documents()}


def start_bulk_evidence_refresh() -> dict[str, Any]:
    hook = _get_hook("start_bulk_evidence_refresh")
    if hook:
        return hook()
    return {"started": False, "error": "Bulk refresh requires the FastAPI API process to be running."}


def evidence_refresh_status() -> dict[str, Any]:
    hook = _get_hook("evidence_refresh_status")
    if hook:
        return hook()
    return {"state": "idle", "total": 0, "done": 0, "found": 0, "drafted": 0, "failed": 0}


# ---------------------------------------------------------------- Pull Live Bridge

def pull_status_snapshot() -> dict[str, Any]:
    hook = _get_hook("pull_status")
    if hook:
        return hook()
    return {"state": "idle", "phase": "standalone mode", "kept": 0, "target": 0, "processed": 0, "failed": 0}


def pull_diagnostics_report() -> dict[str, Any]:
    hook = _get_hook("pull_report")
    if hook:
        return hook()
    return {"snapshot": pull_status_snapshot(), "drops": []}


def pull_languages_info() -> dict[str, Any]:
    hook = _get_hook("ingest_languages")
    if hook:
        return hook()
    return {"auto_next": list(CORE_LANGUAGES), "languages": [{"code": c} for c in PULL_ORDER]}


def start_pull_job(spec: str = "core") -> dict[str, Any]:
    hook = _get_hook("start_pull")
    if hook:
        return hook(spec)
    return {
        "started": False,
        "error": "Background pull runs through the FastAPI server (`uvicorn main:app`).",
    }


# ---------------------------------------------------------------- Methodology / Geo / Trends / Compare / Q&A

def fetch_system_methodology() -> dict[str, Any]:
    try:
        return aa.get_system_methodology_and_sources()
    except Exception as exc:
        return {
            "evidence_store": {"total_documents": count_documents()},
            "ingestion_sources": [],
            "llm_pipeline": groq_llm.llm_status(),
            "pipeline_architecture": [
                "1. Claim Detector (Groq LLM rubric, 1-10 severity, semantic dedup)",
                "2. Origin Tracer (Neo4j provenance graph)",
                "3. Spread Predictor (deterministic 5-feature risk model)",
                "4. Evidence Fetcher & Narrative Drafter (ChromaDB RAG + Truth Sandwich)",
                "5. Conditional Human-in-the-Loop Gate",
            ],
            "db_note": f"Graph DB unavailable: {type(exc).__name__}",
        }


def fetch_geo_analytics(region: str = "india") -> dict[str, Any]:
    try:
        return aa.get_geographic_analytics(region=region)
    except Exception as exc:
        return {"primary": {"region": region, "sample_size": 0, "denominator": 0, "error": str(exc)}}


def fetch_trend_analytics(time_period: str = "7d") -> dict[str, Any]:
    try:
        return aa.get_trend_analysis(time_period=time_period)
    except Exception as exc:
        return {"time_period": time_period, "total_in_window": 0, "buckets": [], "error": str(exc)}


def fetch_period_comparison(period_a: str = "7d", period_b: str = "previous_7d") -> dict[str, Any]:
    try:
        return aa.get_time_period_comparison(period_a=period_a, period_b=period_b, scope="global")
    except Exception as exc:
        return {"comparable": False, "error": str(exc)}


def answer_analytics_question(question: str, target_lang: str = "en") -> str:
    """
    Answer any natural-language analytics/platform question strictly from real
    backend adapter data (no hallucinated counts or claims).
    """
    q = (question or "").strip()
    low = q.lower()

    try:
        if any(k in low for k in ("method", "agent", "how does", "source", "architecture", "pipeline", "llm", "groq")):
            data = aa.get_system_methodology_and_sources()
            tool_used = "get_system_methodology_and_sources"
        elif any(k in low for k in ("compar", "vs", "versus", "last week", "previous")):
            data = aa.get_time_period_comparison(period_a="7d", period_b="previous_7d")
            tool_used = "get_time_period_comparison"
        elif any(k in low for k in ("trend", "7 day", "24h", "30 day", "spike", "velocity")):
            per = "24h" if "24" in low or "today" in low else ("30d" if "30" in low or "month" in low else "7d")
            data = aa.get_trend_analysis(time_period=per)
            tool_used = "get_trend_analysis"
        elif any(
            k in low
            for k in (
                "india", "maharashtra", "mumbai", "pune", "delhi", "karnataka", "bengaluru",
                "telangana", "hyderabad", "andhra", "gujarat", "tamil", "kerala", "bengal",
                "punjab", "bihar", "rajasthan", "region", "country", "state", "us", "uk",
            )
        ):
            reg = "india"
            for candidate in (
                "maharashtra", "mumbai", "pune", "delhi", "karnataka", "bengaluru",
                "telangana", "hyderabad", "andhra pradesh", "gujarat", "tamil nadu",
                "kerala", "west bengal", "punjab", "bihar", "rajasthan",
                "united states", "united kingdom",
            ):
                if candidate in low:
                    reg = candidate
                    break
            data = aa.get_geographic_analytics(region=reg)
            tool_used = "get_geographic_analytics"
        elif any(k in low for k in ("clm-", "origin", "spread")):
            m = re.search(r"(clm-[a-z0-9]+)", low)
            target = m.group(1) if m else q
            data = aa.get_investigation_details(target)
            tool_used = "get_investigation_details"
        else:
            data = aa.get_current_analytics(time_period="all", scope="global")
            tool_used = "get_current_analytics"
    except Exception as exc:
        return f"Unable to query live analytics right now ({type(exc).__name__}: {exc})."

    compact = json.dumps(data, ensure_ascii=False, default=str)
    if len(compact) > 6000:
        compact = compact[:6000] + "..."

    prompt = (
        "You are TruthLens Analytics Assistant replying inside Telegram.\n"
        "Answer the user's question concisely using ONLY the verified JSON data below.\n"
        "STRICT RULES:\n"
        "- Never invent, extrapolate, or guess any claim, count, URL, or region.\n"
        "- If `data_available` is false or counts are 0, state that honestly.\n"
        "- Cite exact numbers and claim IDs (`clm-...`) present in the JSON.\n"
        "- Plain text only (no markdown tables).\n\n"
        f"USER QUESTION: {q}\n"
        f"SOURCE TOOL: {tool_used}\n"
        f"VERIFIED DATA:\n{compact}\n"
    )
    answer = groq_llm.complete(prompt, temperature=0).strip()
    if not answer:
        if "metrics" in data:
            m = data["metrics"]
            answer = (
                f"[{tool_used}] Total claims: {data.get('sample_size', 0)}, "
                f"Flagged High/Critical: {m.get('flagged_high_critical', 0)}, "
                f"Evidence Docs: {m.get('indexed_evidence_docs', 0)}."
            )
        else:
            answer = f"[{tool_used}] Retrieved live system state successfully; open Dashboard or Geo Breakdown for details."

    if target_lang and target_lang != "en" and target_lang in TRANSLATE_NAMES:
        translated = translate_text(answer, target_lang)
        if translated:
            answer = f"{translated}\n\n(Machine translation into {TRANSLATE_NAMES[target_lang]})"
    return answer


# ---------------------------------------------------------------- Voice Note Transcription

def transcribe_telegram_voice(audio_bytes: bytes, mime_type: str = "audio/ogg") -> tuple[str, str]:
    """
    Transcribe a Telegram voice message cleanly via Gemini audio input when
    GEMINI_API_KEY is configured. Returns (transcript, error_message).
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip() or groq_llm.GEMINI_API_KEY
    if not api_key:
        return (
            "",
            "Voice note transcription requires GEMINI_API_KEY in backend/.env. "
            "Please send your claim or question as text or a link.",
        )

    model = os.getenv("GEMINI_MODEL", groq_llm.GEMINI_MODEL or "gemini-flash-lite-latest").strip()
    b64 = base64.b64encode(audio_bytes).decode("ascii")
    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": (
                            "Transcribe this audio recording verbatim in its original spoken language. "
                            "Return ONLY the exact transcript text with no commentary or assumptions. "
                            "If the audio is silent or unintelligible, return EMPTY."
                        )
                    },
                    {"inlineData": {"mimeType": mime_type, "data": b64}},
                ],
            }
        ],
        "generationConfig": {"temperature": 0},
    }
    req = urllib.request.Request(
        groq_llm._GEMINI_URL.format(model=model),
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            out = json.loads(resp.read().decode("utf-8"))
        parts = out["candidates"][0]["content"]["parts"]
        text = "".join(p.get("text", "") for p in parts).strip()
        if not text or text.upper() == "EMPTY":
            return "", "Could not detect speech in the voice message. Please try again or type text."
        return text, ""
    except Exception as exc:
        return "", f"Voice transcription failed ({type(exc).__name__}). Please send text instead."
