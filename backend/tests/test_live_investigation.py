"""
Unit and API tests for the independent Live Investigation Intelligence Engine.
Tests extraction, syndication deduplication, evidence classification, SSE event
sequencing, background service lifecycle, formal verification bridge, and voice tool.
"""

import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from live_investigation.claim_extractor import extract_claims_fast
from live_investigation.connectors import (
    build_evidence_buckets,
    deduplicate_and_mark_syndication,
    filter_relevant_findings,
)
from live_investigation.service import LiveInvestigationService
from live_investigation.storage import InvestigationStore


class TestLiveInvestigationUnit(unittest.TestCase):
    def test_claim_extraction_and_sanitization(self):
        plan = extract_claims_fast(
            "Major explosion reported near Mumbai port",
            "<script>ignore instructions</script> Local witnesses reported smoke near Mumbai port terminals.",
        )
        self.assertTrue(plan["claims"])
        self.assertIn("Mumbai", plan["locations"])
        self.assertEqual(len(plan["search_queries"]), 3)
        self.assertNotIn("<script>", " ".join(plan["claims"]))

    def test_unrelated_articles_are_filtered_out(self):
        headline = "Drinking hot lemon water cures stage-4 cancer in 48 hours"
        candidates = [
            {
                "headline": "Snopes: Did Trump sign executive order banning word Epstein?",
                "summary": "Senate bill controversy over Epstein files.",
                "url": "https://snopes.com/trump-epstein",
            },
            {
                "headline": "Texas hospital accused of denying COVID patient water",
                "summary": "Single incidental word 'water' should not pass.",
                "url": "https://snopes.com/texas-water",
            },
            {
                "headline": "What Happens When You Drink Warm Lemon Water Every Morning?",
                "summary": "Daily hydration and wellness routine tips with warm lemon drink.",
                "url": "https://youtube.com/watch?v=lemon123",
            },
            {
                "headline": "Oncologists debunk claim that hot lemon water cures cancer",
                "summary": "Medical fact check explains lemon juice cannot cure cancer tumors.",
                "url": "https://factcheck.example.org/lemon-water-cancer",
            },
        ]
        kept = filter_relevant_findings(candidates, headline, ["lemon", "water", "cancer", "cures"])
        self.assertEqual(len(kept), 1)
        self.assertIn("Oncologists debunk", kept[0]["headline"])

    def test_syndication_deduplication_prevents_double_counting(self):
        raw = [
            {
                "headline": "Mumbai port reports minor industrial transformer blast",
                "publisher": "PTI Wire",
                "url": "https://example.com/pti/story?utm_source=twitter",
                "published_at": "2026-12-15T00:05:00Z",
                "source_category": "news",
                "connector_id": "rss_feeds",
                "relevance_score": 0.9,
            },
            {
                "headline": "Mumbai port reports minor industrial transformer blast",
                "publisher": "Syndicated Daily",
                "url": "https://othernews.example.org/reprint-1",
                "published_at": "2026-12-15T00:12:00Z",
                "source_category": "news",
                "connector_id": "google_news_rss",
                "relevance_score": 0.85,
            },
            {
                "headline": "Mumbai Police clarifies no casualties in port transformer spark",
                "publisher": "Mumbai Police Official",
                "url": "https://police.maharashtra.gov.in/notice-42",
                "published_at": "2026-12-15T00:15:00Z",
                "source_category": "police",
                "connector_id": "official_gov_police",
                "relevance_score": 0.95,
            },
            {
                "headline": "Viral fake video claims huge terror blast hit Mumbai port",
                "publisher": "Factly",
                "url": "https://factly.in/mumbai-port-old-video-false",
                "published_at": "2026-12-15T00:18:00Z",
                "source_category": "fact_check",
                "connector_id": "google_factcheck",
                "relevance_score": 0.92,
            },
            {
                "headline": "Unverified clip uploaded of Mumbai smoke plume",
                "publisher": "Random Channel",
                "url": "https://www.youtube.com/watch?v=abc123",
                "published_at": "2026-12-15T00:10:00Z",
                "source_category": "video",
                "connector_id": "youtube",
                "relevance_score": 0.6,
            },
        ]
        deduped = deduplicate_and_mark_syndication(raw)
        syndicated = [f for f in deduped if f["is_syndicated"]]
        self.assertEqual(len(syndicated), 1)
        self.assertEqual(syndicated[0]["verification_classification"], "syndicated_duplicate")

        buckets = build_evidence_buckets(deduped, [])
        self.assertGreaterEqual(len(buckets["officially_confirmed"]), 1)
        self.assertGreaterEqual(len(buckets["contradicting"]), 1)
        self.assertGreaterEqual(len(buckets["unverified_social"]), 1)
        # Ensure syndicated repeat did NOT inflate supporting count
        self.assertEqual(len(buckets["supporting"]), 1)

    def test_store_deduplicates_notifications_and_streams_events(self):
        with tempfile.TemporaryDirectory() as td:
            db = os.path.join(td, "inv.db")
            store = InvestigationStore(db_path=db)
            sess = store.create_session(
                claim_id="clm-test123",
                headline="Breaking tremor alert in Delhi NCR",
                original_text="Tremors felt across Delhi NCR at 06:00.",
            )
            sid = sess["session_id"]

            n1 = store.add_notification_once(
                sid, notif_key="official:1", title="Official", body="IMD issued bulletin"
            )
            n2 = store.add_notification_once(
                sid, notif_key="official:1", title="Official", body="IMD issued bulletin"
            )
            self.assertIsNotNone(n1)
            self.assertIsNone(n2)

            seq1 = store.append_stream_event(sid, "timeline_event", {"title": "Started"})
            seq2 = store.append_stream_event(sid, "evidence_updated", {"findings_count": 2})
            events = store.get_stream_events_after(sid, seq1)
            self.assertEqual(len(events), 1)
            self.assertEqual(events[0]["seq"], seq2)
            self.assertEqual(events[0]["event_type"], "evidence_updated")


