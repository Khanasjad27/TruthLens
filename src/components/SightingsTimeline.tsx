import React, { useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import type { IncidentClaim } from '../types';
import { LANGUAGES } from '../i18n/translations';
import { useLanguage } from '../context/LanguageContext';
import { buildSightings, formatDuration, formatOffset } from '../lib/sightings';

const whenText = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/**
 * Where a claim actually appeared: the outlets the Origin Tracer found carrying it,
 * earliest first, with their platform, link and how long after the first one they
 * appeared. All of it is real data; nothing here is estimated.
 */
export const SightingsTimeline: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const { tr } = useLanguage();
  const summary = useMemo(() => buildSightings(incident.origin?.timeline), [incident.origin?.timeline]);
  const { rows, datedCount, firstAt, lastAt, spanMs, platforms } = summary;

  const langCode = incident.ingestion?.language;
  const langLabel = langCode ? LANGUAGES.find((l) => l.code === langCode)?.label ?? langCode : '';
  const rewordings = incident.origin?.aliases?.length ?? 0;

  if (rows.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-center px-6 py-10">
        <div className="max-w-md space-y-1.5">
          <div className="text-sm font-semibold text-[var(--page-fg)]">{tr('No other outlets recorded yet')}</div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {tr(
              'The search did not find this claim anywhere else. That does not prove it appeared nowhere: the search can miss posts.',
            )}
          </p>
        </div>
      </div>
    );
  }

  const chip =
    'px-2 py-0.5 rounded-md bg-[var(--bg-sunken)] border border-[var(--border-subtle)] text-[11px] text-[var(--page-fg)]';

  return (
    <div className="flex-1 flex flex-col gap-3 min-h-0">
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
        <span className={chip}>
          <b>{rows.length}</b> {tr(rows.length === 1 ? 'outlet' : 'outlets')}
        </span>
        {firstAt !== null && (
          <span className={chip}>
            {tr('First seen')}: <b>{whenText(firstAt)}</b>
          </span>
        )}
        {datedCount > 1 && (
          <span className={chip}>
            {tr('Spread over')}: <b>{spanMs > 0 ? formatDuration(spanMs) : tr('about the same time')}</b>
          </span>
        )}
        {platforms.length > 0 && (
          <span className={chip}>
            {tr('On')}: <b>{platforms.join(', ')}</b>
          </span>
        )}
        {langLabel && (
          <span className={chip}>
            {tr('Original post')}: <b>{tr(langLabel)}</b>
          </span>
        )}
        {rewordings > 0 && (
          <span className={chip}>
            <b>{rewordings}</b> {tr(rewordings === 1 ? 'rewording merged' : 'rewordings merged')}
          </span>
        )}
      </div>

      {/* Time track: each dot is one outlet, placed by when it carried the claim. */}
      {datedCount > 0 && (
        <div className="px-3">
          <div className="relative h-9" aria-hidden="true">
            <div className="absolute left-0 right-0 top-1/2 h-px bg-[var(--border-strong)]" />
            {rows
              .filter((r) => r.position !== null)
              .map((r) => (
                <span
                  key={r.key}
                  title={`${r.outlet} · ${r.platform}${r.offsetMs !== null ? ` · ${r.first ? tr('first seen') : formatOffset(r.offsetMs)}` : ''}`}
                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${
                    r.first
                      ? 'w-4 h-4 bg-[#EF4444] border-[#FCA5A5]'
                      : 'w-3 h-3 bg-[var(--accent-primary)] border-[var(--bg-surface)]'
                  }`}
                  style={{ left: `${(r.position ?? 0) * 100}%` }}
                />
              ))}
          </div>
          <div className="flex justify-between text-[10px] text-[var(--text-muted)] -mt-1">
            <span>{firstAt !== null ? whenText(firstAt) : ''}</span>
            <span>{datedCount > 1 && lastAt !== null && spanMs > 0 ? whenText(lastAt) : ''}</span>
          </div>
        </div>
      )}

      <ol className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-lg bg-[var(--bg-sunken)] overflow-y-auto max-h-[190px]">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-3 px-3 py-2">
            <span
              className={`shrink-0 w-2.5 h-2.5 rounded-full ${
                r.first ? 'bg-[#EF4444]' : 'bg-[var(--accent-primary)]'
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-[var(--page-fg)] truncate">{r.outlet}</div>
              <div className="text-[11px] text-[var(--text-muted)]">{r.platform}</div>
            </div>
            <div className="shrink-0 text-right">
              {r.first && (
                <div className="text-[10px] font-semibold uppercase tracking-wide text-[#EF4444]">
                  {tr('First on record')}
                </div>
              )}
              <div className="text-[11.5px] font-mono-code text-[var(--text-muted)]">
                {r.at === null ? tr('time not stated') : r.first ? whenText(r.at) : formatOffset(r.offsetMs ?? 0)}
              </div>
            </div>
            {r.url && (
              <a
                href={r.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${tr('Open')} ${r.outlet}`}
                className="shrink-0 text-[var(--accent-primary)] hover:opacity-80"
              >
                <ExternalLink size={13} />
              </a>
            )}
          </li>
        ))}
      </ol>

      <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
        {tr(
          'These are the outlets our search found. It can miss posts, so this is not proof of the true origin or of how far the claim travelled.',
        )}
      </p>
    </div>
  );
};
