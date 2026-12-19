import { DOMAIN_LABELS, IncidentClaim, RetrievedSource } from '../types';
import { SOURCE_TYPE_LABEL, sourceTypeOf } from './evidence';
import { LANGUAGES } from '../i18n/translations';

/**
 * Everything the Counter Narrative page can hand to someone else: a detailed PDF report
 * and a portrait image card for sharing.
 */

const ACCENT = '#8A1226';
const ACCENT_SOFT = '#FCE3E7';
const ACCENT_LINE = '#EDC3CB';
const INK = '#1C1215';
const MUTED = '#7A5760';

const FONT_STACK = '"IBM Plex Serif", "Noto Sans Devanagari", "Noto Sans Telugu", Georgia, serif';

type VerdictTone = 'false' | 'manipulated' | 'misleading' | 'unproven' | 'true';

export interface Verdict {
  label: string;
  tone: VerdictTone;
}

const VERDICT_RANK: Array<[RetrievedSource['verificationRating'], Verdict]> = [
  ['Pants on Fire', { label: 'False', tone: 'false' }],
  ['False', { label: 'False', tone: 'false' }],
  ['Manipulated Media', { label: 'Manipulated', tone: 'manipulated' }],
  ['Misleading', { label: 'Misleading', tone: 'misleading' }],
  ['Unproven', { label: 'Unproven', tone: 'unproven' }],
];

/** True when the claim has no retrieved evidence behind it, so it can only be "Unverified". */
export const isUnverified = (inc: IncidentClaim): boolean => (inc.ragDrafter?.sources?.length ?? 0) === 0;

/**
 * The rating most of the cited fact-checkers gave (the most severe wins a tie). Most sources carry no
 * rating of their own ("Unproven"), so then the detector's veracity score decides.
 */
export function claimVerdict(inc: IncidentClaim): Verdict {
  const sources = inc.ragDrafter?.sources ?? [];
  // A claim with no supporting evidence is never given a verdict: it stays unverified.
  if (sources.length === 0) return { label: 'Unverified', tone: 'unproven' };
  const counts = new Map<string, number>();
  for (const src of sources) {
    const hit = VERDICT_RANK.find(([rating]) => rating === src.verificationRating);
    if (hit && hit[1].tone !== 'unproven') counts.set(hit[1].label, (counts.get(hit[1].label) ?? 0) + 1);
  }
  let best: Verdict | null = null;
  let bestCount = 0;
  for (const [, verdict] of VERDICT_RANK) {
    const n = counts.get(verdict.label) ?? 0;
    if (n > bestCount) {
      best = verdict;
      bestCount = n;
    }
  }
  if (best) return best;

  const score = inc.detector?.veracityScore;
  if (typeof score === 'number') {
    if (score >= 70) return { label: 'False', tone: 'false' };
    if (score >= 45) return { label: 'Misleading', tone: 'misleading' };
    if (score <= 30) return { label: 'Likely true', tone: 'true' };
    return { label: 'Unproven', tone: 'unproven' };
  }
  return { label: 'Unverified', tone: 'unproven' };
}

export const VERDICT_COLORS: Record<VerdictTone, { fg: string; bg: string; line: string }> = {
  false: { fg: '#8A1226', bg: '#FCE3E7', line: '#EDB3BE' },
  manipulated: { fg: '#6B21A8', bg: '#F3E8FF', line: '#D8B4FE' },
  misleading: { fg: '#B54708', bg: '#FEF0C7', line: '#F7D58A' },
  unproven: { fg: '#475467', bg: '#EEF0F3', line: '#CBD0D8' },
  true: { fg: '#067647', bg: '#DCFAE6', line: '#A9E7C0' },
};

/** One sentence saying what the verdict rests on. */
export function verdictBasis(inc: IncidentClaim): string {
  const sources = inc.ragDrafter?.sources ?? [];
  if (sources.length === 0) return 'No supporting evidence was retrieved, so the claim is left unverified.';
  const rated = sources.filter((src) => VERDICT_RANK.some(([r, v]) => r === src.verificationRating && v.tone !== 'unproven')).length;
  if (rated > 0) return `Based on the rating given by ${rated} of ${sources.length} cited fact-check source${sources.length === 1 ? '' : 's'}.`;
  return `Based on ${sources.length} retrieved source${sources.length === 1 ? '' : 's'} and the detector's assessment of the claim.`;
}

/** A short, stable reference such as CN-2026-1147, derived from the claim id. */
export function counterNarrativeId(inc: IncidentClaim): string {
  let h = 0;
  for (let i = 0; i < inc.id.length; i++) h = (h * 31 + inc.id.charCodeAt(i)) >>> 0;
  const year = new Date(inc.pipelineFinishedAt || inc.pipelineStartedAt || Date.now()).getFullYear();
  return `CN-${Number.isNaN(year) ? new Date().getFullYear() : year}-${String(1000 + (h % 9000))}`;
}

export function reviewStatusLabel(inc: IncidentClaim): string {
  switch (inc.humanReview?.status) {
    case 'approved':
      return 'Approved by a human reviewer';
    case 'rejected':
      return 'Rejected by a human reviewer';
    case 'modified':
      return 'Edited and approved by a human reviewer';
    default:
      return 'Pending human review';
  }
}

