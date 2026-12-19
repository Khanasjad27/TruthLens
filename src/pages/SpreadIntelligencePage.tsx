import React, { useMemo, useState } from 'react';
import { ChevronDown, Clock, MapPin, Share2 } from 'lucide-react';
import { IncidentClaim, MainAppPage } from '../types';
import { claimRelativeAge, formatReach, severityOf } from '../lib/ui';
import { NetworkGraphVisualizer } from '../components/NetworkGraphVisualizer';
import { SightingsTimeline } from '../components/SightingsTimeline';
import { SightingsMap } from '../components/SightingsMap';
import { useLanguage } from '../context/LanguageContext';
import { AgentTime } from '../components/AgentTime';

interface SpreadIntelligencePageProps {
  currentIncident?: IncidentClaim;
  incidents?: IncidentClaim[];
  setCurrentIncidentId?: (id: string) => void;
  setPage?: (p: MainAppPage) => void;
}

export const SpreadIntelligencePage: React.FC<SpreadIntelligencePageProps> = ({
  currentIncident,
  incidents = [],
  setCurrentIncidentId,
  setPage,
}) => {
  const { tr } = useLanguage();
  const [mapMode, setMapMode] = useState<'sightings' | 'map' | 'graph'>('sightings');
  const [hoverStep, setHoverStep] = useState<number | null>(null);

  const spread = currentIncident?.spread;
  const sev = severityOf(currentIncident);

  // Derive normalized propagation risk percentage honestly from real r0 or severity
  const riskPct = useMemo(() => {
    if (!currentIncident) return 0;
    const r0 = spread?.r0 ?? spread?.r0ViralFactor;
    if (typeof r0 === 'number' && r0 > 0) {
      return Math.min(98, Math.max(12, Math.round((r0 / 4.5) * 100)));
    }
    if (sev === 'critical') return 92;
    if (sev === 'high') return 78;
    if (sev === 'medium') return 52;
    return 24;
  }, [currentIncident, spread, sev]);

  const riskLabel = riskPct >= 70 ? 'High Risk' : riskPct >= 40 ? 'Medium Risk' : 'Low Risk';
  const riskColor = riskPct >= 70 ? '#EF4444' : riskPct >= 40 ? '#F59E0B' : 'var(--accent-primary)';

  // Gauge arc math (240 deg sweep from -210 deg to +30 deg)
  const r = 60;
  const circ = 2 * Math.PI * r;
  const arcLen = circ * (240 / 360);
  const fillLen = (riskPct / 100) * arcLen;

  // Projected trajectory points (0h -> 6h)
  const projPoints = useMemo(() => {
    const start = Math.max(100, spread?.currentReach ?? 1000);
    const endUncontained = Math.max(start, spread?.projected6hReachUncontained ?? start);
    const endContained = Math.max(start, spread?.projected6hReachContained ?? start);
    const steps = 7;
    const out: Array<{ hour: string; uncontained: number; contained: number }> = [];
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const easePow = Math.pow(t, 1.85);
      const u = Math.round(start + (endUncontained - start) * easePow);
      const c = Math.round(start + (endContained - start) * Math.pow(t, 0.8));
      out.push({ hour: `${i}h`, uncontained: u, contained: c });
    }
    return out;
  }, [spread]);

  if (!currentIncident) {
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
            {tr('Spread Intelligence')}
          </h1>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Predict and analyze the propagation risk of claims')}
          </p>
        </div>
        <div className="premium-card p-10 text-center space-y-3">
          <p className="text-sm text-[var(--text-muted)]">
            {tr('Select a claim to compute propagation risk, reach curve, and key amplification factors.')}
          </p>
          {setPage && (
            <button
              type="button"
              onClick={() => setPage('live_claims')}
              className="px-4 py-2 rounded-lg bg-[var(--accent-primary)] text-[var(--accent-fg)] text-xs font-semibold cursor-pointer"
            >
              {tr('Browse Live Claims')}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Factor rows grounded in real spread.drivers & detector metrics
  const factorRows: Array<{ label: string; level: string; color: string }> =
    spread?.drivers && spread.drivers.length > 0
      ? spread.drivers.slice(0, 4).map((drv, idx) => {
          const lower = drv.toLowerCase();
          const isHigh = lower.includes('high') || lower.includes('bot') || lower.includes('spike') || idx === 0;
          const isMed = !isHigh && (lower.includes('moderate') || idx <= 2);
          return {
            label: drv,
            level: isHigh ? 'High' : isMed ? 'Moderate' : 'Low',
            color: isHigh ? 'text-rose-600 dark:text-rose-400' : isMed ? 'text-amber-700 dark:text-amber-400' : 'text-[var(--accent-primary)]',
          };
        })
      : [
          {
            label: 'Reproduction Factor (R0)',
            level: `${(spread?.r0 ?? spread?.r0ViralFactor ?? 1.2).toFixed(1)}x`,
            color: riskPct >= 70 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400',
          },
          {
            label: 'Coordinated Amplification',
            level: `${currentIncident.origin?.coordinatedNetworkScore ?? 0}/100`,
            color:
              (currentIncident.origin?.coordinatedNetworkScore ?? 0) >= 60
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-700 dark:text-amber-400',
          },
          {
            label: 'Detection Confidence',
            level: `${currentIncident.detector?.confidence ?? 0}%`,
            color: 'text-[var(--accent-primary)]',
          },
          {
            label: 'Containment Reduction',
            level: `-${spread?.reductionPercentage ?? 0}%`,
            color: 'text-[var(--accent-primary)]',
          },
        ];

  // Chart dimensions for Projected Spread
  const cW = 680;
  const cH = 250;
  const padL = 58;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = cW - padL - padR;
  const plotH = cH - padT - padB;
  const maxReach = Math.max(100, ...projPoints.map((p) => p.uncontained));

  const coords = projPoints.map((pt, idx) => {
    const x = padL + (idx / (projPoints.length - 1)) * plotW;
    const yU = padT + plotH - (pt.uncontained / maxReach) * plotH;
    const yC = padT + plotH - (pt.contained / maxReach) * plotH;
    return { ...pt, x, yU, yC };
  });

  const lineUncontained = coords
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yU.toFixed(1)}`)
    .join(' ');
  const areaUncontained = `${lineUncontained} L ${coords[coords.length - 1].x.toFixed(1)} ${(
    padT + plotH
  ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  const lineContained = coords
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.yC.toFixed(1)}`)
    .join(' ');

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <h1 className="text-[26px] font-bold tracking-tight text-[var(--page-fg)]">
              {tr('Spread Intelligence')}
            </h1>
            <AgentTime incident={currentIncident} agents={[{ key: 'spread', label: 'Spread Predictor' }]} />
          </div>
          <p className="text-[13.5px] text-[var(--text-muted)] mt-0.5">
            {tr('Predict and analyze the propagation risk of claims')}
          </p>
        </div>

        {incidents.length > 1 && setCurrentIncidentId && (
          <div className="relative">
            <select
              value={currentIncident.id}
              onChange={(e) => setCurrentIncidentId(e.target.value)}
              aria-label="Select claim for spread modeling"
              className="appearance-none max-w-[320px] pl-3 pr-8 py-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--page-fg)] focus:outline-none focus:border-[var(--accent-primary)]/50 cursor-pointer truncate"
            >
              {incidents.map((c) => (
                <option key={c.id} value={c.id}>
                  {claimRelativeAge(c)} · {tr(c.claimText).slice(0, 52)}...
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        )}
      </div>

      {/* Top Row: Propagation Risk Gauge + Global Spread Map / Cascade Graph */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Top-Left: Circular Propagation Risk Gauge + Reach stats */}
        <div className="lg:col-span-4 premium-card p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col items-center">
            <div className="text-[14px] font-semibold text-[var(--page-fg)] mb-2">
              {tr('Propagation Risk')}
            </div>
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg viewBox="0 0 150 150" className="w-full h-full">
                <defs>
                  <linearGradient id="riskArcGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="var(--accent-primary)" />
                    <stop offset="55%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#EF4444" />
                  </linearGradient>
                </defs>
                {/* Background track */}
                <circle
                  cx="75"
                  cy="75"
                  r={r}
                  fill="none"
                  stroke="rgba(148,163,184,0.16)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${arcLen} ${circ}`}
                  transform="rotate(150 75 75)"
                />
                {/* Filled value arc */}
                <circle
                  cx="75"
                  cy="75"
                  r={r}
                  fill="none"
                  stroke="url(#riskArcGrad)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${fillLen} ${circ}`}
                  transform="rotate(150 75 75)"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pt-1">
                <div className="text-[30px] font-bold text-[var(--page-fg)] leading-none tabular-nums">
                  {riskPct}%
                </div>
                <div
                  className="text-[12px] font-semibold mt-1"
                  style={{ color: riskColor }}
                >
                  {tr(riskLabel)}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--border-subtle)]">
            <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                {tr('Predicted Reach')}
              </div>
              <div className="text-[22px] font-bold tracking-tight text-[var(--page-fg)] leading-tight tabular-nums mt-0.5">
                ~ {formatReach(spread?.projected6hReachUncontained)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">({tr('Next 6 hrs')})</div>
            </div>

            <div className="bg-[var(--bg-sunken)] border border-[var(--border-subtle)] rounded-lg px-3 py-2.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                {tr('Current Spread')}
              </div>
              <div className="text-[22px] font-bold tracking-tight text-[var(--accent-primary)] leading-tight tabular-nums mt-0.5">
                ~ {formatReach(spread?.currentReach)}
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">{tr('Observed est.')}</div>
            </div>
          </div>
        </div>

        {/* Top-Right: where the claim appeared (real sightings) / Network Cascade Toggle */}
        <div className="lg:col-span-8 premium-card p-4 relative overflow-hidden min-h-[300px] flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3 relative z-10">
            <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
              {mapMode === 'sightings'
                ? tr('Where this claim appeared')
                : mapMode === 'map'
                  ? tr('Where the outlets are based')
                  : 'SEIR Cascade Graph'}
            </div>
            <div className="inline-flex rounded-lg bg-[var(--bg-sunken)] border border-[var(--border-subtle)] p-0.5">
              <button
                type="button"
                onClick={() => setMapMode('sightings')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'sightings'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>{tr('Where it appeared')}</span>
              </button>
              <button
                type="button"
                onClick={() => setMapMode('map')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'map'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <MapPin className="w-3 h-3" />
                <span>{tr('Map')}</span>
              </button>
              <button
                type="button"
                onClick={() => setMapMode('graph')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer ${
                  mapMode === 'graph'
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-fg)] font-semibold'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                <Share2 className="w-3 h-3" />
                <span>Cascade Graph</span>
              </button>
            </div>
          </div>

          {mapMode === 'sightings' ? (
            <SightingsTimeline incident={currentIncident} />
          ) : mapMode === 'map' ? (
            <SightingsMap incident={currentIncident} />
          ) : (
            <div className="flex-1 flex flex-col justify-center">
              <NetworkGraphVisualizer incident={currentIncident} compact />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Projected Spread Chart + Key Factors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Bottom-Left: Projected Spread Area Chart */}
        <div className="spread-proj-card lg:col-span-8 premium-card p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-[16.5px] font-semibold text-[var(--page-fg)]">
              {tr('Projected Spread (Next 6 Hours)')}
            </h2>
            <div className="flex items-center gap-5 text-[13px] font-medium text-[var(--page-fg)]">
              <span className="inline-flex items-center gap-2">
                <span className="w-5 h-1 rounded-full inline-block" style={{ background: 'var(--spread-line)' }} />
                {tr('Uncontained')}
              </span>
              <span className="inline-flex items-center gap-2">
                <span
                  className="w-5 h-0 inline-block"
                  style={{ borderTop: '3px dotted var(--spread-dot)' }}
                />
                {tr('Contained')} (-{spread?.reductionPercentage ?? 0}%)
              </span>
            </div>
          </div>

          <svg viewBox={`0 0 ${cW} ${cH}`} className="w-full h-auto max-w-[680px] mx-auto overflow-visible my-auto">
            <defs>
              <linearGradient id="spreadProjArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--spread-line)" stopOpacity="0.30" />
                <stop offset="100%" stopColor="var(--spread-line)" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
              const y = padT + plotH - frac * plotH;
              const val = Math.round(maxReach * frac);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={cW - padR}
                    y2={y}
                    stroke="var(--spread-grid)"
                    strokeWidth="1"
                    strokeDasharray={idx === 0 ? undefined : '4 4'}
                  />
                  <text
                    x={padL - 10}
                    y={y + 4}
                    textAnchor="end"
                    fill="var(--spread-axis)"
                    fontSize="12"
                    className="font-mono-code"
                  >
                    {formatReach(val)}
                  </text>
                </g>
              );
            })}

            <path d={areaUncontained} fill="url(#spreadProjArea)" />
            <path
              d={lineContained}
              fill="none"
              stroke="var(--spread-dot)"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray="1 7"
            />
            <path
              d={lineUncontained}
              fill="none"
              stroke="var(--spread-line)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {coords.map((pt, idx) => (
              <g
                key={pt.hour}
                onMouseEnter={() => setHoverStep(idx)}
                onMouseLeave={() => setHoverStep(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.x}
                  cy={pt.yU}
                  r={hoverStep === idx ? 7 : 5}
                  fill="var(--spread-node)"
                  stroke="var(--spread-line)"
                  strokeWidth="3"
                />
                <circle cx={pt.x} cy={pt.yC} r={hoverStep === idx ? 5.5 : 4} fill="var(--spread-dot)" />
                <text
                  x={pt.x}
                  y={cH - 10}
                  textAnchor="middle"
                  fill="var(--spread-axis)"
                  fontSize="12.5"
                >
                  {pt.hour}
                </text>
              </g>
            ))}

            {hoverStep !== null && coords[hoverStep] && (
              <g
                transform={`translate(${Math.min(
                  cW - 180,
                  Math.max(padL, coords[hoverStep].x - 80),
                )}, ${Math.max(4, coords[hoverStep].yU - 74)})`}
                className="pointer-events-none"
              >
                <rect width="170" height="56" rx="10" fill="#2B1408" stroke="#8B4A22" />
                <text x="14" y="22" fill="#E9C9AE" fontSize="12">
                  {coords[hoverStep].hour} Forecast
                </text>
                <text x="14" y="42" fill="#FFF3E8" fontSize="14" fontWeight="600">
                  {formatReach(coords[hoverStep].uncontained)} reach
                </text>
              </g>
            )}
          </svg>
        </div>

        {/* Bottom-Right: Key Factors */}
        <div className="lg:col-span-4 premium-card p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-[15.5px] font-semibold text-[var(--page-fg)] mb-4">
              {tr('Key Factors')}
            </h2>

            <div className="space-y-3.5">
              {factorRows.map((row, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)] last:border-b-0"
                >
                  <span className="text-[13px] text-[var(--text-muted)] line-clamp-2">
                    {tr(row.label)}
                  </span>
                  <span className={`text-[12.5px] font-semibold shrink-0 flex items-center gap-1.5 ${row.color}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {tr(row.level)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] text-[11.5px] text-[var(--text-muted)]">
            {tr('Containment drops 6h spread by')}{' '}
            <strong className="text-[var(--accent-primary)] font-mono-code">
              {spread?.reductionPercentage ?? 0}%
            </strong>
            .
          </div>
        </div>
      </div>
    </div>
  );
};
