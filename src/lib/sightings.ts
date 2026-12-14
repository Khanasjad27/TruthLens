/**
 * "Where it appeared": the real outlets that carried a claim, in time order.
 *
 * Replaces the old decorative hotspot map. Everything here comes from the
 * Origin Tracer's list of sightings (outlet, platform, link, time). Nothing is
 * invented: a sighting with no usable time is listed without one, and a claim
 * with no sightings says so.
 *
 * Kept free of React so the rules can be tested on their own
 * (npm run test:sightings).
 */

export interface RawSighting {
  outlet?: string;
  platform?: string;
  url?: string;
  timestamp?: string;
}

export interface SightingRow {
  key: string;
  outlet: string;
  platform: string;
  /** Only http(s) links are kept: feed data is not trusted to be a safe URL. */
  url: string;
  /** Milliseconds since epoch, or null when the source gave no usable time. */
  at: number | null;
  /** Time after the first dated sighting, or null when this one has no time. */
  offsetMs: number | null;
  /** Where to draw it on a 0..1 track from first to latest sighting, or null when undated. */
  position: number | null;
  first: boolean;
}

export interface SightingSummary {
  rows: SightingRow[];
  datedCount: number;
  firstAt: number | null;
  lastAt: number | null;
  /** Time from the first to the latest dated sighting. */
  spanMs: number;
  platforms: string[];
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function parseSightingTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

export function safeSightingUrl(u: unknown): string {
  return typeof u === 'string' && /^https?:\/\//i.test(u.trim()) ? u.trim() : '';
}

const PLATFORM_LABELS: Record<string, string> = {
  rss: 'RSS',
  news: 'News site',
  newsapi: 'News site',
  youtube: 'YouTube',
  x: 'X',
  twitter: 'X',
  telegram: 'Telegram',
  reddit: 'Reddit',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  whatsapp: 'WhatsApp',
  manual: 'Typed by hand',
};

export function platformLabel(platform: unknown): string {
  const p = typeof platform === 'string' ? platform.trim().toLowerCase() : '';
  if (!p) return 'Unknown';
  return PLATFORM_LABELS[p] ?? p.charAt(0).toUpperCase() + p.slice(1);
}

/** "+12 min", "+3 h 20 min", "+2 d 4 h": how long after the first sighting. */
export function formatOffset(ms: number): string {
  if (ms < MIN) return ms <= 0 ? 'same time' : '+<1 min';
  return '+' + formatDuration(ms);
}

/** "45 min", "3 h 20 min", "2 d 4 h". */
export function formatDuration(ms: number): string {
  if (ms < MIN) return '<1 min';
  if (ms < HOUR) return `${Math.round(ms / MIN)} min`;
  if (ms < 2 * DAY) {
    const h = Math.floor(ms / HOUR);
    const m = Math.round((ms - h * HOUR) / MIN);
    return m > 0 && m < 60 ? `${h} h ${m} min` : `${m === 60 ? h + 1 : h} h`;
  }
  const d = Math.floor(ms / DAY);
  const h = Math.round((ms - d * DAY) / HOUR);
  return h > 0 && h < 24 ? `${d} d ${h} h` : `${h === 24 ? d + 1 : d} d`;
}

export function buildSightings(timeline: RawSighting[] | undefined | null): SightingSummary {
  const items = (Array.isArray(timeline) ? timeline : []).filter(
    (s) => s && typeof s === 'object',
  );

  // Dated sightings first, earliest to latest; undated ones keep their order after them.
  const decorated = items.map((s, i) => ({ s, i, at: parseSightingTime(s.timestamp) }));
  decorated.sort((a, b) => {
    if (a.at !== null && b.at !== null) return a.at - b.at || a.i - b.i;
    if (a.at !== null) return -1;
    if (b.at !== null) return 1;
    return a.i - b.i;
  });

  const dated = decorated.filter((d) => d.at !== null) as Array<(typeof decorated)[number] & { at: number }>;
  const firstAt = dated.length ? dated[0].at : null;
  const lastAt = dated.length ? dated[dated.length - 1].at : null;
  const spanMs = firstAt !== null && lastAt !== null ? lastAt - firstAt : 0;

  const rows: SightingRow[] = decorated.map((d, idx) => ({
    key: `${idx}-${d.s.outlet ?? ''}-${d.s.url ?? ''}`,
    outlet: (d.s.outlet ?? '').trim() || 'Unknown outlet',
    platform: platformLabel(d.s.platform),
    url: safeSightingUrl(d.s.url),
    at: d.at,
    offsetMs: d.at !== null && firstAt !== null ? d.at - firstAt : null,
    position: d.at === null || firstAt === null ? null : spanMs > 0 ? (d.at - firstAt) / spanMs : 0.5,
    first: idx === 0,
  }));

  const platforms: string[] = [];
  for (const r of rows) if (!platforms.includes(r.platform)) platforms.push(r.platform);

  return { rows, datedCount: dated.length, firstAt, lastAt, spanMs, platforms };
}