const fmtDate = (raw?: string | number, withTime = false): string => {
  if (raw === undefined || raw === null || raw === '' || raw === 'unknown' || raw === 'recently') return '—';
  const ms = typeof raw === 'number' ? raw : Date.parse(raw);
  if (Number.isNaN(ms)) return String(raw);
  return new Date(ms).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
};

/** The tags shown on the card: the subject plus the manipulation techniques found. */
export function cardTags(inc: IncidentClaim): string[] {
  const tags = [DOMAIN_LABELS[inc.category] ?? String(inc.category)];
  for (const t of inc.detector?.manipulationTechniques ?? []) {
    const clean = String(t).replace(/_/g, ' ').trim();
    if (clean && tags.length < 3 && !tags.includes(clean)) tags.push(clean);
  }
  return tags.map((t) => t.charAt(0).toUpperCase() + t.slice(1));
}

const AGENT_FOR: Record<string, string> = {
  claim_detected: 'Claim Detector',
  claim_merged: 'Claim Detector',
  claim_dropped: 'Claim Detector',
  sightings_searched: 'Origin Tracer',
  origin_traced: 'Origin Tracer',
  spread_predicted: 'Spread Predictor',
  narrative_drafted: 'Narrative Drafter',
  narrative_no_evidence: 'Narrative Drafter',
  evidence_fetched: 'Evidence Fetcher',
  evidence_refreshed: 'Evidence Fetcher',
  review_required: 'Human review gate',
  review_approved: 'Human reviewer',
  review_rejected: 'Human reviewer',
  narrative_published: 'Human reviewer',
};

/** The rebuttal as the reader sees it: the text a reviewer approved wins over the draft. */
export function rebuttalOf(inc: IncidentClaim): string {
  return inc.humanReview?.editedRebuttal?.trim() || inc.ragDrafter?.counterNarrative?.fullRebuttal || '';
}

/* ────────────────────────── Detailed report (HTML) ────────────────────────── */

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const safeHref = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : '');
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u.slice(0, 30);
  }
};

