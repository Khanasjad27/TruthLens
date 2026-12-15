"""
Durable SQLite persistence and read-only Neo4j formal-verification bridge
for the Live Investigation Intelligence Engine.

Creates and manages only independent tables (`live_investigation.db`) so
existing Neo4j relationships, ChromaDB collections, and audit chains remain
completely untouched.
"""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import threading
import uuid
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from typing import Any


DEFAULT_DB_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "live_investigation.db",
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def _json_loads(raw: str | None, default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _hash_text(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8", errors="ignore")).hexdigest()[:24]


class InvestigationStore:
    """Thread-safe SQLite store for Live Investigation sessions, findings, timeline, events, and chat."""

    def __init__(self, db_path: str | None = None):
        self.db_path = db_path or os.getenv("LIVE_INVESTIGATION_DB_PATH") or DEFAULT_DB_PATH
        self._lock = threading.RLock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        parent = os.path.dirname(os.path.abspath(self.db_path))
        if parent:
            os.makedirs(parent, exist_ok=True)
        conn = sqlite3.connect(self.db_path, timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        return conn

    @contextmanager
    def _tx(self):
        with self._lock, closing(self._connect()) as conn:
            with conn:
                yield conn

    def _init_schema(self) -> None:
        with self._tx() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS investigation_sessions (
                    session_id TEXT PRIMARY KEY,
                    claim_id TEXT,
                    headline TEXT NOT NULL,
                    original_text TEXT NOT NULL,
                    publisher TEXT DEFAULT '',
                    source_url TEXT DEFAULT '',
                    published_at TEXT DEFAULT '',
                    started_at TEXT NOT NULL,
                    last_updated_at TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'initializing',
                    monitoring_enabled INTEGER NOT NULL DEFAULT 1,
                    extracted_claims_json TEXT DEFAULT '[]',
                    entities_json TEXT DEFAULT '[]',
                    locations_json TEXT DEFAULT '[]',
                    keywords_json TEXT DEFAULT '[]',
                    queries_json TEXT DEFAULT '[]',
                    formal_status_json TEXT DEFAULT '{}',
                    evidence_buckets_json TEXT DEFAULT '{}',
                    sources_status_json TEXT DEFAULT '[]',
                    error_message TEXT DEFAULT ''
                );

                CREATE INDEX IF NOT EXISTS idx_li_sessions_claim_id
                    ON investigation_sessions(claim_id);

                CREATE TABLE IF NOT EXISTS investigation_findings (
                    finding_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    canonical_hash TEXT NOT NULL,
                    headline TEXT NOT NULL,
                    publisher TEXT DEFAULT '',
                    author TEXT DEFAULT '',
                    published_at TEXT DEFAULT '',
                    discovered_at TEXT NOT NULL,
                    summary TEXT DEFAULT '',
                    url TEXT DEFAULT '',
                    source_category TEXT NOT NULL DEFAULT 'other',
                    verification_classification TEXT NOT NULL DEFAULT 'supporting',
                    stance TEXT NOT NULL DEFAULT 'neutral',
                    connector_id TEXT NOT NULL DEFAULT '',
                    syndication_group TEXT DEFAULT '',
                    is_syndicated INTEGER NOT NULL DEFAULT 0,
                    relevance_score REAL NOT NULL DEFAULT 0.0,
                    UNIQUE(session_id, canonical_hash)
                );

                CREATE INDEX IF NOT EXISTS idx_li_findings_session
                    ON investigation_findings(session_id, discovered_at DESC);

                CREATE TABLE IF NOT EXISTS investigation_timeline (
                    event_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    title TEXT NOT NULL,
                    detail TEXT DEFAULT '',
                    timestamp TEXT NOT NULL,
                    source_ref TEXT DEFAULT '',
                    dedup_key TEXT DEFAULT ''
                );

                CREATE INDEX IF NOT EXISTS idx_li_timeline_session
                    ON investigation_timeline(session_id, timestamp ASC);

                CREATE TABLE IF NOT EXISTS investigation_stream_events (
                    seq INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_li_stream_session_seq
                    ON investigation_stream_events(session_id, seq);

                CREATE TABLE IF NOT EXISTS investigation_notifications (
                    notif_key TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    body TEXT NOT NULL,
                    severity TEXT NOT NULL DEFAULT 'info',
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (session_id, notif_key)
                );

                CREATE TABLE IF NOT EXISTS investigation_chat (
                    msg_id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    citations_json TEXT DEFAULT '[]',
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_li_chat_session
                    ON investigation_chat(session_id, created_at ASC);
                """
            )

    def find_session_by_claim_or_headline(
        self, claim_id: str | None = None, headline: str | None = None
    ) -> dict[str, Any] | None:
        with self._tx() as conn:
            row = None
            if claim_id:
                row = conn.execute(
                    """
                    SELECT * FROM investigation_sessions
                    WHERE claim_id = ?
                    ORDER BY started_at DESC
                    LIMIT 1
                    """,
                    (claim_id,),
                ).fetchone()
            if row is None and headline:
                row = conn.execute(
                    """
                    SELECT * FROM investigation_sessions
                    WHERE lower(headline) = lower(?)
                    ORDER BY started_at DESC
                    LIMIT 1
                    """,
                    (headline.strip(),),
                ).fetchone()
            return self._session_row_to_dict(row) if row else None

    def create_session(
        self,
        *,
        claim_id: str | None,
        headline: str,
        original_text: str,
        publisher: str = "",
        source_url: str = "",
        published_at: str = "",
    ) -> dict[str, Any]:
        now = utc_now_iso()
        session_id = f"inv-{uuid.uuid4().hex[:12]}"
        with self._tx() as conn:
            conn.execute(
                """
                INSERT INTO investigation_sessions (
                    session_id, claim_id, headline, original_text, publisher,
                    source_url, published_at, started_at, last_updated_at, status,
                    monitoring_enabled
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'initializing', 1)
                """,
                (
                    session_id,
                    claim_id or "",
                    headline.strip() or original_text[:180],
                    original_text.strip() or headline.strip(),
                    publisher.strip(),
                    source_url.strip(),
                    published_at.strip(),
                    now,
                    now,
                ),
            )
        return self.get_session_raw(session_id)  # type: ignore[return-value]

    def update_session(self, session_id: str, **fields: Any) -> None:
        allowed_json = {
            "extracted_claims": "extracted_claims_json",
            "entities": "entities_json",
            "locations": "locations_json",
            "keywords": "keywords_json",
            "queries": "queries_json",
            "formal_status": "formal_status_json",
            "evidence_buckets": "evidence_buckets_json",
            "sources_status": "sources_status_json",
        }
        allowed_scalar = {
            "status",
            "monitoring_enabled",
            "last_updated_at",
            "error_message",
            "claim_id",
            "headline",
            "publisher",
            "source_url",
            "published_at",
        }
        sets: list[str] = []
        params: list[Any] = []
        for k, v in fields.items():
            if k in allowed_json:
                sets.append(f"{allowed_json[k]} = ?")
                params.append(_json_dumps(v))
            elif k in allowed_scalar:
                sets.append(f"{k} = ?")
                params.append(int(bool(v)) if k == "monitoring_enabled" else v)
        if "last_updated_at" not in fields:
            sets.append("last_updated_at = ?")
            params.append(utc_now_iso())
        if not sets:
            return
        params.append(session_id)
        with self._tx() as conn:
            conn.execute(
                f"UPDATE investigation_sessions SET {', '.join(sets)} WHERE session_id = ?",
                tuple(params),
            )

    def get_session_raw(self, session_id: str) -> dict[str, Any] | None:
        with self._tx() as conn:
            row = conn.execute(
                "SELECT * FROM investigation_sessions WHERE session_id = ?",
                (session_id,),
            ).fetchone()
            return self._session_row_to_dict(row) if row else None

    def list_monitoring_sessions(self, limit: int = 12) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT * FROM investigation_sessions
                WHERE monitoring_enabled = 1 AND status != 'error'
                ORDER BY last_updated_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
            return [self._session_row_to_dict(r) for r in rows]

    def upsert_findings(self, session_id: str, findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Insert newly discovered findings; returns only the newly inserted items."""
        inserted: list[dict[str, Any]] = []
        if not findings:
            return inserted
        with self._tx() as conn:
            for item in findings:
                canonical_hash = str(item.get("canonical_hash") or "").strip()
                if not canonical_hash:
                    canonical_hash = _hash_text(
                        f"{item.get('url', '')}|{item.get('headline', '')}".lower()
                    )
                existing = conn.execute(
                    """
                    SELECT finding_id, syndication_group, is_syndicated
                    FROM investigation_findings
                    WHERE session_id = ? AND canonical_hash = ?
                    """,
                    (session_id, canonical_hash),
                ).fetchone()
                if existing:
                    # Update syndication annotation if newly grouped
                    if item.get("syndication_group") and existing["syndication_group"] != item.get("syndication_group"):
                        conn.execute(
                            """
                            UPDATE investigation_findings
                            SET syndication_group = ?, is_syndicated = ?
                            WHERE finding_id = ?
                            """,
                            (
                                item.get("syndication_group", ""),
                                1 if item.get("is_syndicated") else 0,
                                existing["finding_id"],
                            ),
                        )
                    continue
                fid = item.get("finding_id") or f"fnd-{uuid.uuid4().hex[:12]}"
                discovered_at = item.get("discovered_at") or utc_now_iso()
                record = {
                    "finding_id": fid,
                    "session_id": session_id,
                    "canonical_hash": canonical_hash,
                    "headline": str(item.get("headline") or "Untitled update").strip()[:400],
                    "publisher": str(item.get("publisher") or "Unknown source").strip()[:120],
                    "author": str(item.get("author") or "").strip()[:120],
                    "published_at": str(item.get("published_at") or "").strip(),
                    "discovered_at": discovered_at,
                    "summary": str(item.get("summary") or "").strip()[:900],
                    "url": str(item.get("url") or "").strip(),
                    "source_category": str(item.get("source_category") or "other"),
                    "verification_classification": str(
                        item.get("verification_classification") or "supporting"
                    ),
                    "stance": str(item.get("stance") or "neutral"),
                    "connector_id": str(item.get("connector_id") or ""),
                    "syndication_group": str(item.get("syndication_group") or ""),
                    "is_syndicated": bool(item.get("is_syndicated", False)),
                    "relevance_score": float(item.get("relevance_score") or 0.0),
                }
                conn.execute(
                    """
                    INSERT INTO investigation_findings (
                        finding_id, session_id, canonical_hash, headline, publisher, author,
                        published_at, discovered_at, summary, url, source_category,
                        verification_classification, stance, connector_id, syndication_group,
                        is_syndicated, relevance_score
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        record["finding_id"],
                        record["session_id"],
                        record["canonical_hash"],
                        record["headline"],
                        record["publisher"],
                        record["author"],
                        record["published_at"],
                        record["discovered_at"],
                        record["summary"],
                        record["url"],
                        record["source_category"],
                        record["verification_classification"],
                        record["stance"],
                        record["connector_id"],
                        record["syndication_group"],
                        1 if record["is_syndicated"] else 0,
                        record["relevance_score"],
                    ),
                )
                inserted.append(record)
        return inserted

    def delete_findings(self, session_id: str, finding_ids: list[str]) -> int:
        if not finding_ids:
            return 0
        with self._tx() as conn:
            placeholders = ",".join("?" for _ in finding_ids)
            cur = conn.execute(
                f"DELETE FROM investigation_findings WHERE session_id = ? AND finding_id IN ({placeholders})",
                (session_id, *finding_ids),
            )
            return int(cur.rowcount or 0)

    def clear_notifications(self, session_id: str) -> None:
        with self._tx() as conn:
            conn.execute("DELETE FROM investigation_notifications WHERE session_id = ?", (session_id,))

    def list_findings(self, session_id: str) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT * FROM investigation_findings
                WHERE session_id = ?
                ORDER BY discovered_at DESC, rowid DESC
                """,
                (session_id,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["is_syndicated"] = bool(d.get("is_syndicated"))
                out.append(d)
            return out

    def add_timeline_event(
        self,
        session_id: str,
        *,
        event_type: str,
        title: str,
        detail: str = "",
        source_ref: str = "",
        dedup_key: str = "",
    ) -> dict[str, Any] | None:
        with self._tx() as conn:
            if dedup_key:
                existing = conn.execute(
                    "SELECT event_id FROM investigation_timeline WHERE session_id = ? AND dedup_key = ?",
                    (session_id, dedup_key),
                ).fetchone()
                if existing:
                    return None
            ev = {
                "event_id": f"evt-{uuid.uuid4().hex[:10]}",
                "session_id": session_id,
                "event_type": event_type,
                "title": title[:220],
                "detail": detail[:600],
                "timestamp": utc_now_iso(),
                "source_ref": source_ref[:300],
                "dedup_key": dedup_key,
            }
            conn.execute(
                """
                INSERT INTO investigation_timeline (
                    event_id, session_id, event_type, title, detail, timestamp, source_ref, dedup_key
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev["event_id"],
                    ev["session_id"],
                    ev["event_type"],
                    ev["title"],
                    ev["detail"],
                    ev["timestamp"],
                    ev["source_ref"],
                    ev["dedup_key"],
                ),
            )
            return ev

    def list_timeline(self, session_id: str) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT event_id, session_id, event_type, title, detail, timestamp, source_ref
                FROM investigation_timeline
                WHERE session_id = ?
                ORDER BY timestamp ASC, rowid ASC
                """,
                (session_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def add_notification_once(
        self,
        session_id: str,
        *,
        notif_key: str,
        title: str,
        body: str,
        severity: str = "info",
    ) -> dict[str, Any] | None:
        now = utc_now_iso()
        with self._tx() as conn:
            existing = conn.execute(
                "SELECT notif_key FROM investigation_notifications WHERE session_id = ? AND notif_key = ?",
                (session_id, notif_key),
            ).fetchone()
            if existing:
                return None
            conn.execute(
                """
                INSERT INTO investigation_notifications (notif_key, session_id, title, body, severity, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (notif_key, session_id, title[:180], body[:500], severity, now),
            )
            return {
                "notif_key": notif_key,
                "session_id": session_id,
                "title": title[:180],
                "body": body[:500],
                "severity": severity,
                "created_at": now,
            }

    def list_notifications(self, session_id: str) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT notif_key, session_id, title, body, severity, created_at
                FROM investigation_notifications
                WHERE session_id = ?
                ORDER BY created_at DESC
                LIMIT 30
                """,
                (session_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def append_chat_message(
        self,
        session_id: str,
        *,
        role: str,
        content: str,
        citations: list[dict[str, str]] | None = None,
    ) -> dict[str, Any]:
        msg = {
            "msg_id": f"msg-{uuid.uuid4().hex[:10]}",
            "session_id": session_id,
            "role": role,
            "content": content,
            "citations": citations or [],
            "created_at": utc_now_iso(),
        }
        with self._tx() as conn:
            conn.execute(
                """
                INSERT INTO investigation_chat (msg_id, session_id, role, content, citations_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    msg["msg_id"],
                    msg["session_id"],
                    msg["role"],
                    msg["content"],
                    _json_dumps(msg["citations"]),
                    msg["created_at"],
                ),
            )
        return msg

    def list_chat_messages(self, session_id: str) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT msg_id, session_id, role, content, citations_json, created_at
                FROM investigation_chat
                WHERE session_id = ?
                ORDER BY created_at ASC, rowid ASC
                """,
                (session_id,),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                d["citations"] = _json_loads(d.pop("citations_json", "[]"), [])
                out.append(d)
            return out

    def append_stream_event(self, session_id: str, event_type: str, payload: dict[str, Any]) -> int:
        now = utc_now_iso()
        with self._tx() as conn:
            cur = conn.execute(
                """
                INSERT INTO investigation_stream_events (session_id, event_type, payload_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (session_id, event_type, _json_dumps(payload), now),
            )
            return int(cur.lastrowid or 0)

    def get_stream_events_after(self, session_id: str, after_seq: int = 0) -> list[dict[str, Any]]:
        with self._tx() as conn:
            rows = conn.execute(
                """
                SELECT seq, event_type, payload_json, created_at
                FROM investigation_stream_events
                WHERE session_id = ? AND seq > ?
                ORDER BY seq ASC
                LIMIT 200
                """,
                (session_id, int(after_seq)),
            ).fetchall()
            out = []
            for r in rows:
                out.append(
                    {
                        "seq": r["seq"],
                        "event_type": r["event_type"],
                        "payload": _json_loads(r["payload_json"], {}),
                        "created_at": r["created_at"],
                    }
                )
            return out

    def get_full_session(self, session_id: str) -> dict[str, Any] | None:
        base = self.get_session_raw(session_id)
        if not base:
            return None
        base["findings"] = self.list_findings(session_id)
        base["timeline"] = self.list_timeline(session_id)
        base["notifications"] = self.list_notifications(session_id)
        base["chat_history"] = self.list_chat_messages(session_id)
        return base

    def _session_row_to_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        d = dict(row)
        return {
            "session_id": d["session_id"],
            "claim_id": d.get("claim_id") or "",
            "headline": d["headline"],
            "original_text": d["original_text"],
            "publisher": d.get("publisher") or "",
            "source_url": d.get("source_url") or "",
            "published_at": d.get("published_at") or "",
            "started_at": d["started_at"],
            "last_updated_at": d["last_updated_at"],
            "status": d["status"],
            "monitoring_enabled": bool(d.get("monitoring_enabled", 1)),
            "extracted_claims": _json_loads(d.get("extracted_claims_json"), []),
            "entities": _json_loads(d.get("entities_json"), []),
            "locations": _json_loads(d.get("locations_json"), []),
            "keywords": _json_loads(d.get("keywords_json"), []),
            "queries": _json_loads(d.get("queries_json"), []),
            "formal_status": _json_loads(d.get("formal_status_json"), {}),
            "evidence_buckets": _json_loads(d.get("evidence_buckets_json"), {}),
            "sources_status": _json_loads(d.get("sources_status_json"), []),
            "error_message": d.get("error_message") or "",
        }


def read_formal_verification_status(claim_id: str, headline: str = "") -> dict[str, Any]:
    """
    Strictly read-only lookup of existing Neo4j formal pipeline state for a claim.
    Never waits for a fixed 7-day timer; immediately reflects whatever stage or verdict
    the existing LangGraph + HITL pipeline has produced.
    """
    if not claim_id and not headline:
        return {"available": False, "completed": False, "stage": "unlinked"}
    try:
        from graph.neo4j_client import list_claims

        claims = list_claims(limit=250)
        match = None
        cid_clean = (claim_id or "").strip()
        head_clean = (headline or "").strip().lower()
        for c in claims:
            if cid_clean and str(c.get("id") or "") == cid_clean:
                match = c
                break
            if head_clean and str(c.get("text") or "").strip().lower() == head_clean:
                match = c
                break
        if not match:
            return {
                "available": False,
                "completed": False,
                "stage": "preliminary_unverified",
                "review_status": "not_queued",
                "is_preliminary": True,
            }

        review_status = str(match.get("review_status") or "pending_review")
        narrative = str(match.get("narrative") or "").strip()
        is_misinfo = match.get("is_misinformation")
        confidence = match.get("confidence")
        severity = match.get("severity")
        risk_score = match.get("risk_score")
        origin_status = str(match.get("origin_status") or "")
        predicted_reach = match.get("predicted_reach")
        completed = bool(narrative) or review_status in ("approved", "rejected")

        return {
            "available": True,
            "completed": completed,
            "is_preliminary": not completed,
            "claim_id": match.get("id") or cid_clean,
            "canonical_claim": match.get("text") or headline,
            "is_misinformation": is_misinfo,
            "severity": severity,
            "confidence": confidence,
            "origin_status": origin_status,
            "risk_score": risk_score,
            "predicted_reach": predicted_reach,
            "narrative": narrative,
            "review_status": review_status,
            "review_approved": match.get("review_approved"),
            "audit_count": len(match.get("audit_trail") or []),
            "updated_at": match.get("updated_at") or match.get("created_at") or "",
        }
    except Exception as e:
        return {
            "available": False,
            "completed": False,
            "is_preliminary": True,
            "error": f"Neo4j read unavailable: {type(e).__name__}",
        }
