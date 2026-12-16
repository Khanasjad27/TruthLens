"""
Media, document, and link extraction middleware layer.

Sits between user uploads (images, video, audio, PDF, DOCX/DOC, CSV/TXT/JSON, or
pasted source URLs) and the four core TruthLens LangGraph agents:

    Upload / Link
      -> Extract text, visual scenes, spoken audio & AI-generation cues
      -> Feed extracted claim + metadata into TruthLens Claim Detector ->
         Origin Tracer -> Spread Predictor -> RAG Narrative Drafter -> HITL Gate
      -> Return grounded verdict (factual/benign vs misinformation) + audit report
"""

from __future__ import annotations

import base64
import csv
import io
import json
import mimetypes
import os
import re
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from dataclasses import dataclass, field
from typing import Any, Optional

from dotenv import load_dotenv

load_dotenv()

MAX_UPLOAD_BYTES = 32 * 1024 * 1024  # 32 MB raw file ceiling
INLINE_LIMIT_BYTES = 9 * 1024 * 1024  # <= 9 MB sent inline; larger via Gemini Files API
GEMINI_UPLOAD_URL = "https://generativelanguage.googleapis.com/upload/v1beta/files"
GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"

SUPPORTED_MIME_BY_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".json": "application/json",
    ".log": "text/plain",
}

TEXT_EXTENSIONS = {".txt", ".md", ".log", ".csv", ".tsv", ".json"}


@dataclass
class ExtractedMedia:
    ok: bool = True
    input_kind: str = "text"  # image | video | audio | document | spreadsheet | link | text
    filename: str = ""
    mime_type: str = "text/plain"
    byte_size: int = 0
    extracted_text: str = ""
    visual_and_audio_summary: str = ""
    claim_to_verify: str = ""
    authenticity_status: str = "uncertain"  # authentic | ai_generated_or_manipulated | uncertain
    ai_indicators: list[str] = field(default_factory=list)
    detected_language: str = "en"
    extraction_method: str = ""
    error: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "input_kind": self.input_kind,
            "filename": self.filename,
            "mime_type": self.mime_type,
            "byte_size": self.byte_size,
            "extracted_text": self.extracted_text,
            "visual_and_audio_summary": self.visual_and_audio_summary,
            "claim_to_verify": self.claim_to_verify,
            "authenticity_status": self.authenticity_status,
            "ai_indicators": self.ai_indicators,
            "detected_language": self.detected_language,
            "extraction_method": self.extraction_method,
            "error": self.error,
        }


def infer_mime_type(filename: str, provided_mime: str = "") -> str:
    clean_mime = (provided_mime or "").split(";")[0].strip().lower()
    if clean_mime and clean_mime != "application/octet-stream":
        return clean_mime
    ext = os.path.splitext((filename or "").lower())[1]
    if ext in SUPPORTED_MIME_BY_EXT:
        return SUPPORTED_MIME_BY_EXT[ext]
    guessed, _ = mimetypes.guess_type(filename or "")
    return (guessed or "application/octet-stream").lower()


def classify_kind(filename: str, mime_type: str) -> str:
    ext = os.path.splitext((filename or "").lower())[1]
    if mime_type.startswith("image/"):
        return "image"
    if mime_type.startswith("video/"):
        return "video"
    if mime_type.startswith("audio/"):
        return "audio"
    if ext in {".csv", ".tsv"} or "csv" in mime_type:
        return "spreadsheet"
    if mime_type == "application/pdf" or ext in {".pdf", ".docx", ".doc"}:
        return "document"
    return "text"


def extract_docx_text(raw_bytes: bytes) -> str:
    """Deterministically extract text from DOCX word/document.xml, headers, and footers."""
    parts: list[str] = []
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        xml_names = sorted(
            n
            for n in zf.namelist()
            if n == "word/document.xml" or re.match(r"^word/(header|footer)\d*\.xml$", n)
        )
        for name in xml_names:
            try:
                root = ET.fromstring(zf.read(name))
            except Exception:
                continue
            for p in root.iter():
                if p.tag.endswith("}p"):
                    runs = [t.text for t in p.iter() if t.tag.endswith("}t") and t.text]
                    line = "".join(runs).strip()
                    if line:
                        parts.append(line)
    return "\n".join(parts)