export function buildReportHtml(inc: IncidentClaim, origin: string): string {
  const d = inc.detector;
  const o = inc.origin;
  const sp = inc.spread;
  const counter = inc.ragDrafter?.counterNarrative;
  const sources = inc.ragDrafter?.sources ?? [];
  const verdict = claimVerdict(inc);
  const vc = VERDICT_COLORS[verdict.tone];
  const id = counterNarrativeId(inc);
  const rebuttal = rebuttalOf(inc);
  const review = inc.humanReview;
  const trail = inc.auditTrail ?? [];
  const num = (n?: number) => (typeof n === 'number' ? n.toLocaleString('en-IN') : '—');

  const kv = (rows: Array<[string, unknown]>) =>
    `<table class="kv">${rows
      .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${v === '' || v === undefined || v === null ? '—' : v}</td></tr>`)
      .join('')}</table>`;

  const section = (n: number, title: string, body: string) =>
    `<section><h2><span class="n">${n}</span>${esc(title)}</h2>${body}</section>`;

  const claimBody = kv([
    ['Claim', `<strong>“${esc(inc.claimText)}”</strong>`],
    ['Subject', esc(DOMAIN_LABELS[inc.category] ?? inc.category)],
    ['Claim ID', `<code>${esc(inc.id)}</code>`],
    ['First seen via', esc([inc.ingestion?.platform, inc.ingestion?.authorHandle].filter(Boolean).join(' · '))],
    ['Language', esc(LANGUAGES.find((l) => l.code === inc.ingestion?.language)?.label ?? inc.ingestion?.language ?? '')],
    ['First observed', esc(fmtDate(o?.patientZero?.firstSeenTimestamp || inc.ingestion?.timestamp, true))],
  ]);

  const techniques = (d?.manipulationTechniques ?? []).map((t) => `<span class="chip">${esc(String(t).replace(/_/g, ' '))}</span>`).join(' ');
  const keywords = (d?.flaggedKeywords ?? []).map((t) => `<span class="chip alt">${esc(t)}</span>`).join(' ');
  const assessBody =
    kv([
      ['Verdict', `<b>${esc(verdict.label)}</b> <span class="muted">${esc(verdictBasis(inc))}</span>`],
      ['Severity', `<span class="sev">${esc(d?.severity ?? 'n/a')}</span>`],
      ['Detector confidence', d ? `${d.confidence}%` : '—'],
      ['Veracity score', d ? `${d.veracityScore} / 100 <span class="muted">(0 = true, 100 = fabricated)</span>` : '—'],
      ['Manipulation techniques', techniques || 'None recorded'],
      ['Flagged keywords', keywords || 'None recorded'],
    ]) + (d?.reasoning ? `<p class="note"><b>Reasoning.</b> ${esc(d.reasoning)}</p>` : '');

  const timelineRows = (o?.timeline ?? [])
    .map((t, i) => {
      const href = safeHref(t.url);
      return `<tr><td>${i + 1}</td><td>${esc(t.outlet || t.platform)}</td><td>${esc(t.platform)}</td><td>${esc(
        fmtDate(t.timestamp, true),
      )}</td><td>${href ? `<a href="${esc(href)}">open</a>` : '—'}</td></tr>`;
    })
    .join('');
  const originBody =
    (o?.summary ? `<p>${esc(o.summary)}</p>` : '<p class="muted">No provenance summary was recorded.</p>') +
    (timelineRows
      ? `<table class="grid"><thead><tr><th>#</th><th>Outlet</th><th>Platform</th><th>Seen</th><th>Link</th></tr></thead><tbody>${timelineRows}</tbody></table>`
      : '') +
    `<p class="small muted">These are the outlets our search found. It can miss posts, so this is not proof of the true origin or of how far the claim travelled.</p>`;

  const spreadBody = sp
    ? kv([
        ['Reproduction factor (R0)', sp.r0 ?? sp.r0ViralFactor ?? '—'],
        ['Current reach (est.)', `~ ${num(sp.currentReach)}`],
        ['Projected 6-hour reach, uncontained', `~ ${num(sp.projected6hReachUncontained)}`],
        ['Projected 6-hour reach, with counter-narrative', `~ ${num(sp.projected6hReachContained)}`],
        ['Reduction from containment', `${sp.reductionPercentage ?? 0}%`],
        ['Drivers', (sp.drivers ?? []).map(esc).join('<br>') || '—'],
      ])
    : '<p class="muted">Spread has not been modelled for this claim.</p>';

  const counterBody = counter
    ? `<div class="rebuttal">${esc(rebuttal)
        .split(/\n{2,}/)
        .map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`)
        .join('')}</div>
       <p class="small muted">${
         counter.ragConstraintPassed
           ? 'Grounded: every statement above was drafted only from the retrieved fact-checks listed in section 6.'
           : 'Not grounded: the drafter did not find enough evidence, so this text must not be published.'
       }</p>`
    : '<p class="muted">No counter-narrative was generated: no sufficiently matching fact-check was retrieved.</p>';

  const evidenceRows = sources
    .map((src, i) => {
      const href = safeHref(src.url);
      const kind = src.kind === 'fact_check' ? 'Fact-check' : src.kind === 'news' ? 'News report' : '';
      const how = SOURCE_TYPE_LABEL[sourceTypeOf({ id: src.id, text: '', source_type: src.sourceType })];
      return `<tr>
        <td>${i + 1}</td>
        <td><b>${esc(src.organization)}</b><br><span class="muted small">${esc([kind, how].filter(Boolean).join(' · '))}</span></td>
        <td>${esc(src.keyEvidenceQuote)}</td>
        <td class="nowrap">${esc(fmtDate(src.publishDate))}</td>
        <td class="nowrap">${href ? `<a href="${esc(href)}">${esc(hostOf(href))}</a>` : '—'}</td>
      </tr>`;
    })
    .join('');
  const evidenceBody = evidenceRows
    ? `<table class="grid"><thead><tr><th>#</th><th>Source</th><th>Key evidence</th><th>Published</th><th>Link</th></tr></thead><tbody>${evidenceRows}</tbody></table>`
    : '<p class="muted">No evidence was matched to this claim.</p>';

  const namedReviewer = review?.reviewedBy && !/^(—|-|backend review endpoint)$/i.test(review.reviewedBy.trim());
  const reviewBody = kv([
    ['Status', `<b>${esc(reviewStatusLabel(inc))}</b>`],
    ...(namedReviewer ? ([['Reviewed by', esc(review!.reviewedBy)]] as Array<[string, unknown]>) : []),
    ['Reviewed at', esc(review?.reviewedAt ? fmtDate(review.reviewedAt, true) : '—')],
  ]);

  const trailRows = trail
    .map(
      (e) => `<tr><td class="nowrap">${esc(fmtDate(e.timestamp, true))}</td><td>${esc(
        AGENT_FOR[e.action] ?? 'System',
      )}</td><td><code>${esc(e.action)}</code></td><td>${esc(e.details)}</td></tr>`,
    )
    .join('');
  const trailBody = trailRows
    ? `<table class="grid"><thead><tr><th>Time</th><th>Agent</th><th>Event</th><th>Details</th></tr></thead><tbody>${trailRows}</tbody></table>`
    : '<p class="muted">No audit events were recorded for this claim.</p>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>TruthLens Counter-Narrative Report ${esc(id)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Serif:wght@400;500;600;700&family=Noto+Sans+Devanagari:wght@400;600&family=Noto+Sans+Telugu:wght@400;600&display=swap" rel="stylesheet">
