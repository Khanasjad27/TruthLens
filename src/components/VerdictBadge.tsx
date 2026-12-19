import React from 'react';
import { CheckCircle2, HelpCircle, ShieldAlert, XCircle } from 'lucide-react';
import { IncidentClaim } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { VERDICT_COLORS, claimVerdict, verdictBasis } from '../lib/counterNarrativeShare';

const ICON = {
  false: XCircle,
  manipulated: ShieldAlert,
  misleading: ShieldAlert,
  unproven: HelpCircle,
  true: CheckCircle2,
} as const;

/** The claim's verdict (True / False / Misleading / Unverified) as a coloured label. */
export const VerdictBadge: React.FC<{ incident: IncidentClaim; showConfidence?: boolean; className?: string }> = ({
  incident,
  showConfidence = true,
  className = '',
}) => {
  const { tr } = useLanguage();
  const v = claimVerdict(incident);
  const c = VERDICT_COLORS[v.tone];
  const Icon = ICON[v.tone];
  const conf = incident.detector?.confidence;
  return (
    <span
      title={tr(verdictBasis(incident))}
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[12.5px] font-semibold ${className}`}
      style={{ color: c.fg, background: c.bg, borderColor: c.line }}
    >
      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
      {tr('Verdict')}: {tr(v.label)}
      {showConfidence && v.tone !== 'unproven' && typeof conf === 'number' && (
        <span className="font-normal opacity-80">· {conf}% {tr('confidence')}</span>
      )}
    </span>
  );
};
