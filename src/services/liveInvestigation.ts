export type LiveSourceCategory =
  | 'news'
  | 'government'
  | 'police'
  | 'social'
  | 'video'
  | 'fact_check'
  | 'other';

export type LiveVerificationClassification =
  | 'officially_confirmed'
  | 'supporting'
  | 'contradicting'
  | 'unverified_social'
  | 'historical_context'
  | 'syndicated_duplicate';

export interface LiveFinding {
  finding_id: string;
  session_id: string;
  canonical_hash: string;
  headline: string;
  publisher: string;
  author?: string;
  published_at?: string;
  discovered_at: string;
  summary: string;
  url?: string;
  source_category: LiveSourceCategory;
  verification_classification: LiveVerificationClassification;
  stance: 'supporting' | 'contradicting' | 'neutral';
  connector_id: string;
  syndication_group?: string;
  is_syndicated: boolean;
  relevance_score: number;
}

export interface LiveTimelineEvent {
  event_id: string;
  session_id: string;
  event_type: string;
  title: string;
  detail?: string;
  timestamp: string;
  source_ref?: string;
}

export interface LiveNotification {
  notif_key: string;
  session_id: string;
  title: string;
  body: string;
  severity: 'info' | 'official' | 'warning' | 'success';
  created_at: string;
}

export interface LiveChatCitation {
  label: string;
  url: string;
}

export interface LiveChatMessage {
  msg_id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: LiveChatCitation[];
  created_at: string;
}

export interface LiveConnectorStatus {
  id: string;
  label: string;
  category: string;
  status: 'ok' | 'cached' | 'unconfigured' | 'unavailable' | 'skipped' | 'error' | 'configured';
  count: number;
  latency_ms?: number;
  reason?: string;
}

export interface LiveEvidenceBuckets {
  officially_confirmed: LiveFinding[];
  supporting: LiveFinding[];
  contradicting: LiveFinding[];
  unverified_social: LiveFinding[];
  missing_information: string[];
}

export interface LiveFormalStatus {
  available?: boolean;
  completed?: boolean;
  is_preliminary?: boolean;
  claim_id?: string;
  canonical_claim?: string;
  is_misinformation?: boolean;
  severity?: number;
  confidence?: number;
  origin_status?: string;
  risk_score?: number;
  predicted_reach?: number;
  narrative?: string;
  review_status?: string;
  updated_at?: string;
}

export interface LiveInvestigationSession {
  session_id: string;
  claim_id: string;
  headline: string;
  original_text: string;
  publisher: string;
  source_url: string;
  published_at: string;
  started_at: string;
  last_updated_at: string;
  status: 'initializing' | 'searching' | 'monitoring' | 'completed' | 'error';
  monitoring_enabled: boolean;
  extracted_claims: string[];
  entities: string[];
  locations: string[];
  keywords: string[];
  queries: Array<{ kind: string; query: string }>;
  formal_status: LiveFormalStatus;
  evidence_buckets: LiveEvidenceBuckets;
  sources_status: LiveConnectorStatus[];
  error_message?: string;
  findings: LiveFinding[];
  timeline: LiveTimelineEvent[];
  notifications: LiveNotification[];
  chat_history: LiveChatMessage[];
}

export interface ActiveVoiceInvestigationContext {
  claimId?: string;
  liveSessionId?: string;
  headline?: string;
}

let activeVoiceInvContext: ActiveVoiceInvestigationContext | null = null;

export function setActiveVoiceInvestigationContext(ctx: ActiveVoiceInvestigationContext | null): void {
  activeVoiceInvContext = ctx;
}

export function getActiveVoiceInvestigationContext(): ActiveVoiceInvestigationContext | null {
  return activeVoiceInvContext;
}

export async function startLiveInvestigation(params: {
  claim_id?: string;
  headline: string;
  original_text?: string;
  publisher?: string;
  source_url?: string;
  published_at?: string;
}): Promise<LiveInvestigationSession> {
  const r = await fetch('/api/live-investigation/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body?.session) {
    throw new Error(body?.detail || body?.error || `Failed to start live investigation (${r.status})`);
  }
  return body.session as LiveInvestigationSession;
}

