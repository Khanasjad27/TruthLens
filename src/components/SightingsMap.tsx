import React, { useEffect, useMemo, useState } from 'react';
import { geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { IncidentClaim } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { buildSightings } from '../lib/sightings';
import { placeSightings, viewBounds } from '../lib/outletGeo';

const W = 640;
const H = 280;
const PAD = 40;

type Land = Array<Feature<Geometry>>;

/** Country outlines, fetched once and only when the map is first opened. */
let landPromise: Promise<Land> | null = null;
function loadLand(): Promise<Land> {
  if (!landPromise) {
    landPromise = import('world-atlas/countries-50m.json').then((mod) => {
      const topo: any = (mod as any).default ?? mod;
      const fc = feature(topo, topo.objects.countries) as unknown as FeatureCollection;
      // Antarctica stretches to infinity on a Mercator map and is never needed here.
      return fc.features.filter((f) => String(f.id) !== '010');
    });
    landPromise.catch(() => {
      landPromise = null; // allow a retry next time the tab is opened
    });
  }
  return landPromise;
}

/**
 * Where the outlets that carried a claim are based. It maps real outlet
 * locations, not readers: the claim itself carries no location.
 */
export const SightingsMap: React.FC<{ incident: IncidentClaim }> = ({ incident }) => {
  const { tr } = useLanguage();
  const [land, setLand] = useState<Land | null>(null);
  const [failed, setFailed] = useState(false);

  const { markers, unplaced } = useMemo(
    () => placeSightings(buildSightings(incident.origin?.timeline).rows),
    [incident.origin?.timeline],
  );

  useEffect(() => {
    let alive = true;
    loadLand().then(
      (l) => alive && setLand(l),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  const projection = useMemo(() => {
    const b = viewBounds(markers.map((m) => m.place));
    if (!b) return null;
    return geoMercator().fitExtent(
      [
        [PAD, PAD],
        [W - PAD, H - PAD],
      ],
      { type: 'MultiPoint', coordinates: [[b.minLon, b.minLat], [b.maxLon, b.maxLat]] },
    );
  }, [markers]);

  const landPaths = useMemo(() => {
    if (!projection || !land) return [];
    const path = geoPath(projection);
    return land.map((f, i) => ({ key: String(f.id ?? i), d: path(f) ?? '' })).filter((p) => p.d);
  }, [projection, land]);

  const unplacedNote =
    unplaced.length > 0 ? (
      <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
        {tr('Not shown (no base on file)')}:{' '}
        {unplaced.map((u) => `${u.number}. ${u.outlet}`).join(' · ')}
      </p>
    ) : null;

  if (markers.length === 0) {
    const noOutlets = unplaced.length === 0;
    return (
      <div className="flex-1 flex items-center justify-center text-center px-6 py-10">
        <div className="max-w-md space-y-1.5">
          <div className="text-sm font-semibold text-[var(--page-fg)]">
            {tr(noOutlets ? 'No other outlets recorded yet' : 'Nothing to place on a map yet')}
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            {tr(
              noOutlets
                ? 'The search did not find this claim anywhere else, so there is nothing to map.'
                : 'We only plot outlets whose home city we know for certain, and none of the outlets for this claim are on that list.',
            )}
          </p>
          {unplacedNote}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col gap-2 min-h-0">
      <div className="relative rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-sunken)] overflow-hidden">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto block"
          role="img"
          aria-label={tr('Map of where the outlets that carried this claim are based')}
        >
          <defs>
            <clipPath id="sightings-map-clip">
              <rect x="0" y="0" width={W} height={H} />
            </clipPath>
          </defs>
          <g clipPath="url(#sightings-map-clip)">
            {landPaths.map((p) => (
              <path
                key={p.key}
                d={p.d}
                fill="color-mix(in srgb, var(--accent-primary) 14%, var(--bg-surface))"
                stroke="color-mix(in srgb, var(--accent-primary) 40%, var(--border-strong))"
                strokeWidth="0.7"
                strokeLinejoin="round"
              />
            ))}
          </g>

          {projection &&
            markers.map((m) => {
              const xy = projection([m.place.lon, m.place.lat]);
              if (!xy) return null;
              const [x, y] = xy;
              const fill = m.hasFirst ? '#EF4444' : 'var(--accent-primary)';
              const names = m.outlets.map((o) => `${o.number}. ${o.outlet}`).join(', ');
              return (
                <g key={m.key} transform={`translate(${x},${y})`}>
                  <title>{`${m.place.city}, ${m.place.country}: ${names}`}</title>
                  <circle r="14" fill={fill} fillOpacity="0.18" />
                  <circle r="9" fill={fill} stroke="var(--bg-surface)" strokeWidth="1.5" />
                  <text
                    textAnchor="middle"
                    dy="3.5"
                    fontSize="10"
                    fontWeight="700"
                    fill={m.hasFirst ? '#FFFFFF' : 'var(--accent-fg)'}
                  >
                    {m.firstNumber}
                  </text>
                  <text
                    y="25"
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="600"
                    fill="var(--page-fg)"
                    stroke="var(--bg-surface)"
                    strokeWidth="3"
                    paintOrder="stroke"
                  >
                    {m.place.city}
                    {m.outlets.length > 1 ? ` · ${m.outlets.length}` : ''}
                  </text>
                </g>
              );
            })}
        </svg>
        {!land && (
          <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--text-muted)] pointer-events-none">
            {failed ? tr('Could not load the map outlines') : tr('Loading map…')}
          </div>
        )}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)]">
        {markers.map((m) => (
          <li key={m.key}>
            <b className="text-[var(--page-fg)]">{m.place.city}</b>:{' '}
            {m.outlets.map((o) => `${o.number}. ${o.outlet}`).join(', ')}
          </li>
        ))}
      </ul>
      {unplacedNote}
      <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
        {tr(
          'Each pin is where an outlet that carried this claim is based, numbered in the order they appeared (red = first on record). It does not show where readers saw it, and nothing is drawn between pins because appearing later does not prove copying.',
        )}
      </p>
    </div>
  );
};
