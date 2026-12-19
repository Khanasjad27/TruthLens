"""Neo4j-backed Human Review Queue: live unclaimed news voting, journalist evidence, and admin report publishing."""

from __future__ import annotations

import hashlib
import json
import threading
import time
import urllib.parse
from datetime import datetime, timezone
from typing import Any

try:
    from graph.neo4j_client import (
        create_audit_event,
        driver as neo4j_driver,
        save_review,
        upsert_claim,
    )
    from ingestion.ingestion_manager import fetch_all_posts
except ImportError:  # pragma: no cover - when imported as backend.*
    from backend.graph.neo4j_client import (
        create_audit_event,
        driver as neo4j_driver,
        save_review,
        upsert_claim,
    )
    from backend.ingestion.ingestion_manager import fetch_all_posts


VALID_VOTES = {"claim", "authentic", "needs_review"}
VALID_STANCES = {"supports_authentic", "supports_claim", "context"}
VALID_VERDICTS = {"marked_claim", "marked_authentic"}

_LIVE_CACHE_TTL_SECONDS = 180
_live_sync_lock = threading.Lock()
_last_live_sync_at = 0.0


def _now() -> int:
    return int(time.time())


def _safe_url(raw: str | None) -> str:
    val = (raw or "").strip()
    if not val:
        return ""
    parsed = urllib.parse.urlparse(val)
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise ValueError("Source URL must start with http:// or https://.")
    return val[:1000]


def _news_id_for(headline: str, url: str = "") -> str:
    base = (url.strip().lower() or headline.strip().lower())
    digest = hashlib.sha256(base.encode("utf-8")).hexdigest()[:16]
    return f"unw_{digest}"


def _node_props(node: Any) -> dict[str, Any]:
    return dict(node) if node is not None else {}


def _sync_live_unclaimed_news(force: bool = False) -> int:
    """Pull recent unclaimed live headlines from configured RSS/News/YouTube feeds into :UnclaimedNews."""
    global _last_live_sync_at
    now = time.time()
    if not force and (now - _last_live_sync_at) < _LIVE_CACHE_TTL_SECONDS:
        return 0

    with _live_sync_lock:
        if not force and (time.time() - _last_live_sync_at) < _LIVE_CACHE_TTL_SECONDS:
            return 0
        try:
            posts = fetch_all_posts(
                include_news=True,
                include_youtube=True,
                include_rss=True,
                include_twitter=False,
                include_telegram=False,
                include_reddit=False,
                include_tiktok=False,
                max_per_source=8,
                max_total=18,
            )
        except Exception as exc:
            print(f"[review_queue] live feed fetch skipped: {exc}")
            _last_live_sync_at = time.time()
            return 0

        synced = 0
        now_int = _now()
        with neo4j_driver.session() as session:
            for post in posts or []:
                headline = str(post.get("text") or post.get("title") or "").strip()
                if len(headline) < 12:
                    continue
                if len(headline) > 420:
                    headline = headline[:417].rstrip() + "..."
                url_raw = str(post.get("url") or "").strip()
                try:
                    clean_url = _safe_url(url_raw) if url_raw else ""
                except ValueError:
                    clean_url = ""
                source = str(post.get("source") or post.get("author") or "Live Feed").strip()[:120]
                topic = str(post.get("topic") or post.get("language") or "Live News").strip()[:80]
                published_at = str(post.get("timestamp") or post.get("published_at") or "").strip()[:80]
                news_id = _news_id_for(headline, clean_url)
                session.run(
                    """
                    MERGE (n:UnclaimedNews {id: $id})
                    ON CREATE SET
                        n.headline = $headline,
                        n.topic = $topic,
                        n.source = $source,
                        n.url = $url,
                        n.published_at = $published_at,
                        n.status = 'unclaimed',
                        n.created_at = $now,
                        n.updated_at = $now
                    """,
                    id=news_id,
                    headline=headline,
                    topic=topic,
                    source=source,
                    url=clean_url,
                    published_at=published_at,
                    now=now_int,
                )
                synced += 1
        _last_live_sync_at = time.time()
        return synced


