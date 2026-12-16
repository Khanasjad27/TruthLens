import unittest
from unittest import mock

import backend.review_queue as rq


class _FakeResult:
    def __init__(self, rows):
        self._rows = list(rows)

    def single(self):
        return self._rows[0] if self._rows else None

    def __iter__(self):
        return iter(self._rows)


class _FakeDriver:
    def __init__(self):
        self.news = {}
        self.votes = {}  # (user_id, news_id) -> {vote, updated_at, user_name}
        self.evidences = {}  # ev_id -> dict

    def session(self):
        return _FakeSession(self)


class _FakeSession:
    def __init__(self, drv: _FakeDriver):
        self.drv = drv

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def run(self, query, **params):
        q = " ".join(query.split())
        if "MERGE (n:UnclaimedNews {id: $id})" in q:
            nid = params["id"]
            if nid not in self.drv.news:
                self.drv.news[nid] = {
                    "id": nid,
                    "headline": params["headline"],
                    "topic": params["topic"],
                    "source": params["source"],
                    "url": params["url"],
                    "published_at": params["published_at"],
                    "status": "unclaimed",
                    "created_at": params["now"],
                    "updated_at": params["now"],
                }
            return _FakeResult([{"n": self.drv.news[nid]}])

        if "MATCH (n:UnclaimedNews {id: $news_id}) RETURN n" in q or "MATCH (n:UnclaimedNews {id: $news_id}) RETURN n.headline" in q:
            n = self.drv.news.get(params["news_id"])
            if not n:
                return _FakeResult([])
            return _FakeResult([{"n": n, "headline": n["headline"], "topic": n["topic"]}])

        if "MERGE (u)-[v:VOTED_NEWS]->(n)" in q:
            key = (params["user_id"], params["news_id"])
            self.drv.votes[key] = {
                "user_id": params["user_id"],
                "user_name": f"User {params['user_id']}",
                "vote": params["vote"],
                "updated_at": params["now"],
            }
            self.drv.news[params["news_id"]]["updated_at"] = params["now"]
            return _FakeResult([])

        if "CREATE (e:JournalistEvidence" in q:
            ev_id = params["ev_id"]
            self.drv.evidences[ev_id] = {
                "id": ev_id,
                "news_id": params["news_id"],
                "topic": params["topic"],
                "summary": params["summary"],
                "source_url": params["source_url"],
                "stance": params["stance"],
                "author_id": params["user_id"],
                "author_name": params["author_name"],
                "author_badge": params["author_badge"],
                "author_org": params["author_org"],
                "created_at": params["now"],
            }
            return _FakeResult([])

        if "SET n.status = $verdict" in q:
            n = self.drv.news[params["news_id"]]
            n["status"] = params["verdict"]
            n["admin_verdict"] = params["verdict"]
            n["admin_report_title"] = params["title"]
            n["admin_report_summary"] = params["summary"]
            n["admin_report_body"] = params["body"]
            n["selected_evidence_ids"] = params["sel_ids"]
            n["admin_reviewer"] = params["admin_user"]
            n["admin_reviewed_at"] = params["now"]
            return _FakeResult([])

        if "MATCH (n:UnclaimedNews {id: $news_id})" in q:
            nid = params["news_id"]
            n = self.drv.news.get(nid)
            if not n:
                return _FakeResult([])
            votes = [v for (uid, vn), v in self.drv.votes.items() if vn == nid]
            evs = [e for e in self.drv.evidences.values() if e["news_id"] == nid]
            return _FakeResult([{"n": dict(n), "raw_votes": votes, "raw_evidences": evs}])

        if "MATCH (n:UnclaimedNews)" in q:
            rows = []
            for nid, n in self.drv.news.items():
                votes = [v for (_, vn), v in self.drv.votes.items() if vn == nid]
                evs = [e for e in self.drv.evidences.values() if e["news_id"] == nid]
                rows.append({"n": dict(n), "raw_votes": votes, "raw_evidences": evs})
            return _FakeResult(rows)

        raise AssertionError(f"Unhandled Cypher: {q}")


class ReviewQueueTests(unittest.TestCase):
    def setUp(self):
        self.drv = _FakeDriver()
        self.patch_drv = mock.patch.object(rq, "neo4j_driver", self.drv)
        self.patch_upsert = mock.patch.object(rq, "upsert_claim")
        self.patch_review = mock.patch.object(rq, "save_review")
        self.patch_audit = mock.patch.object(rq, "create_audit_event")
        self.patch_drv.start()
        self.mock_upsert = self.patch_upsert.start()
        self.mock_review = self.patch_review.start()
        self.mock_audit = self.patch_audit.start()

    def tearDown(self):
        self.patch_drv.stop()
        self.patch_upsert.stop()
        self.patch_review.stop()
        self.patch_audit.stop()

    def test_voting_evidence_submission_and_admin_report_publish(self):
        item = rq.create_unclaimed_news(
            headline="Unverified report of dam gate failure near Pune",
            topic="Emergency & Disaster",
            source="Local Wire",
            url="https://example.org/news/pune-dam",
        )
        nid = item["id"]
        self.assertEqual(item["status"], "unclaimed")

        # Two journalists vote; switching vote replaces previous vote cleanly
        rq.cast_vote(nid, "usr_j1", "authentic")
        rq.cast_vote(nid, "usr_j1", "claim")
        after_votes = rq.cast_vote(nid, "usr_j2", "claim")
        self.assertEqual(after_votes["vote_counts"], {"claim": 2, "authentic": 0, "needs_review": 0, "total": 2})
        self.assertEqual(after_votes["viewer_vote"], "claim")

        # Two journalists submit evidence on this unclaimed news item
        j1 = {"id": "usr_j1", "name": "Priya", "assigned_badge": "Investigative Reporter", "organization": "PTI"}
        j2 = {"id": "usr_j2", "name": "Rohan", "assigned_badge": "Fact-Checker", "organization": "AltNews"}
        ev1_res = rq.submit_evidence(
            nid,
            j1,
            summary="Irrigation department confirmed all spillway gates are intact.",
            source_url="https://pib.gov.in/press-release-demo",
            stance="supports_claim",
        )
        ev2_res = rq.submit_evidence(
            nid,
            j2,
            summary="Viral video is from a 2021 monsoon drill in another district.",
            source_url="https://example.org/factcheck-2021",
            stance="supports_claim",
        )
        self.assertEqual(ev2_res["evidence_count"], 2)

        # Admin selects both evidence items, generates draft, edits text, and marks as verified claim
        draft = rq.build_report_draft(nid, [e["id"] for e in ev2_res["evidences"]], "marked_claim")
        self.assertIn("Irrigation department", draft["report_body"])
        self.assertEqual(len(draft["selected_evidence_ids"]), 2)

        final = rq.finalize_news_report(
            news_id=nid,
            verdict="marked_claim",
            selected_evidence_ids=[ev1_res["evidences"][0]["id"]],
            report_title="Confirmed Hoax: Dam Gate Failure Rumour Near Pune",
            report_summary="Official irrigation desk and archive footage prove the claim false.",
            report_body=draft["report_body"] + "\nAdmin Note: Promoted to verified claim.",
            admin_username="admin",
        )
        self.assertEqual(final["status"], "marked_claim")
        self.assertEqual(final["admin_report"]["title"], "Confirmed Hoax: Dam Gate Failure Rumour Near Pune")
        self.mock_upsert.assert_called_once()
        self.mock_review.assert_called_once()
        self.mock_audit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
