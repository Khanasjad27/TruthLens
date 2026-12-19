import React from 'react';
import { Timer } from 'lucide-react';
import { AgentKey, IncidentClaim } from '../types';
import { useLanguage } from '../context/LanguageContext';

/** The pipeline's time budget for one item, in seconds. */
export const PIPELINE_BUDGET_S = 30;

const fmt = (s: number) => `${s.toFixed(1)} s`;

interface AgentTimeProps {
  incident?: IncidentClaim;
  /** The agents whose result this page shows, in the order they should appear. */
  agents: Array<{ key: AgentKey; label: string }>;
}

/**
 * How long the agents behind a page took on the claim being shown, plus the whole pipeline
 * against the 30-second budget. Sits next to the page heading.
 */
export const AgentTime: React.FC<AgentTimeProps> = ({ incident, agents }) => {
  const { tr } = useLanguage();
  const timings = incident?.agentTimings;
  if (!incident) return null;

  if (!timings) {
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)]" title={tr('This claim was processed before agent timings were saved.')}>
        <Timer className="w-3.5 h-3.5" aria-hidden="true" /> {tr('Timing not recorded for this claim')}
      </span>
    );
  }

  const shown = agents.filter((a) => typeof timings[a.key] === 'number');
  const total = Object.values(timings).reduce<number>((a, b) => a + (typeof b === 'number' ? b : 0), 0);
  const within = total <= PIPELINE_BUDGET_S;

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label={tr('Agent processing time')}>
      {shown.map((a) => (
        <span
          key={a.key}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/8 text-[11.5px] font-semibold text-[var(--accent-primary)]"
        >
          <Timer className="w-3 h-3" aria-hidden="true" />
          {tr(a.label)} <span className="font-mono-code">{fmt(timings[a.key] as number)}</span>
        </span>
      ))}
      <span
        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11.5px] font-semibold ${
          within
            ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
            : 'border-amber-500/40 bg-amber-500/14 text-amber-800 dark:text-amber-300'
        }`}
        title={tr('Total time all agents took on this claim')}
      >
        {tr('Total')} <span className="font-mono-code">{fmt(total)}</span> / {PIPELINE_BUDGET_S} s
      </span>
    </div>
  );
};