def create_unclaimed_news(
    headline: str,
    topic: str = "General",
    source: str = "Journalist Desk",
    url: str = "",
    published_at: str = "",
) -> dict[str, Any]:
    clean_headline = " ".join((headline or "").split()).strip()
    if len(clean_headline) < 6:
        raise ValueError("Headline or topic must be at least 6 characters.")
    clean_url = _safe_url(url) if url else ""
    clean_topic = (" ".join((topic or "").split()).strip() or "General")[:80]
    clean_source = (" ".join((source or "").split()).strip() or "Journalist Desk")[:120]
    news_id = _news_id_for(clean_headline, clean_url)
    now = _now()
    with neo4j_driver.session() as session:
        session.run(
            """
            MERGE (n:UnclaimedNews {id: $id})
            ON CREATE SET
                n.headline = $headline,
                n.topic = $topic,
                n.source = $source,
                n.url = $url,
                n.published_at = $published_at,
                n.status = 'unclaimed',
                n.created_at = $now,
                n.updated_at = $now
            """,
            id=news_id,
            headline=clean_headline,
            topic=clean_topic,
            source=clean_source,
            url=clean_url,
            published_at=published_at.strip()[:80],
            now=now,
        )
    item = get_news_item(news_id)
    if not item:
        raise ValueError("Could not persist unclaimed news item.")
    return item


def _serialize_news_record(
    news_props: dict[str, Any],
    votes_rows: list[dict[str, Any]],
    evidence_rows: list[dict[str, Any]],
    viewer_id: str | None = None,
) -> dict[str, Any]:
    counts = {"claim": 0, "authentic": 0, "needs_review": 0, "total": 0}
    viewer_vote = ""
    voters = []
    for vr in votes_rows:
        v = str(vr.get("vote") or "")
        if v not in VALID_VOTES:
            continue
        counts[v] += 1
        counts["total"] += 1
        uid = str(vr.get("user_id") or "")
        if viewer_id and uid == viewer_id:
            viewer_vote = v
        voters.append({
            "user_id": uid,
            "user_name": str(vr.get("user_name") or "Journalist"),
            "vote": v,
            "updated_at": int(vr.get("updated_at") or 0),
        })

    evidences = []
    for er in sorted(evidence_rows, key=lambda x: int(x.get("created_at") or 0), reverse=True):
        if not er.get("id"):
            continue
        evidences.append({
            "id": str(er.get("id") or ""),
            "news_id": str(news_props.get("id") or ""),
            "topic": str(er.get("topic") or news_props.get("topic") or ""),
            "summary": str(er.get("summary") or ""),
            "source_url": str(er.get("source_url") or ""),
            "stance": str(er.get("stance") or "context"),
            "author_id": str(er.get("author_id") or ""),
            "author_name": str(er.get("author_name") or "Journalist"),
            "author_badge": str(er.get("author_badge") or ""),
            "author_org": str(er.get("author_org") or ""),
            "created_at": int(er.get("created_at") or 0),
        })

    raw_sel = news_props.get("selected_evidence_ids")
    if isinstance(raw_sel, str):
        try:
            selected_evidence_ids = json.loads(raw_sel)
        except Exception:
            selected_evidence_ids = []
    elif isinstance(raw_sel, list):
        selected_evidence_ids = [str(x) for x in raw_sel]
    else:
        selected_evidence_ids = []

    admin_report = None
    if news_props.get("admin_verdict") or news_props.get("admin_report_title"):
        admin_report = {
            "verdict": str(news_props.get("admin_verdict") or news_props.get("status") or ""),
            "title": str(news_props.get("admin_report_title") or ""),
            "summary": str(news_props.get("admin_report_summary") or ""),
            "body": str(news_props.get("admin_report_body") or ""),
            "selected_evidence_ids": selected_evidence_ids,
            "reviewed_by": str(news_props.get("admin_reviewer") or "admin"),
            "reviewed_at": int(news_props.get("admin_reviewed_at") or 0),
        }

    return {
        "id": str(news_props.get("id") or ""),
        "headline": str(news_props.get("headline") or ""),
        "topic": str(news_props.get("topic") or "General"),
        "source": str(news_props.get("source") or ""),
        "url": str(news_props.get("url") or ""),
        "published_at": str(news_props.get("published_at") or ""),
        "status": str(news_props.get("status") or "unclaimed"),
        "created_at": int(news_props.get("created_at") or 0),
        "updated_at": int(news_props.get("updated_at") or 0),
        "vote_counts": counts,
        "viewer_vote": viewer_vote,
        "voters": voters,
        "evidence_count": len(evidences),
        "evidences": evidences,
        "admin_report": admin_report,
    }