def extract_legacy_doc_strings(raw_bytes: bytes) -> str:
    """Best-effort UTF-16LE and ASCII text extraction from legacy binary .doc files."""
    utf16_chunks = re.findall(rb"(?:[\x20-\x7e]\x00){6,}", raw_bytes)
    decoded: list[str] = []
    for chunk in utf16_chunks:
        try:
            s = chunk.decode("utf-16le", errors="ignore").strip()
            if len(s) >= 6:
                decoded.append(s)
        except Exception:
            pass
    if len("\n".join(decoded)) >= 40:
        return "\n".join(decoded)[:12000]
    ascii_chunks = re.findall(rb"[\x20-\x7e\r\n]{8,}", raw_bytes)
    text = "\n".join(c.decode("latin-1", errors="ignore").strip() for c in ascii_chunks)
    return text[:12000]


def extract_csv_text(raw_bytes: bytes, delimiter: str = ",") -> str:
    text = raw_bytes.decode("utf-8", errors="replace")
    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    rows = []
    for i, row in enumerate(reader):
        cleaned = [cell.strip() for cell in row]
        if any(cleaned):
            rows.append(" | ".join(cleaned))
        if i >= 60:
            break
    if not rows:
        return text[:8000]
    header = rows[0]
    body = rows[1:]
    if not body:
        return header
    return f"Columns: {header}\n" + "\n".join(body)


def _extraction_models() -> list[str]:
    custom = os.getenv("GEMINI_EXTRACTION_MODEL", "").strip()
    candidates = [
        custom,
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
    ]
    seen: list[str] = []
    for m in candidates:
        if m and m not in seen:
            seen.append(m)
    return seen