export async function refreshLiveInvestigation(sessionId: string): Promise<{ ok: boolean; message?: string }> {
  const r = await fetch(`/api/live-investigation/sessions/${encodeURIComponent(sessionId)}/refresh`, {
    method: 'POST',
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new Error(body?.detail || body?.error || `Refresh failed (${r.status})`);
  }
  return body;
}

export async function toggleLiveInvestigationMonitoring(
  sessionId: string,
  enabled: boolean,
): Promise<LiveInvestigationSession> {
  const r = await fetch(`/api/live-investigation/sessions/${encodeURIComponent(sessionId)}/monitoring`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body?.session) {
    throw new Error(body?.detail || body?.error || 'Could not update monitoring state');
  }
  return body.session as LiveInvestigationSession;
}

export async function sendLiveInvestigationChat(
  sessionId: string,
  question: string,
  language = 'en',
): Promise<LiveChatMessage> {
  const r = await fetch(`/api/live-investigation/sessions/${encodeURIComponent(sessionId)}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, language }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok || !body?.message) {
    throw new Error(body?.detail || body?.error || 'Investigation chat failed');
  }
  return body.message as LiveChatMessage;
}

export type StreamConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface StreamHandlers {
  onConnectionChange?: (state: StreamConnectionState) => void;
  onSnapshot?: (session: LiveInvestigationSession) => void;
  onClaimsExtracted?: (plan: {
    claims: string[];
    entities: string[];
    locations: string[];
    keywords: string[];
  }) => void;
  onFindingsDiscovered?: (payload: {
    findings: LiveFinding[];
    evidence_buckets?: LiveEvidenceBuckets;
    last_updated_at?: string;
  }) => void;
  onTimelineEvent?: (ev: LiveTimelineEvent) => void;
  onEvidenceUpdated?: (payload: {
    status?: LiveInvestigationSession['status'];
    last_updated_at?: string;
    evidence_buckets?: LiveEvidenceBuckets;
    sources_status?: LiveConnectorStatus[];
  }) => void;
  onFormalVerificationUpdated?: (formal: LiveFormalStatus) => void;
  onNotification?: (notif: LiveNotification) => void;
  onStatusChanged?: (payload: { status: LiveInvestigationSession['status']; last_updated_at?: string }) => void;
  onError?: (msg: string) => void;
}

export function subscribeLiveInvestigationStream(
  sessionId: string,
  handlers: StreamHandlers,
): () => void {
  handlers.onConnectionChange?.('connecting');
  const es = new EventSource(`/api/live-investigation/sessions/${encodeURIComponent(sessionId)}/stream`);

  const parse = (raw: MessageEvent) => {
    try {
      return JSON.parse(raw.data);
    } catch {
      return null;
    }
  };

  es.onopen = () => handlers.onConnectionChange?.('connected');
  es.onerror = () => {
    if (es.readyState === EventSource.CLOSED) {
      handlers.onConnectionChange?.('closed');
    } else {
      handlers.onConnectionChange?.('reconnecting');
    }
  };

  es.addEventListener('session_snapshot', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onSnapshot?.(data);
  });
  es.addEventListener('claims_extracted', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onClaimsExtracted?.(data);
  });
  es.addEventListener('finding_discovered', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onFindingsDiscovered?.(data);
  });
  es.addEventListener('timeline_event', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onTimelineEvent?.(data);
  });
  es.addEventListener('evidence_updated', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onEvidenceUpdated?.(data);
  });
  es.addEventListener('formal_verification_updated', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onFormalVerificationUpdated?.(data);
  });
  es.addEventListener('notification', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onNotification?.(data);
  });
  es.addEventListener('status_changed', (e) => {
    const data = parse(e as MessageEvent);
    if (data) handlers.onStatusChanged?.(data);
  });
  es.addEventListener('error', (e) => {
    if (e instanceof MessageEvent) {
      const data = parse(e);
      if (data?.error) handlers.onError?.(String(data.error));
    }
  });

  return () => {
    es.close();
    handlers.onConnectionChange?.('closed');
  };
}