def list_unclaimed_news(viewer_id: str | None = None, sync_live: bool = False) -> list[dict[str, Any]]:
    if sync_live:
        _sync_live_unclaimed_news(force=False)

    with neo4j_driver.session() as session:
        rows = session.run(
            """
            MATCH (n:UnclaimedNews)
            OPTIONAL MATCH (u)-[v:VOTED_NEWS]->(n)
            WHERE u IS NULL OR u:AppUser OR u:TelegramVoter
            WITH n,
                 collect(DISTINCT CASE WHEN v IS NULL THEN NULL ELSE {
                     user_id: u.id,
                     user_name: u.name,
                     vote: v.vote,
                     updated_at: v.updated_at
                 } END) AS raw_votes
            OPTIONAL MATCH (e:JournalistEvidence)-[:EVIDENCE_FOR]->(n)
            WITH n, raw_votes,
                 collect(DISTINCT CASE WHEN e IS NULL THEN NULL ELSE {
                     id: e.id,
                     topic: e.topic,
                     summary: e.summary,
                     source_url: e.source_url,
                     stance: e.stance,
                     author_id: e.author_id,
                     author_name: e.author_name,
                     author_badge: e.author_badge,
                     author_org: e.author_org,
                     created_at: e.created_at
                 } END) AS raw_evidences
            RETURN n, raw_votes, raw_evidences
            """
        )
        items = []
        for rec in rows:
            n_props = _node_props(rec["n"])
            votes = [v for v in (rec["raw_votes"] or []) if v is not None]
            evs = [e for e in (rec["raw_evidences"] or []) if e is not None]
            items.append(_serialize_news_record(n_props, votes, evs, viewer_id=viewer_id))

    # Sort unclaimed items first, then highest total votes, then highest evidence count, then newest
    items.sort(
        key=lambda item: (
            0 if item["status"] == "unclaimed" else 1,
            -item["vote_counts"]["total"],
            -item["evidence_count"],
            -item["created_at"],
        )
    )
    return items


def get_news_item(news_id: str, viewer_id: str | None = None) -> dict[str, Any] | None:
    with neo4j_driver.session() as session:
        rec = session.run(
            """
            MATCH (n:UnclaimedNews {id: $news_id})
            OPTIONAL MATCH (u)-[v:VOTED_NEWS]->(n)
            WHERE u IS NULL OR u:AppUser OR u:TelegramVoter
            WITH n,
                 collect(DISTINCT CASE WHEN v IS NULL THEN NULL ELSE {
                     user_id: u.id,
                     user_name: u.name,
                     vote: v.vote,
                     updated_at: v.updated_at
                 } END) AS raw_votes
            OPTIONAL MATCH (e:JournalistEvidence)-[:EVIDENCE_FOR]->(n)
            WITH n, raw_votes,
                 collect(DISTINCT CASE WHEN e IS NULL THEN NULL ELSE {
                     id: e.id,
                     topic: e.topic,
                     summary: e.summary,
                     source_url: e.source_url,
                     stance: e.stance,
                     author_id: e.author_id,
                     author_name: e.author_name,
                     author_badge: e.author_badge,
                     author_org: e.author_org,
                     created_at: e.created_at
                 } END) AS raw_evidences
            RETURN n, raw_votes, raw_evidences
            LIMIT 1
            """,
            news_id=news_id,
        ).single()
    if not rec:
        return None
    n_props = _node_props(rec["n"])
    votes = [v for v in (rec["raw_votes"] or []) if v is not None]
    evs = [e for e in (rec["raw_evidences"] or []) if e is not None]
    return _serialize_news_record(n_props, votes, evs, viewer_id=viewer_id)


