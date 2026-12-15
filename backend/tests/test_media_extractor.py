import base64
import io
import json
import os
import sys
import unittest
import zipfile
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from ingestion.media_extractor import (  # noqa: E402
    build_pipeline_input_text,
    extract_submission,
)


def _make_minimal_docx(paragraph_text: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "word/document.xml",
            (
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                f"<w:body><w:p><w:r><w:t>{paragraph_text}</w:t></w:r></w:p></w:body>"
                "</w:document>"
            ),
        )
    return buf.getvalue()


class TestMediaExtractorMiddleware(unittest.TestCase):
    def test_extracts_csv_spreadsheet_deterministically(self):
        raw = b"Region,Claim,Status\nMaharashtra,Heavy rainfall alert issued by IMD,Verified\n"
        out = extract_submission(raw_bytes=raw, filename="report.csv", mime_type="text/csv")
        self.assertTrue(out.ok)
        self.assertEqual(out.input_kind, "spreadsheet")
        self.assertIn("Maharashtra", out.extracted_text)
        self.assertEqual(out.extraction_method, "csv_parser")

    def test_extracts_docx_xml_deterministically(self):
        docx_bytes = _make_minimal_docx("WHO released annual immunization statistics for 2026.")
        out = extract_submission(
            raw_bytes=docx_bytes,
            filename="brief.docx",
            mime_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
        self.assertTrue(out.ok)
        self.assertEqual(out.input_kind, "document")
        self.assertIn("WHO released annual immunization statistics", out.extracted_text)
        self.assertEqual(out.extraction_method, "docx_xml_parser")

    def test_extracts_ai_generated_video_cues_with_gemini_mock(self):
        fake_gemini_out = {
            "extracted_text": "Breaking news anchor claiming RBI banned all 500 rupee notes tonight.",
            "visual_and_audio_summary": "Video depicts a synthetic newsroom anchor with lip-sync drift.",
            "claim_to_verify": "RBI banned all 500 rupee currency notes tonight.",
            "authenticity_status": "ai_generated_or_manipulated",
            "ai_indicators": ["Lip-sync mismatch", "Synthetic facial skin smoothing"],
            "detected_language": "en",
        }
        with patch(
            "ingestion.media_extractor._extract_with_gemini_multimodal",
            return_value=(fake_gemini_out, "gemini-3.5-flash-lite"),
        ):
            out = extract_submission(
                raw_bytes=b"\x00\x00\x00\x18ftypmp42",
                filename="viral_clip.mp4",
                mime_type="video/mp4",
            )
        self.assertTrue(out.ok)
        self.assertEqual(out.input_kind, "video")
        self.assertEqual(out.authenticity_status, "ai_generated_or_manipulated")
        self.assertIn("Lip-sync mismatch", out.ai_indicators)

        pipe_text = build_pipeline_input_text(out)
        self.assertIn("RBI banned all 500 rupee currency notes", pipe_text)
        self.assertIn("AI-generated or synthetic manipulation", pipe_text)


if __name__ == "__main__":
    unittest.main()