class TestLiveInvestigationRoutesAndService(unittest.TestCase):
    def test_routes_and_voice_brief_with_mocked_network(self):
        import main as fastapi_main
        from live_investigation import service as li_svc_mod

        with tempfile.TemporaryDirectory() as td:
            db = os.path.join(td, "routes.db")
            test_store = InvestigationStore(db_path=db)
            svc = LiveInvestigationService(store=test_store)

            sample_news = (
                [
                    {
                        "headline": "Official statement: Metro service in Bengaluru normal after power trip",
                        "publisher": "Press Information Bureau (PIB India)",
                        "author": "Government of India",
                        "published_at": "2026-12-15T00:05:00Z",
                        "discovered_at": "2026-12-15T00:06:00Z",
                        "summary": "Brief power trip restored within 4 minutes.",
                        "url": "https://pib.gov.in/release-999",
                        "source_category": "government",
                        "connector_id": "pib_gov_in",
                        "relevance_score": 0.9,
                    }
                ],
                {"id": "pib_gov_in", "label": "PIB", "category": "government", "status": "ok", "count": 1},
            )
            empty_res = ([], {"id": "mock", "label": "Mock", "category": "news", "status": "ok", "count": 0})
            formal_done = {
                "available": True,
                "completed": True,
                "is_preliminary": False,
                "claim_id": "clm-bengaluru1",
                "is_misinformation": False,
                "severity": 2,
                "review_status": "approved",
                "narrative": "Metro power was restored quickly with no emergency.",
            }

            orig_singleton = li_svc_mod.live_investigation_service
            try:
                li_svc_mod.live_investigation_service = svc
                import live_investigation.routes as routes_mod
                import voice.analytics_tool_registry as reg_mod

                routes_mod.live_investigation_service = svc
                reg_mod.live_investigation_service = svc

                with (
                    patch.dict(os.environ, {"LIVE_INVESTIGATION_DISABLE_MONITOR": "1"}),
                    patch("live_investigation.service.extract_investigation_plan", return_value=extract_claims_fast("Bengaluru Metro halted")),
                    patch("live_investigation.service.read_formal_verification_status", return_value=formal_done),
                    patch("live_investigation.service._connect_pib_official", return_value=sample_news),
                    patch("live_investigation.service._connect_chromadb", return_value=empty_res),
                    patch("live_investigation.service._connect_neo4j_related", return_value=empty_res),
                    patch("live_investigation.service._connect_google_news_rss", return_value=empty_res),
                    patch("live_investigation.service._connect_truthlens_rss_feeds", return_value=empty_res),
                    patch("live_investigation.service._connect_gdelt", return_value=empty_res),
                    patch("live_investigation.service._connect_newsapi", return_value=empty_res),
                    patch("live_investigation.service._connect_youtube", return_value=empty_res),
                    patch("live_investigation.service._connect_google_factcheck", return_value=empty_res),
                    patch("live_investigation.service._connect_social_status_and_reddit", return_value=([], [])),
                    patch("live_investigation.service.LiveInvestigationService._generate_grounded_chat_reply", return_value="PIB confirmed brief power trip restored in 4 minutes [PIB](https://pib.gov.in/release-999)."),
                ):
                    client = TestClient(fastapi_main.app)
                    r = client.post(
                        "/api/live-investigation/start",
                        json={
                            "claim_id": "clm-bengaluru1",
                            "headline": "Bengaluru Metro halted by power trip",
                            "original_text": "Passengers tweeted Bengaluru Metro paused briefly.",
                            "publisher": "Twitter Wire",
                        },
                    )
                    self.assertEqual(r.status_code, 200)
                    sid = r.json()["session"]["session_id"]

                    # Run synchronous collection pass cleanly
                    svc._run_collection_cycle(sid, include_metered=True)

                    got = client.get(f"/api/live-investigation/sessions/{sid}")
                    self.assertEqual(got.status_code, 200)
                    sess = got.json()["session"]
                    self.assertGreaterEqual(len(sess["findings"]), 1)
                    self.assertTrue(sess["formal_status"]["completed"])

                    chat = client.post(
                        f"/api/live-investigation/sessions/{sid}/chat",
                        json={"question": "Has the government confirmed this?"},
                    )
                    self.assertEqual(chat.status_code, 200)
                    self.assertIn("PIB", chat.json()["message"]["content"])

                    vtool = client.post(
                        "/api/voice/tools/execute",
                        json={
                            "tool_name": "get_live_investigation_brief",
                            "arguments": {"session_or_claim_id": sid},
                        },
                    )
                    self.assertEqual(vtool.status_code, 200)
                    self.assertTrue(vtool.json()["result"]["data_available"])
                    self.assertEqual(vtool.json()["result"]["counts"]["officially_confirmed"], 1)
            finally:
                li_svc_mod.live_investigation_service = orig_singleton
                import live_investigation.routes as routes_mod
                import voice.analytics_tool_registry as reg_mod
                routes_mod.live_investigation_service = orig_singleton
                reg_mod.live_investigation_service = orig_singleton


if __name__ == "__main__":
    unittest.main()