<style>
  @page { size: A4; margin: 16mm 14mm 18mm; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: ${INK}; background: #fff; font: 11.5px/1.6 ${FONT_STACK}; }
  .page { max-width: 780px; margin: 0 auto; padding: 8px 0; }
  header.top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 14px; border-bottom: 3px solid ${ACCENT}; }
  .brand { display: flex; align-items: center; gap: 12px; }
  .brand img { width: 44px; height: 44px; border-radius: 22%; }
  .brand .t { font-size: 20px; font-weight: 700; letter-spacing: -0.01em; }
  .brand .t span { color: ${ACCENT}; }
  .brand .s { font-size: 10.5px; color: ${MUTED}; letter-spacing: .08em; text-transform: uppercase; }
  .ref { text-align: right; font-size: 10.5px; color: ${MUTED}; }
  .ref b { display: block; font-size: 14px; color: ${ACCENT}; letter-spacing: .02em; }
  .hero { margin: 18px 0 8px; padding: 18px 20px; border: 1.5px solid ${ACCENT_LINE}; border-radius: 14px; background: ${ACCENT_SOFT}; break-inside: avoid; }
  .hero .lbl { font-size: 10px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase; color: ${ACCENT}; }
  .hero h1 { margin: 6px 0 12px; font-size: 21px; line-height: 1.35; font-weight: 700; }
  .badges { display: flex; flex-wrap: wrap; gap: 8px; }
  .badge { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; font-size: 11px; font-weight: 600; border: 1px solid ${ACCENT_LINE}; background: #fff; }
  .badge.v { background: ${vc.bg}; color: ${vc.fg}; border-color: ${vc.line}; font-size: 12.5px; }
  section { margin-top: 20px; }
  h2 { display: flex; align-items: center; gap: 10px; margin: 0 0 8px; padding-bottom: 5px; font-size: 14px; font-weight: 700; border-bottom: 1px solid ${ACCENT_LINE}; break-after: avoid; }
  h2 .n { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: ${ACCENT}; color: #fff; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; }
  table.kv th { width: 30%; text-align: left; vertical-align: top; padding: 5px 12px 5px 0; font-weight: 600; color: ${MUTED}; font-size: 11px; }
  table.kv td { padding: 5px 0; vertical-align: top; }
  table.kv tr { border-bottom: 1px dotted ${ACCENT_LINE}; }
  table.grid { margin-top: 8px; font-size: 10.5px; }
  table.grid th { text-align: left; background: ${ACCENT_SOFT}; color: ${ACCENT}; padding: 6px 8px; font-size: 10px; letter-spacing: .05em; text-transform: uppercase; border-bottom: 1.5px solid ${ACCENT_LINE}; }
  table.grid td { padding: 6px 8px; vertical-align: top; border-bottom: 1px solid #F3E2E6; }
  table.grid tr { break-inside: avoid; }
  .nowrap { white-space: nowrap; }
  .chip { display: inline-block; margin: 0 4px 3px 0; padding: 1px 9px; border-radius: 999px; font-size: 10.5px; background: ${ACCENT_SOFT}; color: ${ACCENT}; border: 1px solid ${ACCENT_LINE}; text-transform: capitalize; }
  .chip.alt { background: #F6EFF1; color: #5A4046; border-color: #E7D9DD; text-transform: none; }
  .sev { text-transform: capitalize; font-weight: 700; }
  .headline { margin: 4px 0 8px; font-size: 14.5px; font-weight: 700; color: ${ACCENT}; }
  .rebuttal { padding: 12px 16px; border-left: 4px solid ${ACCENT}; background: #FFF6F7; border-radius: 0 10px 10px 0; font-size: 12.5px; line-height: 1.7; }
  .rebuttal p { margin: 0 0 8px; } .rebuttal p:last-child { margin: 0; }
  .sandwich { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 12px 0; }
  .sandwich > div { padding: 10px 12px; border: 1px solid ${ACCENT_LINE}; border-radius: 10px; font-size: 11px; break-inside: avoid; }
  .sandwich b { display: block; margin-bottom: 3px; font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: ${ACCENT}; }
  .sandwich p { margin: 0; }
  .note { margin: 8px 0 0; padding: 9px 12px; background: #FAF4F5; border-radius: 8px; }
  .muted { color: ${MUTED}; } .small { font-size: 10px; }
  code { display: inline-block; vertical-align: top; line-height: 1.5; font-family: "Space Mono", ui-monospace, Consolas, monospace; font-size: 10px; word-break: break-all; }
  a { color: ${ACCENT}; text-decoration: none; }
  footer { margin-top: 26px; padding-top: 10px; border-top: 1px solid ${ACCENT_LINE}; font-size: 10px; color: ${MUTED}; display: flex; justify-content: space-between; gap: 16px; }
</style>
</head>
<body>
<div class="page">
  <header class="top">
    <div class="brand">
      <img src="${esc(origin)}/logo-orange.png" alt="">
      <div><div class="t">Truth<span>Lens</span></div><div class="s">Counter-Narrative Report</div></div>
    </div>
    <div class="ref"><b>${esc(id)}</b>Generated ${esc(fmtDate(Date.now(), true))}</div>
  </header>

  <div class="hero">
    <div class="lbl">Claim under review</div>
    <h1>“${esc(inc.claimText)}”</h1>
    <div class="badges">
      <span class="badge v">Verdict: ${esc(verdict.label)}</span>
      <span class="badge">Severity: ${esc(d?.severity ?? 'n/a')}</span>
      <span class="badge">Confidence: ${d ? `${d.confidence}%` : 'n/a'}</span>
      <span class="badge">${esc(reviewStatusLabel(inc))}</span>
    </div>
  </div>

  ${section(1, 'The claim', claimBody)}
  ${section(2, 'Assessment', assessBody)}
  ${section(3, 'Origin and sightings', originBody)}
  ${section(4, 'Spread forecast', spreadBody)}
  ${section(5, 'Counter-narrative', counterBody)}
  ${section(6, `Evidence used (${sources.length})`, evidenceBody)}
  ${section(7, 'Human review', reviewBody)}
  ${section(8, `Audit trail (${trail.length} events)`, trailBody)}

  <footer>
    <span>Generated by TruthLens. Machine-assisted analysis, reviewed by a human. Not an official fact-check: verify independently before redistribution.</span>
    <span class="nowrap">${esc(id)}</span>
  </footer>
</div>
</body>
</html>`;
}

/* ────────────────────────── PDF download ────────────────────────── */

const PDF_W = 794; // A4 width in CSS px
const PDF_H = 1123; // A4 height in CSS px
const PDF_FOOT = 44; // room kept for the footer on every page
const PDF_TOP_FIRST = 18; // the first page already carries the report header
const PDF_TOP_NEXT = 62; // later pages get a running header

const waitFor = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/**
 * Builds the detailed report and downloads it as a real PDF file (A4, several pages, running
 * header and page numbers, working links). The report is typeset as HTML and then drawn into the
 * PDF page by page, which is what lets Hindi, Marathi and Telugu claims render correctly; the
 * trade-off is that the text in the PDF is an image and cannot be selected.
 */
export async function downloadReportPdf(inc: IncidentClaim, origin = window.location.origin): Promise<void> {
  const [{ jsPDF }, h2cMod] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const html2canvas = (h2cMod as any).default ?? h2cMod;

  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = `position:fixed;left:-12000px;top:0;width:${PDF_W}px;height:${PDF_H}px;border:0;visibility:hidden`;
  document.body.appendChild(frame);

  try {
    await new Promise<void>((resolve) => {
      frame.onload = () => resolve();
      frame.srcdoc = buildReportHtml(inc, origin);
    });
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;

    // Page-sized layout for the capture instead of the screen/print layout.
    const style = doc.createElement('style');
    style.textContent = `html,body{width:${PDF_W}px;background:#fff} .page{max-width:none;padding:0 30px 8px}`;
    doc.head.appendChild(style);

    const fonts = (doc as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
    await Promise.race([fonts?.ready ?? Promise.resolve(), waitFor(4000)]);
    await Promise.all(Array.from(doc.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = () => r(null); }))));
    await waitFor(150);

    const total = Math.ceil(doc.documentElement.scrollHeight);
    const root = doc.querySelector('.page') as HTMLElement;
    const rootTop = root.getBoundingClientRect().top + win.scrollY;
    const topOf = (el: Element) => el.getBoundingClientRect().top + win.scrollY;

    // Places where a page may end: before a section, a table row, a paragraph. The first row of a
    // table (and of a list) is left out so a heading is never stranded at the foot of a page.
    const breaks = new Set<number>();
    root.querySelectorAll('section, footer, .sandwich, .rebuttal p:not(:first-child), table tbody tr:not(:first-child), table.kv tr:not(:first-child)').forEach((el) => {
      // A section starts after some empty margin; break inside it so the heading is not clipped.
      breaks.add(Math.round(topOf(el)) - (el.tagName === 'SECTION' ? 12 : 0));
    });
    const candidates = Array.from(breaks).sort((x, y) => x - y);

    const pages: Array<{ start: number; end: number; top: number }> = [];
    let start = Math.floor(rootTop) - 12;
    if (start < 0) start = 0;
    while (start < total - 2) {
      const first = pages.length === 0;
      const top = first ? PDF_TOP_FIRST : PDF_TOP_NEXT;
      const room = PDF_H - top - PDF_FOOT;
      const limit = start + room;
      let end: number;
      if (total <= limit) end = total;
      else {
        const fit = candidates.filter((y) => y > start + room * 0.3 && y <= limit);
        end = fit.length ? fit[fit.length - 1] : limit;
      }
      pages.push({ start, end, top });
      start = end;
    }

    const logoImg = await loadImage(`${origin}/logo-orange.png`);
    let logoData = '';
    if (logoImg) {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 96;
      const cx = c.getContext('2d')!;
      roundRect(cx, 0, 0, 96, 96, 22);
      cx.clip();
      cx.drawImage(logoImg, 0, 0, 96, 96);
      logoData = c.toDataURL('image/png');
    }

    const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
    const k = pdf.internal.pageSize.getWidth() / PDF_W; // px -> pt
    const id = counterNarrativeId(inc);
    const hex = (h: string): [number, number, number] => [
      parseInt(h.slice(1, 3), 16),
      parseInt(h.slice(3, 5), 16),
      parseInt(h.slice(5, 7), 16),
    ];
    const links = Array.from(doc.querySelectorAll('a[href]')).map((a) => {
      const r = a.getBoundingClientRect();
      return { url: (a as HTMLAnchorElement).href, x: r.left, y: r.top + win.scrollY, w: r.width, h: r.height };
    });

    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      const h = pg.end - pg.start;
      const shot: HTMLCanvasElement = await html2canvas(doc.body, {
        scale: 2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false,
        windowWidth: PDF_W,
        width: PDF_W,
        x: 0,
        y: pg.start,
        height: h,
      });
      if (i > 0) pdf.addPage();
      pdf.addImage(shot.toDataURL('image/jpeg', 0.93), 'JPEG', 0, pg.top * k, PDF_W * k, h * k, undefined, 'FAST');

      for (const l of links) {
        if (l.y >= pg.start && l.y + l.h <= pg.end + 1 && /^https?:/i.test(l.url)) {
          pdf.link(l.x * k, (pg.top + l.y - pg.start) * k, l.w * k, l.h * k, { url: l.url });
        }
      }

      // Running header (pages after the first) and footer (every page).
      pdf.setFont('helvetica', 'normal');
      if (i > 0) {
        if (logoData) pdf.addImage(logoData, 'PNG', 30 * k, 16 * k, 28 * k, 28 * k);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(12);
        pdf.setTextColor(...hex(ACCENT));
        pdf.text('TruthLens', (logoData ? 66 : 30) * k, 35 * k);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(...hex(MUTED));
        pdf.text(`Counter-Narrative Report  |  ${id}`, (PDF_W - 30) * k, 35 * k, { align: 'right' });
        pdf.setDrawColor(...hex(ACCENT_LINE));
        pdf.setLineWidth(0.8);
        pdf.line(30 * k, 50 * k, (PDF_W - 30) * k, 50 * k);
      }
      pdf.setDrawColor(...hex(ACCENT_LINE));
      pdf.setLineWidth(0.8);
      pdf.line(30 * k, (PDF_H - 34) * k, (PDF_W - 30) * k, (PDF_H - 34) * k);
      pdf.setFontSize(8);
      pdf.setTextColor(...hex(MUTED));
      pdf.text('TruthLens  |  Machine-assisted analysis, not an official fact-check', 30 * k, (PDF_H - 20) * k);
      pdf.text(`${id}  |  Page ${i + 1} of ${pages.length}`, (PDF_W - 30) * k, (PDF_H - 20) * k, { align: 'right' });
    }

    pdf.setProperties({
      title: `TruthLens Counter-Narrative Report ${id}`,
      subject: 'Fact-check report',
      creator: 'TruthLens',
    });
    pdf.save(reportFileName(inc));
  } finally {
    frame.remove();
  }
}

export const reportFileName = (inc: IncidentClaim) => `truthlens-report-${counterNarrativeId(inc)}.pdf`;

/* ────────────────────────── Shareable image card ────────────────────────── */

const CARD_W = 1080;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Wraps text to a width and caps it at `maxLines`, ending the last line with an ellipsis. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let line = '';
  const push = () => {
    if (line) lines.push(line);
    line = '';
  };
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      line = test;
      continue;
    }
    push();
    if (ctx.measureText(word).width > maxWidth) {
      // A single very long word (or a script without spaces): break it by character.
      let chunk = '';
      for (const ch of word) {
        if (ctx.measureText(chunk + ch).width > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else chunk += ch;
      }
      line = chunk;
    } else line = word;
  }
  push();
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.replace(/[\s,.;:]+$/, '')}…`;
  return kept;
}

function firstSentences(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('। '));
  return end > maxChars * 0.5 ? cut.slice(0, end + 1) : cut;
}

async function drawDottedWorld(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  try {
    const [{ geoContains }, { feature }, topoMod] = await Promise.all([
      import('d3-geo'),
      import('topojson-client'),
      import('world-atlas/land-110m.json'),
    ]);
    const topo: any = (topoMod as any).default ?? topoMod;
    const land: any = feature(topo, topo.objects.land);
    const step = 3.4;
    const lonSpan = 360;
    const latTop = 78;
    const latBottom = -56;
    const latSpan = latTop - latBottom;
    for (let lat = latTop; lat >= latBottom; lat -= step) {
      for (let lon = -180; lon < 180; lon += step) {
        if (!geoContains(land, [lon, lat])) continue;
        const px = x + ((lon + 180) / lonSpan) * w;
        const py = y + ((latTop - lat) / latSpan) * h;
        // Fade the map out towards the left so it never competes with the text.
        const fade = Math.min(1, Math.max(0, (px - x) / (w * 0.55)));
        ctx.fillStyle = `rgba(125, 98, 106, ${0.30 * fade})`;
        ctx.fillRect(px, py, 4.4, 4.4);
      }
    }
  } catch {
    /* The map is decoration only. */
  }
}

/** Draws the card for one claim and returns the canvas. */
export async function renderShareCard(inc: IncidentClaim, origin = window.location.origin): Promise<HTMLCanvasElement> {
  try {
    await Promise.all([
      document.fonts.load(`400 30px "IBM Plex Serif"`),
      document.fonts.load(`600 30px "IBM Plex Serif"`),
      document.fonts.load(`700 30px "IBM Plex Serif"`),
    ]);
  } catch {
    /* fall back to the stack's next font */
  }

  const font = (weight: number, px: number) => `${weight} ${px}px ${FONT_STACK}`;
  const M = 64;
  const PANEL_H = 300;

  // Lay the card out first (with an off-screen context) so the canvas can be the right height.
  const probe = document.createElement('canvas').getContext('2d')!;
  const claimText = `“${inc.claimText.replace(/^["“]|["”]$/g, '')}”`;
  const claimWidth = 640;
  let size = 62;
  let lines: string[] = [];
  for (; size >= 36; size -= 3) {
    probe.font = font(700, size);
    lines = wrapText(probe, claimText, claimWidth, 5);
    if (lines.length <= 4 && !lines[lines.length - 1].endsWith('…')) break;
  }
  const lineH = Math.round(size * 1.22);
  const claimBottom = 340 + Math.min(lines.length, 5) * lineH;
  const panelTop = Math.max(claimBottom + 70, 640);
  const tagsTop = panelTop + PANEL_H + 28 + PANEL_H + 44;
  const footerTop = tagsTop + 196;
  const CARD_H = footerTop + 176;

  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d')!;

  const verdict = claimVerdict(inc);
  const vc = VERDICT_COLORS[verdict.tone];
  const counter = inc.ragDrafter?.counterNarrative;
  const sources = inc.ragDrafter?.sources ?? [];
  const id = counterNarrativeId(inc);

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, CARD_H);
  bg.addColorStop(0, '#FFFFFF');
  bg.addColorStop(1, '#FFF3F5');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  await drawDottedWorld(ctx, 470, 168, 612, 228);

  // Header
  const logo = await loadImage(`${origin}/logo-orange.png`);
  if (logo) {
    ctx.save();
    roundRect(ctx, M, 52, 84, 84, 20);
    ctx.clip();
    ctx.drawImage(logo, M, 52, 84, 84);
    ctx.restore();
  }
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  ctx.font = font(400, 34);
  ctx.fillText('Fact-Check Report', M + 112, 94);
  const fcW = ctx.measureText('Fact-Check Report').width;
  ctx.fillStyle = ACCENT_LINE;
  ctx.fillRect(M + 112 + fcW + 24, 68, 3, 52);
  ctx.fillStyle = ACCENT;
  ctx.font = font(700, 34);
  ctx.fillText('TruthLens', M + 112 + fcW + 48, 94);

  // Checked-on pill
  const pillW = 292;
  const pillX = CARD_W - M - pillW;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, pillX, 50, pillW, 88, 44);
  ctx.fill();
  ctx.strokeStyle = ACCENT_LINE;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(pillX + 52, 94, 22, 0, Math.PI * 2);
  ctx.moveTo(pillX + 52, 80);
  ctx.lineTo(pillX + 52, 94);
  ctx.lineTo(pillX + 62, 100);
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = font(400, 23);
  ctx.fillText('Checked on:', pillX + 90, 79);
  ctx.font = font(600, 27);
  ctx.fillText(fmtDate(Date.now()), pillX + 90, 108);

  // "Claim" chip
  ctx.fillStyle = ACCENT_SOFT;
  roundRect(ctx, M, 188, 232, 76, 38);
  ctx.fill();
  ctx.fillStyle = ACCENT;
  // megaphone
  ctx.beginPath();
  ctx.moveTo(M + 36, 216);
  ctx.lineTo(M + 56, 216);
  ctx.lineTo(M + 82, 200);
  ctx.lineTo(M + 82, 252);
  ctx.lineTo(M + 56, 236);
  ctx.lineTo(M + 36, 236);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(M + 44, 236, 10, 18);
  ctx.font = font(600, 38);
  ctx.fillText('Claim', M + 104, 227);

  // Claim text
  ctx.textBaseline = 'alphabetic';
  ctx.font = font(700, size);
  ctx.fillStyle = INK;
  let y = 340;
  for (const l of lines.slice(0, 5)) {
    ctx.fillText(l, M, y);
    y += lineH;
  }

  // Verdict pill
  const vw = 300;
  const vh = 112;
  const vx = CARD_W - M - vw;
  const vy = Math.max(430, claimBottom - 120);
  ctx.fillStyle = vc.bg;
  roundRect(ctx, vx, vy, vw, vh, 56);
  ctx.fill();
  ctx.strokeStyle = vc.line;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = vc.fg;
  ctx.beginPath();
  ctx.arc(vx + 62, vy + vh / 2, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (verdict.tone === 'unproven') {
    ctx.moveTo(vx + 50, vy + vh / 2);
    ctx.lineTo(vx + 74, vy + vh / 2);
  } else {
    ctx.moveTo(vx + 50, vy + vh / 2 + 1);
    ctx.lineTo(vx + 59, vy + vh / 2 + 11);
    ctx.lineTo(vx + 76, vy + vh / 2 - 10);
  }
  ctx.stroke();
  ctx.fillStyle = vc.fg;
  ctx.font = font(400, 26);
  ctx.fillText('Verdict', vx + 112, vy + 46);
  ctx.font = font(700, 44);
  ctx.fillText(verdict.label, vx + 112, vy + 92);

  const panel = (top: number, height: number, icon: 'doc' | 'shield', title: string, body: string, foot?: string) => {
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, M, top, CARD_W - M * 2, height, 30);
    ctx.fill();
    ctx.strokeStyle = ACCENT_LINE;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // icon
    ctx.fillStyle = ACCENT;
    if (icon === 'doc') {
      roundRect(ctx, M + 34, top + 34, 46, 58, 8);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      for (let i = 0; i < 3; i++) ctx.fillRect(M + 44, top + 48 + i * 13, 26, 4);
    } else {
      ctx.beginPath();
      ctx.moveTo(M + 57, top + 32);
      ctx.lineTo(M + 84, top + 42);
      ctx.lineTo(M + 84, top + 66);
      ctx.quadraticCurveTo(M + 84, top + 88, M + 57, top + 98);
      ctx.quadraticCurveTo(M + 30, top + 88, M + 30, top + 66);
      ctx.lineTo(M + 30, top + 42);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(M + 45, top + 66);
      ctx.lineTo(M + 54, top + 76);
      ctx.lineTo(M + 70, top + 56);
      ctx.stroke();
    }

    ctx.fillStyle = ACCENT;
    ctx.font = font(700, 40);
    ctx.fillText(title, M + 108, top + 76);

    ctx.fillStyle = INK;
    ctx.font = font(400, 31);
    const bodyLines = wrapText(ctx, body, CARD_W - M * 2 - 72 - 70, foot ? 3 : 4);
    let by = top + 134;
    for (const l of bodyLines) {
      ctx.fillText(l, M + 36, by);
      by += 45;
    }
    if (foot) {
      ctx.fillStyle = MUTED;
      ctx.font = font(400, 25);
      const footLines = wrapText(ctx, foot, CARD_W - M * 2 - 72 - 70, 1);
      ctx.fillText(footLines[0] ?? '', M + 36, top + height - 28);
    }

    // chevron
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(CARD_W - M - 56, top + height / 2 - 16);
    ctx.lineTo(CARD_W - M - 40, top + height / 2);
    ctx.lineTo(CARD_W - M - 56, top + height / 2 + 16);
    ctx.stroke();
  };

  const evidenceQuote = sources[0]?.keyEvidenceQuote
    ? firstSentences(sources[0].keyEvidenceQuote, 230)
    : 'No evidence was matched to this claim.';
  const orgs = Array.from(new Set(sources.map((s) => s.organization).filter(Boolean))).slice(0, 3);
  const evidenceFoot = sources.length
    ? `${sources.length} source${sources.length === 1 ? '' : 's'}${orgs.length ? ` · ${orgs.join(', ')}` : ''}`
    : undefined;
  panel(panelTop, PANEL_H, 'doc', 'Evidence Used', evidenceQuote, evidenceFoot);

  const rebuttal = rebuttalOf(inc);
  const narrative = rebuttal
    ? firstSentences(rebuttal, 250)
    : 'No counter-narrative was generated for this claim.';
  panel(panelTop + PANEL_H + 28, PANEL_H, 'shield', 'Counter Narrative', narrative);

  // Tags + reference
  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.moveTo(M + 6, tagsTop + 6);
  ctx.lineTo(M + 40, tagsTop + 6);
  ctx.lineTo(M + 56, tagsTop + 26);
  ctx.lineTo(M + 40, tagsTop + 46);
  ctx.lineTo(M + 6, tagsTop + 46);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(M + 18, tagsTop + 26, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = font(700, 34);
  ctx.fillText('Tags', M + 76, tagsTop + 38);

  let tx = M;
  const ty = tagsTop + 76;
  ctx.font = font(400, 26);
  for (const tag of cardTags(inc)) {
    const w = ctx.measureText(tag).width + 48;
    if (tx + w > M + 600) break;
    ctx.fillStyle = ACCENT_SOFT;
    roundRect(ctx, tx, ty, w, 62, 31);
    ctx.fill();
    ctx.fillStyle = INK;
    ctx.fillText(tag, tx + 24, ty + 41);
    tx += w + 14;
  }

  const idW = 360;
  const idX = CARD_W - M - idW;
  ctx.fillStyle = '#FFFFFF';
  roundRect(ctx, idX, tagsTop - 14, idW, 166, 30);
  ctx.fill();
  ctx.strokeStyle = ACCENT;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = font(600, 25);
  ctx.fillText('Counter Narrative ID', idX + 34, tagsTop + 38);
  ctx.fillStyle = ACCENT_SOFT;
  roundRect(ctx, idX + 22, tagsTop + 66, idW - 44, 64, 20);
  ctx.fill();
  ctx.fillStyle = INK;
  ctx.font = font(700, 33);
  ctx.textAlign = 'center';
  ctx.fillText(id, idX + idW / 2, tagsTop + 109);
  ctx.textAlign = 'left';

  // Footer: site logo + name, then the review status
  const fy = footerTop;
  ctx.strokeStyle = ACCENT_LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, fy);
  ctx.lineTo(CARD_W - M, fy);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = font(700, 36);
  const brandW = ctx.measureText('TruthLens').width;
  const logoSz = 64;
  const groupW = (logo ? logoSz + 18 : 0) + brandW;
  let gx = (CARD_W - groupW) / 2;
  if (logo) {
    ctx.save();
    roundRect(ctx, gx, fy + 34, logoSz, logoSz, 16);
    ctx.clip();
    ctx.drawImage(logo, gx, fy + 34, logoSz, logoSz);
    ctx.restore();
    gx += logoSz + 18;
  }
  ctx.fillStyle = ACCENT;
  ctx.textAlign = 'left';
  ctx.fillText('TruthLens', gx, fy + 34 + logoSz / 2 + 1);

  ctx.textAlign = 'center';
  ctx.fillStyle = MUTED;
  ctx.font = font(400, 22);
  ctx.fillText(`${reviewStatusLabel(inc)} · Machine-assisted, not an official fact-check`, CARD_W / 2, fy + 134);
  ctx.textAlign = 'left';

  return canvas;
}

export const cardFileName = (inc: IncidentClaim) => `truthlens-fact-check-${counterNarrativeId(inc)}.png`;

export const canvasToBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'),
  );