def cast_vote(news_id: str, user_id: str, vote: str) -> dict[str, Any]:
    clean_vote = (vote or "").strip().lower()
    if clean_vote not in VALID_VOTES:
        raise ValueError("Invalid vote choice.")
    now = _now()
    with neo4j_driver.session() as session:
        exists = session.run("MATCH (n:UnclaimedNews {id: $news_id}) RETURN n LIMIT 1", news_id=news_id).single()
        if not exists:
            raise ValueError("Unclaimed news item not found.")
        session.run(
            """
            MATCH (u:AppUser {id: $user_id}), (n:UnclaimedNews {id: $news_id})
            MERGE (u)-[v:VOTED_NEWS]->(n)
            SET v.vote = $vote, v.updated_at = $now
            SET n.updated_at = $now
            """,
            user_id=user_id,
            news_id=news_id,
            vote=clean_vote,
            now=now,
        )
    updated = get_news_item(news_id, viewer_id=user_id)
    if not updated:
        raise ValueError("Unclaimed news item not found.")
    return updated


def submit_evidence(
    news_id: str,
    user: dict[str, Any],
    summary: str,
    source_url: str = "",
    stance: str = "context",
    topic: str = "",
) -> dict[str, Any]:
    clean_summary = " ".join((summary or "").split()).strip()
    if len(clean_summary) < 12:
        raise ValueError("Please provide at least 12 characters describing your evidence.")
    if len(clean_summary) > 3000:
        raise ValueError("Evidence text must be under 3000 characters.")
    clean_stance = (stance or "context").strip().lower()
    if clean_stance not in VALID_STANCES:
        raise ValueError("Invalid evidence stance.")
    clean_url = _safe_url(source_url) if source_url else ""
    clean_topic = (" ".join((topic or "").split()).strip())[:80]

    uid_part = str(user.get("id") or "")
    ev_id = f"jev_{hashlib.sha256(f'{news_id}:{uid_part}:{time.time_ns()}'.encode()).hexdigest()[:14]}"
    now = _now()
    author_badge = str(user.get("assigned_badge") or user.get("profession") or user.get("role") or "Journalist")
    with neo4j_driver.session() as session:
        exists = session.run(
            "MATCH (n:UnclaimedNews {id: $news_id}) RETURN n.headline AS headline, n.topic AS topic LIMIT 1",
            news_id=news_id,
        ).single()
        if not exists:
            raise ValueError("Unclaimed news item not found.")
        final_topic = clean_topic or str(exists["topic"] or "General")
        session.run(
            """
            MATCH (u:AppUser {id: $user_id}), (n:UnclaimedNews {id: $news_id})
            CREATE (e:JournalistEvidence {
                id: $ev_id,
                news_id: $news_id,
                topic: $topic,
                summary: $summary,
                source_url: $source_url,
                stance: $stance,
                author_id: $user_id,
                author_name: $author_name,
                author_badge: $author_badge,
                author_org: $author_org,
                created_at: $now
            })
            CREATE (u)-[:SUBMITTED_EVIDENCE]->(e)
            CREATE (e)-[:EVIDENCE_FOR]->(n)
            SET n.updated_at = $now
            """,
            user_id=user["id"],
            news_id=news_id,
            ev_id=ev_id,
            topic=final_topic,
            summary=clean_summary,
            source_url=clean_url,
            stance=clean_stance,
            author_name=str(user.get("name") or "Journalist"),
            author_badge=author_badge,
            author_org=str(user.get("organization") or ""),
            now=now,
        )
    updated = get_news_item(news_id, viewer_id=user["id"])
    if not updated:
        raise ValueError("Unclaimed news item not found.")
    return updated


def cast_telegram_vote(news_id: str, chat_id: str, voter_name: str, vote: str) -> dict[str, Any]:
    """Allow Telegram users to vote on unclaimed news items without requiring web login."""
    clean_vote = (vote or "").strip().lower()
    if clean_vote not in VALID_VOTES:
        raise ValueError("Invalid vote choice.")
    voter_id = f"tg:{str(chat_id).strip()}"
    display_name = (" ".join((voter_name or "").split()).strip() or "Telegram User")[:60]
    now = _now()
    with neo4j_driver.session() as session:
        exists = session.run("MATCH (n:UnclaimedNews {id: $news_id}) RETURN n LIMIT 1", news_id=news_id).single()
        if not exists:
            raise ValueError("Unclaimed news item not found.")
        session.run(
            """
            MERGE (u:TelegramVoter {id: $user_id})
            SET u.name = $user_name
            WITH u
            MATCH (n:UnclaimedNews {id: $news_id})
            MERGE (u)-[v:VOTED_NEWS]->(n)
            SET v.vote = $vote, v.updated_at = $now
            SET n.updated_at = $now
            """,
            user_id=voter_id,
            user_name=display_name,
            news_id=news_id,
            vote=clean_vote,
            now=now,
        )
    updated = get_news_item(news_id, viewer_id=voter_id)
    if not updated:
        raise ValueError("Unclaimed news item not found.")
    return updated


