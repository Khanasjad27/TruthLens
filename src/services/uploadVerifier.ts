import type { IncidentClaim } from '../types';

export interface ExtractionDetails {
  ok: boolean;
  input_kind: 'image' | 'video' | 'audio' | 'document' | 'spreadsheet' | 'link' | 'text';
  filename: string;
  mime_type: string;
  byte_size: number;
  extracted_text: string;
  visual_and_audio_summary: string;
  claim_to_verify: string;
  authenticity_status: 'authentic' | 'ai_generated_or_manipulated' | 'uncertain';
  ai_indicators: string[];
  detected_language: string;
  extraction_method: string;
  error?: string;
}

export interface MediaVerificationResponse {
  success: boolean;
  claim_id: string | null;
  dropped: boolean;
  verdict: 'verified_factual_or_benign' | 'misinformation_flagged' | 'review_required';
  extraction: ExtractionDetails;
  link?: Record<string, any> | null;
  pipeline_result: Record<string, any>;
  voice_evidence: Record<string, any>;
  incident?: IncidentClaim | null;
}

export const ACCEPTED_UPLOAD_TYPES =
  'image/*,video/*,audio/*,.pdf,.doc,.docx,.csv,.tsv,.txt,.md,.json';

export const MAX_UPLOAD_MB = 32;

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function verifyMediaUpload(params: {
  file?: File | null;
  url?: string;
  note?: string;
  source?: string;
}): Promise<MediaVerificationResponse> {
  const { file, url = '', note = '', source = 'upload' } = params;
  if (!file && !url.trim() && !note.trim()) {
    throw new Error('Select a file, paste a source link, or enter context to analyze.');
  }

  let dataBase64 = '';
  let filename = '';
  let mimeType = '';
  if (file) {
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      throw new Error(`File "${file.name}" exceeds the ${MAX_UPLOAD_MB} MB upload limit.`);
    }
    dataBase64 = await fileToBase64(file);
    filename = file.name;
    mimeType = file.type || '';
  }

  const resp = await fetch('/api/ingest/media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      mimeType,
      dataBase64,
      url: url.trim(),
      note: note.trim(),
      source,
    }),
  });

  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || !body?.success) {
    throw new Error(body?.error || `Upload analysis failed (${resp.status})`);
  }
  return body as MediaVerificationResponse;
}
