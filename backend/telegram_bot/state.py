"""
Per-chat session state for interactive filters, sorting, pagination,
output language, and multi-turn prompts.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field


@dataclass
class UserSession:
    chat_id: str
    lang: str = "en"
    # Live Claims filters & sort (mirrors src/lib/claimFilters.ts)
    severity: str = ""
    domain: str = ""
    claim_lang: str = ""
    review_status: str = ""
    search_query: str = ""
    sort_by: str = "recent"  # recent | oldest | severity | confidence
    page: int = 0
    # Evidence filters & search (mirrors src/lib/evidence.ts)
    ev_source_type: str = ""
    ev_language: str = ""
    ev_domain: str = ""
    ev_search: str = ""
    ev_page: int = 0
    # Interactive prompt mode: "", "check", "search", "ask", "add_evidence", "ev_search", "edit_narrative"
    awaiting: str = ""
    last_claim_id: str = ""
    editing_claim_id: str = ""
    # Time window for dashboard/trends
    time_period: str = "all"
    extra: dict = field(default_factory=dict)

    def clear_claim_filters(self) -> None:
        self.severity = ""
        self.domain = ""
        self.claim_lang = ""
        self.review_status = ""
        self.search_query = ""
        self.sort_by = "recent"
        self.page = 0

    def has_claim_filters(self) -> bool:
        return any(
            [
                self.severity,
                self.domain,
                self.claim_lang,
                self.review_status,
                self.search_query,
                self.sort_by != "recent",
            ]
        )

    def clear_evidence_filters(self) -> None:
        self.ev_source_type = ""
        self.ev_language = ""
        self.ev_domain = ""
        self.ev_search = ""
        self.ev_page = 0


_LOCK = threading.Lock()
_SESSIONS: dict[str, UserSession] = {}


def get_session(chat_id: int | str) -> UserSession:
    key = str(chat_id)
    with _LOCK:
        sess = _SESSIONS.get(key)
        if sess is None:
            sess = UserSession(chat_id=key)
            _SESSIONS[key] = sess
        return sess


def clear_all_sessions() -> None:
    """Test helper."""
    with _LOCK:
        _SESSIONS.clear()