def submit_telegram_evidence(
    news_id: str,
    chat_id: str,
    author_name: str,
    summary: str,
    source_url: str = "",
    stance: str = "context",
    topic: str = "",
) -> dict[str, Any]:
    """Allow Telegram contributors to attach evidence on unclaimed news without web login."""
    clean_summary = " ".join((summary or "").split()).strip()
    if len(clean_summary) < 12:
        raise ValueError("Please provide at least 12 characters describing your evidence.")
    if len(clean_summary) > 3000:
        raise ValueError("Evidence text must be under 3000 characters.")
    clean_stance = (stance or "context").strip().lower()
    if clean_stance not in VALID_STANCES:
        raise ValueError("Invalid evidence stance.")
    clean_url = _safe_url(source_url) if source_url else ""
    clean_topic = (" ".join((topic or "").split()).strip())[:80]

    uid_part = f"tg:{str(chat_id).strip()}"
    display_name = (" ".join((author_name or "").split()).strip() or "Telegram Contributor")[:60]
    ev_id = f"jev_{hashlib.sha256(f'{news_id}:{uid_part}:{time.time_ns()}'.encode()).hexdigest()[:14]}"
    now = _now()
    with neo4j_driver.session() as session:
        exists = session.run(
            "MATCH (n:UnclaimedNews {id: $news_id}) RETURN n.headline AS headline, n.topic AS topic LIMIT 1",
            news_id=news_id,
        ).single()
        if not exists:
            raise ValueError("Unclaimed news item not found.")
        final_topic = clean_topic or str(exists["topic"] or "General")
        session.run(
            """
            MERGE (u:TelegramVoter {id: $user_id})
            SET u.name = $author_name
            WITH u
            MATCH (n:UnclaimedNews {id: $news_id})
            CREATE (e:JournalistEvidence {
                id: $ev_id,
                news_id: $news_id,
                topic: $topic,
                summary: $summary,
                source_url: $source_url,
                stance: $stance,
                author_id: $user_id,
                author_name: $author_name,
                author_badge: 'Telegram Contributor',
                author_org: 'Telegram Bot',
                created_at: $now
            })
            CREATE (u)-[:SUBMITTED_EVIDENCE]->(e)
            CREATE (e)-[:EVIDENCE_FOR]->(n)
            SET n.updated_at = $now
            """,
            user_id=uid_part,
            news_id=news_id,
            ev_id=ev_id,
            topic=final_topic,
            summary=clean_summary,
            source_url=clean_url,
            stance=clean_stance,
            author_name=display_name,
            now=now,
        )
    updated = get_news_item(news_id, viewer_id=uid_part)
    if not updated:
        raise ValueError("Unclaimed news item not found.")
    return updated