def _gemini_upload_file(raw_bytes: bytes, mime_type: str, display_name: str, api_key: str) -> str:
    """Upload larger files via Gemini Files API; caller must delete afterwards."""
    num_bytes = len(raw_bytes)
    init_req = urllib.request.Request(
        f"{GEMINI_UPLOAD_URL}?key={api_key}",
        data=json.dumps({"file": {"display_name": display_name or "upload"}}).encode("utf-8"),
        headers={
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": str(num_bytes),
            "X-Goog-Upload-Header-Content-Type": mime_type,
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(init_req, timeout=20) as resp:
        upload_url = resp.headers.get("X-Goog-Upload-URL") or resp.headers.get("x-goog-upload-url")
    if not upload_url:
        raise RuntimeError("Gemini Files API did not return an upload URL")

    fin_req = urllib.request.Request(
        upload_url,
        data=raw_bytes,
        headers={
            "Content-Length": str(num_bytes),
            "X-Goog-Upload-Offset": "0",
            "X-Goog-Upload-Command": "upload, finalize",
        },
        method="POST",
    )
    with urllib.request.urlopen(fin_req, timeout=60) as resp:
        meta = json.loads(resp.read().decode("utf-8"))
    file_obj = meta.get("file") or {}
    file_uri = file_obj.get("uri")
    file_name = file_obj.get("name")
    state = (file_obj.get("state") or "ACTIVE").upper()

    # Poll briefly if video/audio needs server-side processing
    deadline = time.time() + 25
    while state == "PROCESSING" and file_name and time.time() < deadline:
        time.sleep(1.5)
        poll_req = urllib.request.Request(f"{GEMINI_API_BASE}/{file_name}?key={api_key}", method="GET")
        with urllib.request.urlopen(poll_req, timeout=15) as pr:
            p_obj = json.loads(pr.read().decode("utf-8"))
            state = (p_obj.get("state") or "ACTIVE").upper()
            file_uri = p_obj.get("uri") or file_uri

    if state == "FAILED":
        raise RuntimeError("Gemini Files API failed processing uploaded media")
    if not file_uri:
        raise RuntimeError("Gemini Files API missing file URI")
    return file_uri


def _gemini_delete_file_by_uri(file_uri: str, api_key: str) -> None:
    try:
        # URI looks like https://generativelanguage.googleapis.com/v1beta/files/<id>
        idx = file_uri.find("/files/")
        if idx == -1:
            return
        file_name = file_uri[idx + 1:]
        req = urllib.request.Request(f"{GEMINI_API_BASE}/{file_name}?key={api_key}", method="DELETE")
        urllib.request.urlopen(req, timeout=10).close()
    except Exception:
        pass


def _parse_json_lenient(raw_text: str) -> dict[str, Any]:
    s = (raw_text or "").strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    try:
        obj = json.loads(s)
        return obj if isinstance(obj, dict) else {}
    except Exception:
        m = re.search(r"\{.*\}", s, re.DOTALL)
        if m:
            try:
                obj = json.loads(m.group(0))
                return obj if isinstance(obj, dict) else {}
            except Exception:
                return {}
        return {}


def _extract_with_gemini_multimodal(
    raw_bytes: bytes,
    mime_type: str,
    filename: str,
    kind: str,
    user_note: str = "",
) -> tuple[dict[str, Any], str]:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured for multimodal extraction.")

    uploaded_uri: Optional[str] = None
    try:
        if len(raw_bytes) <= INLINE_LIMIT_BYTES:
            media_part: dict[str, Any] = {
                "inline_data": {
                    "mime_type": mime_type,
                    "data": base64.b64encode(raw_bytes).decode("ascii"),
                }
            }
        else:
            uploaded_uri = _gemini_upload_file(raw_bytes, mime_type, filename, api_key)
            media_part = {"file_data": {"mime_type": mime_type, "file_uri": uploaded_uri}}

        prompt = (
            "You are the extraction & forensic pre-inspection layer for TruthLens (a misinformation intelligence system).\n"
            f"Input type: {kind} (filename: {filename or 'upload'}, mime: {mime_type}).\n"
            + (f"User context note: {user_note}\n" if user_note else "")
            + "\nPerform TWO strict jobs without fabricating facts:\n"
            "1. CONTENT EXTRACTION: Extract all visible text (OCR), spoken audio transcript, titles, figures, locations, dates, visual scenes, or claims presented in this file.\n"
            "2. AI-GENERATION & MANIPULATION CHECK: Inspect carefully for signs of AI generation, deepfakes, synthetic speech, unnatural faces/hands/textures, distorted embedded text, mismatched lip-sync, or forged document artifacts.\n"
            "\nReturn ONLY a JSON object with these exact keys:\n"
            '{\n'
            '  "extracted_text": "verbatim extracted text / spoken audio transcript / key written facts",\n'
            '  "visual_and_audio_summary": "concise factual description of visuals, layout, and audio",\n'
            '  "claim_to_verify": "single clear factual assertion or summary claim ready for fact verification",\n'
            '  "authenticity_status": "authentic" | "ai_generated_or_manipulated" | "uncertain",\n'
            '  "ai_indicators": ["list of concrete observed AI/synthetic indicators, or empty if none"],\n'
            '  "detected_language": "ISO-639-1 code like en, hi, mr, te"\n'
            '}'
        )

        payload = {
            "contents": [{"parts": [media_part, {"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.1,
                "maxOutputTokens": 700,
                "responseMimeType": "application/json",
            },
        }
        encoded = json.dumps(payload).encode("utf-8")
        req_timeout = 25 if (len(raw_bytes) > 1_000_000 or kind in ("video", "audio")) else 12

        last_err: Optional[Exception] = None
        for model in _extraction_models():
            for attempt in range(2):
                try:
                    req = urllib.request.Request(
                        f"{GEMINI_API_BASE}/models/{model}:generateContent",
                        data=encoded,
                        headers={
                            "Content-Type": "application/json",
                            "x-goog-api-key": api_key,
                        },
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=req_timeout) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
                    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
                    parsed = _parse_json_lenient(text)
                    if parsed:
                        return parsed, model
                    break
                except urllib.error.HTTPError as e:
                    code = e.code
                    _ = e.read()
                    if code in (500, 503, 429) and attempt == 0:
                        time.sleep(0.8)
                        continue
                    last_err = RuntimeError(
                        "The document and image reader is temporarily busy due to high demand. Please try again in a few seconds."
                        if code in (500, 503, 429)
                        else f"Could not inspect this file right now (status {code})."
                    )
                    break
                except Exception as e:
                    last_err = RuntimeError("Reading this file took too long. Please try again in a moment.") if "timed out" in str(e).lower() else e
                    break
        raise RuntimeError(str(last_err or "Could not read this file right now. Please try again in a moment."))
    finally:
        if uploaded_uri:
            _gemini_delete_file_by_uri(uploaded_uri, api_key)


def extract_submission(
    *,
    raw_bytes: Optional[bytes] = None,
    filename: str = "",
    mime_type: str = "",
    note: str = "",
    link_title: str = "",
    link_text: str = "",
    link_url: str = "",
) -> ExtractedMedia:
    """
    Extract normalized text, audio/visual context, and AI-generation indicators from
    an uploaded file (or URL payload) before forwarding into the 4 core LangGraph agents.
    """
    note = (note or "").strip()

    if not raw_bytes:
        # Link / note only submission
        combined = " — ".join(p for p in [link_title, link_text, note] if p).strip()
        if not combined:
            return ExtractedMedia(ok=False, error="Provide a file, image, video, audio, or source link.")
        return ExtractedMedia(
            ok=True,
            input_kind="link" if link_url else "text",
            filename=filename or link_url,
            mime_type="text/html" if link_url else "text/plain",
            byte_size=len(combined.encode("utf-8")),
            extracted_text=combined,
            visual_and_audio_summary=f"Extracted page metadata from {link_url}" if link_url else "Direct text input",
            claim_to_verify=combined[:700],
            authenticity_status="uncertain",
            ai_indicators=[],
            detected_language="en",
            extraction_method="link_probe" if link_url else "text",
        )

    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        return ExtractedMedia(
            ok=False,
            filename=filename,
            byte_size=len(raw_bytes),
            error=f"File exceeds the {MAX_UPLOAD_BYTES // (1024 * 1024)} MB upload limit.",
        )

    ext = os.path.splitext((filename or "").lower())[1]
    resolved_mime = infer_mime_type(filename, mime_type)
    kind = classify_kind(filename, resolved_mime)

    # 1. Fast deterministic extraction for text / CSV / JSON / DOCX
    if ext in {".csv", ".tsv"} or "csv" in resolved_mime:
        delim = "\t" if ext == ".tsv" else ","
        extracted = extract_csv_text(raw_bytes, delimiter=delim)
        claim = f"{extracted[:600]}" + (f" ({note})" if note else "")
        return ExtractedMedia(
            ok=True,
            input_kind="spreadsheet",
            filename=filename,
            mime_type=resolved_mime,
            byte_size=len(raw_bytes),
            extracted_text=extracted[:4000],
            visual_and_audio_summary=f"Structured {ext or '.csv'} tabular dataset extracted cleanly.",
            claim_to_verify=claim.strip(),
            authenticity_status="authentic",
            ai_indicators=[],
            detected_language="en",
            extraction_method="csv_parser",
        )

    if ext in {".txt", ".md", ".log", ".json"} or resolved_mime.startswith("text/") or resolved_mime == "application/json":
        text = raw_bytes.decode("utf-8", errors="replace").strip()
        if ext == ".json" or resolved_mime == "application/json":
            try:
                parsed = json.loads(text)
                text = json.dumps(parsed, indent=2, ensure_ascii=False)[:4000]
            except Exception:
                pass
        claim = (text[:650] + (f" — {note}" if note else "")).strip()
        return ExtractedMedia(
            ok=True,
            input_kind="text",
            filename=filename,
            mime_type=resolved_mime,
            byte_size=len(raw_bytes),
            extracted_text=text[:4000],
            visual_and_audio_summary="Plain text / structured document parsed deterministically.",
            claim_to_verify=claim,
            authenticity_status="authentic",
            ai_indicators=[],
            detected_language="en",
            extraction_method="text_parser",
        )

    if ext == ".docx" or resolved_mime == "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        doc_text = extract_docx_text(raw_bytes)
        if doc_text.strip():
            claim = (doc_text[:650] + (f" — {note}" if note else "")).strip()
            return ExtractedMedia(
                ok=True,
                input_kind="document",
                filename=filename,
                mime_type=resolved_mime,
                byte_size=len(raw_bytes),
                extracted_text=doc_text[:4000],
                visual_and_audio_summary="Word (.docx) document XML paragraphs and headers extracted.",
                claim_to_verify=claim,
                authenticity_status="uncertain",
                ai_indicators=[],
                detected_language="en",
                extraction_method="docx_xml_parser",
            )

    # 2. Images, Videos, Audio, PDFs, or legacy/complex DOC files -> Gemini Multimodal Extraction & Forensics
    if resolved_mime == "application/msword" or ext == ".doc":
        legacy_text = extract_legacy_doc_strings(raw_bytes)
        if len(legacy_text.strip()) >= 40:
            claim = (legacy_text[:650] + (f" — {note}" if note else "")).strip()
            return ExtractedMedia(
                ok=True,
                input_kind="document",
                filename=filename,
                mime_type=resolved_mime,
                byte_size=len(raw_bytes),
                extracted_text=legacy_text[:4000],
                visual_and_audio_summary="Legacy Word (.doc) text blocks extracted.",
                claim_to_verify=claim,
                authenticity_status="uncertain",
                ai_indicators=[],
                detected_language="en",
                extraction_method="doc_binary_parser",
            )

    try:
        parsed, model_used = _extract_with_gemini_multimodal(
            raw_bytes=raw_bytes,
            mime_type=resolved_mime,
            filename=filename,
            kind=kind,
            user_note=note,
        )
        extracted_text = str(parsed.get("extracted_text") or "").strip()
        summary = str(parsed.get("visual_and_audio_summary") or "").strip()
        claim = str(parsed.get("claim_to_verify") or extracted_text or summary or note).strip()
        auth = str(parsed.get("authenticity_status") or "uncertain").strip()
        if auth not in {"authentic", "ai_generated_or_manipulated", "uncertain"}:
            auth = "uncertain"
        indicators = parsed.get("ai_indicators")
        if not isinstance(indicators, list):
            indicators = [str(indicators)] if indicators else []
        clean_ind = [str(x).strip() for x in indicators if str(x).strip()][:8]
        lang = str(parsed.get("detected_language") or "en").strip().lower()[:8] or "en"

        return ExtractedMedia(
            ok=True,
            input_kind=kind,
            filename=filename,
            mime_type=resolved_mime,
            byte_size=len(raw_bytes),
            extracted_text=extracted_text[:4000],
            visual_and_audio_summary=summary[:1200],
            claim_to_verify=claim[:900],
            authenticity_status=auth,
            ai_indicators=clean_ind,
            detected_language=lang,
            extraction_method=f"gemini_multimodal ({model_used})",
        )
    except Exception as exc:
        # Clean graceful fallback for PDF ASCII text if Gemini extraction fails/quota hits
        if resolved_mime == "application/pdf" or ext == ".pdf":
            pdf_fallback = extract_legacy_doc_strings(raw_bytes)
            if len(pdf_fallback.strip()) >= 30:
                return ExtractedMedia(
                    ok=True,
                    input_kind="document",
                    filename=filename,
                    mime_type=resolved_mime,
                    byte_size=len(raw_bytes),
                    extracted_text=pdf_fallback[:4000],
                    visual_and_audio_summary=f"PDF text fallback extracted (multimodal warning: {str(exc)[:100]})",
                    claim_to_verify=(pdf_fallback[:650] + (f" — {note}" if note else "")).strip(),
                    authenticity_status="uncertain",
                    ai_indicators=[],
                    detected_language="en",
                    extraction_method="pdf_text_fallback",
                )
        return ExtractedMedia(
            ok=False,
            input_kind=kind,
            filename=filename,
            mime_type=resolved_mime,
            byte_size=len(raw_bytes),
            error=f"Could not extract content from {filename or resolved_mime}: {exc}",
        )


def build_pipeline_input_text(extracted: ExtractedMedia, user_note: str = "") -> str:
    """
    Build the exact text handed into TruthLens's existing 4-agent LangGraph pipeline.
    Preserves the underlying factual claim/statement PLUS transparent AI-generation context
    when synthetic cues were observed, so Claim Detector can accurately distinguish:
      - factual/benign truth (even in AI-formatted documents/media) -> dropped as factual/not misinfo
      - false/fabricated claims or synthetic deception -> full 4-agent investigation & rebuttal
    """
    core = (extracted.claim_to_verify or extracted.extracted_text or user_note or "").strip()
    if user_note and user_note.lower() not in core.lower():
        core = f"{core} — Context: {user_note}"

    if extracted.authenticity_status == "ai_generated_or_manipulated" and extracted.ai_indicators:
        cues = "; ".join(extracted.ai_indicators[:3])
        return (
            f"{core} "
            f"[Extracted from uploaded {extracted.input_kind}: AI-generated or synthetic manipulation "
            f"indicators observed ({cues}). Evaluate whether the underlying depicted claim is factual or fabricated misinformation.]"
        )
    return core