def build_report_draft(
    news_id: str,
    selected_evidence_ids: list[str],
    proposed_verdict: str = "marked_claim",
) -> dict[str, Any]:
    item = get_news_item(news_id)
    if not item:
        raise ValueError("Unclaimed news item not found.")

    selected_set = set(selected_evidence_ids or [])
    chosen = [e for e in item["evidences"] if e["id"] in selected_set] if selected_set else item["evidences"]
    if not chosen and item["evidences"]:
        chosen = item["evidences"]

    vc = item["vote_counts"]
    verdict_label = (
        "Verified Misinformation Claim"
        if proposed_verdict == "marked_claim"
        else "Verified Authentic News"
    )
    title = f"{verdict_label}: {item['headline'][:120]}"
    summary = (
        f"Admin consolidated {len(chosen)} journalist evidence submission(s) alongside "
        f"{vc['total']} professional vote(s) "
        f"({vc['claim']} flagged as claim, {vc['authentic']} voted authentic, "
        f"{vc['needs_review']} requested review)."
    )

    lines = [
        f"Headline: {item['headline']}",
        f"Topic: {item['topic']} | Source: {item['source'] or 'Unspecified'}",
        f"Classification: {verdict_label}",
        f"Professional Votes: {vc['total']} total ({vc['claim']} Claim, {vc['authentic']} Authentic, {vc['needs_review']} Needs Review)",
        "",
        "Selected Journalist Evidence:",
    ]
    if chosen:
        for idx, ev in enumerate(chosen, 1):
            stance_text = {
                "supports_authentic": "Supports Authenticity",
                "supports_claim": "Supports Misinformation Claim",
                "context": "Contextual Evidence",
            }.get(ev["stance"], ev["stance"])
            byline = f"{ev['author_name']} ({ev['author_badge']}" + (f", {ev['author_org']}" if ev["author_org"] else "") + ")"
            lines.append(f"{idx}. [{stance_text}] {ev['summary']}")
            lines.append(f"   Submitted by: {byline}")
            if ev["source_url"]:
                lines.append(f"   Source: {ev['source_url']}")
    else:
        lines.append("No journalist evidence entries were selected.")

    return {
        "news_id": news_id,
        "selected_evidence_ids": [e["id"] for e in chosen],
        "report_title": title,
        "report_summary": summary,
        "report_body": "\n".join(lines),
        "verdict": proposed_verdict if proposed_verdict in VALID_VERDICTS else "marked_claim",
    }


def finalize_news_report(
    news_id: str,
    verdict: str,
    selected_evidence_ids: list[str],
    report_title: str,
    report_summary: str,
    report_body: str,
    admin_username: str = "admin",
) -> dict[str, Any]:
    clean_verdict = (verdict or "").strip().lower()
    if clean_verdict not in VALID_VERDICTS:
        raise ValueError("Verdict must be 'marked_claim' or 'marked_authentic'.")
    clean_title = " ".join((report_title or "").split()).strip()
    clean_summary = " ".join((report_summary or "").split()).strip()
    clean_body = (report_body or "").strip()
    if len(clean_title) < 4 or len(clean_summary) < 8 or len(clean_body) < 12:
        raise ValueError("Report title, summary, and body are required before publishing.")

    item = get_news_item(news_id)
    if not item:
        raise ValueError("Unclaimed news item not found.")

    valid_ids = {e["id"] for e in item["evidences"]}
    kept_ids = [eid for eid in selected_evidence_ids if eid in valid_ids]
    now = _now()

    with neo4j_driver.session() as session:
        session.run(
            """
            MATCH (n:UnclaimedNews {id: $news_id})
            SET n.status = $verdict,
                n.admin_verdict = $verdict,
                n.admin_report_title = $title,
                n.admin_report_summary = $summary,
                n.admin_report_body = $body,
                n.selected_evidence_ids = $sel_ids,
                n.admin_reviewer = $admin_user,
                n.admin_reviewed_at = $now,
                n.updated_at = $now
            """,
            news_id=news_id,
            verdict=clean_verdict,
            title=clean_title,
            summary=clean_summary,
            body=clean_body,
            sel_ids=json.dumps(kept_ids),
            admin_user=admin_username,
            now=now,
        )

    # Promote marked claims cleanly into the Neo4j verified claim register without touching existing pipeline formulas
    if clean_verdict == "marked_claim":
        vc = item["vote_counts"]
        claim_text = item["headline"]
        upsert_claim(
            claim_text,
            {
                "id": item["id"],
                "category": "other",
                "language": "en",
                "source_platform": item["source"] or "journalist_review",
                "source_url": item["url"] or "",
                "detection_status": "verified_claim",
                "detector_confidence": min(0.99, 0.75 + 0.04 * vc["claim"]),
                "detector_severity": 7,
                "detector_reasoning": clean_summary,
                "counter_narrative": clean_body,
                "rag_sources_used": len(kept_ids),
                "rag_source_ids": json.dumps(kept_ids),
            },
        )
        save_review(claim_text, True)
        create_audit_event(
            claim_text,
            "admin_marked_claim",
            f"Admin '{admin_username}' marked news as verified claim using {len(kept_ids)} selected evidence report(s).",
        )

    updated = get_news_item(news_id)
    if not updated:
        raise ValueError("Unclaimed news item not found.")
    return updated
