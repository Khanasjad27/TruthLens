/**
 * Where the outlets that carried a claim are BASED.
 *
 * A claim itself carries no location, so this is not "where the claim went". It
 * is the home city of each outlet that was found carrying it: real, checkable
 * facts about the publisher. Outlets that are not in the table are reported as
 * "not placed" rather than guessed, and international services (for example the
 * BBC's Hindi or Tamil sites) are left out on purpose because they have no one
 * obvious base.
 *
 * To add an outlet: add a line to OUTLET_BASE with the name exactly as the feed
 * is named in backend/ingestion/rss_ingestion.py, and a city from PLACES.
 * Only add one you are sure about.
 *
 * Free of React so it can be tested on its own (npm run test:sightings).
 */
import type { SightingRow } from './sightings';

export interface Place {
  city: string;
  country: string;
  lat: number;
  lon: number;
}

const PLACES = {
  london: { city: 'London', country: 'United Kingdom', lat: 51.5074, lon: -0.1278 },
  geneva: { city: 'Geneva', country: 'Switzerland', lat: 46.2044, lon: 6.1432 },
  doha: { city: 'Doha', country: 'Qatar', lat: 25.2854, lon: 51.531 },
  washington: { city: 'Washington, D.C.', country: 'United States', lat: 38.9072, lon: -77.0369 },
  stPetersburg: { city: 'St. Petersburg, Florida', country: 'United States', lat: 27.7676, lon: -82.6403 },
  philadelphia: { city: 'Philadelphia', country: 'United States', lat: 39.9526, lon: -75.1652 },
  mumbai: { city: 'Mumbai', country: 'India', lat: 19.076, lon: 72.8777 },
  newDelhi: { city: 'New Delhi', country: 'India', lat: 28.6139, lon: 77.209 },
  noida: { city: 'Noida', country: 'India', lat: 28.5355, lon: 77.391 },
  bhopal: { city: 'Bhopal', country: 'India', lat: 23.2599, lon: 77.4126 },
  kolkata: { city: 'Kolkata', country: 'India', lat: 22.5726, lon: 88.3639 },
  hyderabad: { city: 'Hyderabad', country: 'India', lat: 17.385, lon: 78.4867 },
  bengaluru: { city: 'Bengaluru', country: 'India', lat: 12.9716, lon: 77.5946 },
  ahmedabad: { city: 'Ahmedabad', country: 'India', lat: 23.0225, lon: 72.5714 },
  sambhajinagar: { city: 'Chhatrapati Sambhajinagar (Aurangabad)', country: 'India', lat: 19.8762, lon: 75.3433 },
} satisfies Record<string, Place>;

/** Outlet name (as named in our feed list) -> home city. */
const OUTLET_BASE: Record<string, Place> = {
  // English and international
  'BBC News': PLACES.london,
  'The Guardian': PLACES.london,
  'Full Fact': PLACES.london,
  WHO: PLACES.geneva,
  'Al Jazeera': PLACES.doha,
  NPR: PLACES.washington,
  PolitiFact: PLACES.stPetersburg,
  FactCheck: PLACES.philadelphia,
  'Times of India': PLACES.mumbai,
  NDTV: PLACES.newDelhi,
  Factly: PLACES.hyderabad,
  // Hindi
  'NDTV India': PLACES.newDelhi,
  'Amar Ujala': PLACES.noida,
  'Aaj Tak': PLACES.noida,
  'Dainik Bhaskar': PLACES.bhopal,
  'BOOM Hindi': PLACES.mumbai,
  // Telugu and Urdu (Hyderabad)
  Sakshi: PLACES.hyderabad,
  'TV9 Telugu': PLACES.hyderabad,
  'NTV Telugu': PLACES.hyderabad,
  'Namasthe Telangana': PLACES.hyderabad,
  'Newsmeter Telugu': PLACES.hyderabad,
  'Factly Telugu': PLACES.hyderabad,
  'Siasat Urdu': PLACES.hyderabad,
  // Marathi
  'TV9 Marathi': PLACES.mumbai,
  'ABP Majha': PLACES.mumbai,
  // Bengali
  'ABP Ananda': PLACES.kolkata,
  'TV9 Bangla': PLACES.kolkata,
  'BOOM Bangla': PLACES.mumbai,
  // Kannada, and the Oneindia editions (Oneindia is run from Bengaluru)
  'TV9 Kannada': PLACES.bengaluru,
  'Public TV': PLACES.bengaluru,
  'Oneindia Kannada': PLACES.bengaluru,
  'Oneindia Tamil': PLACES.bengaluru,
  'Oneindia Telugu': PLACES.bengaluru,
  'Oneindia Malayalam': PLACES.bengaluru,
  // Fact-checkers: Newschecker is headquartered in Delhi (its About page), Alt News
  // in Ahmedabad, Fact Crescendo in Aurangabad (its contact page). Snopes is left
  // out because it says it has no headquarters (fully remote).
  'Newschecker Bangla': PLACES.newDelhi,
  'Newschecker Tamil': PLACES.newDelhi,
  'Newschecker Kannada': PLACES.newDelhi,
  'Newschecker Malayalam': PLACES.newDelhi,
  'Newschecker Gujarati': PLACES.newDelhi,
  'Newschecker Punjabi': PLACES.newDelhi,
  'Newschecker Urdu': PLACES.newDelhi,
  'Alt News Hindi': PLACES.ahmedabad,
  'FactCrescendo Marathi': PLACES.sambhajinagar,
  'FactCrescendo Bangla': PLACES.sambhajinagar,
  'FactCrescendo Tamil': PLACES.sambhajinagar,
  'FactCrescendo Malayalam': PLACES.sambhajinagar,
  'FactCrescendo Gujarati': PLACES.sambhajinagar,
  // Gujarati
  'ABP Asmita': PLACES.ahmedabad,
  'TV9 Gujarati': PLACES.ahmedabad,
};

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const LOOKUP = new Map(Object.entries(OUTLET_BASE).map(([name, place]) => [norm(name), place]));

export function placeForOutlet(outlet: string | undefined | null): Place | null {
  if (typeof outlet !== 'string') return null;
  return LOOKUP.get(norm(outlet)) ?? null;
}

export interface PlacedMarker {
  key: string;
  place: Place;
  /** 1-based position of the earliest outlet here in the time-ordered list. */
  firstNumber: number;
  /** Every outlet based here, in time order. */
  outlets: Array<{ outlet: string; number: number }>;
  /** True when the first outlet on record is based here. */
  hasFirst: boolean;
}

export interface PlacedSightings {
  markers: PlacedMarker[];
  /** Outlets that could not be placed, in time order. */
  unplaced: Array<{ outlet: string; number: number }>;
}

/**
 * Put time-ordered sightings on the map. Outlets in the same city share one
 * marker (so pins never sit on top of each other); numbers match the list order.
 */
export function placeSightings(rows: SightingRow[]): PlacedSightings {
  const byCity = new Map<string, PlacedMarker>();
  const unplaced: PlacedSightings['unplaced'] = [];
  rows.forEach((r, i) => {
    const number = i + 1;
    const place = placeForOutlet(r.outlet);
    if (!place) {
      unplaced.push({ outlet: r.outlet, number });
      return;
    }
    const key = `${place.lat},${place.lon}`;
    const existing = byCity.get(key);
    if (existing) {
      existing.outlets.push({ outlet: r.outlet, number });
      existing.hasFirst = existing.hasFirst || r.first;
    } else {
      byCity.set(key, { key, place, firstNumber: number, outlets: [{ outlet: r.outlet, number }], hasFirst: r.first });
    }
  });
  return { markers: [...byCity.values()], unplaced };
}

export interface ViewBounds {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/** The smallest window the map will zoom to, so one city does not zoom to street level. */
const MIN_LON_SPAN = 9;
const MIN_LAT_SPAN = 7;

/** A padded window around the markers: wide for a world spread, tight for one region. */
export function viewBounds(places: Array<Pick<Place, 'lat' | 'lon'>>): ViewBounds | null {
  if (places.length === 0) return null;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const p of places) {
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
  }
  const padLon = Math.max((maxLon - minLon) * 0.25, 1);
  const padLat = Math.max((maxLat - minLat) * 0.25, 1);
  minLon -= padLon; maxLon += padLon; minLat -= padLat; maxLat += padLat;

  const growTo = (min: number, max: number, span: number): [number, number] => {
    if (max - min >= span) return [min, max];
    const mid = (min + max) / 2;
    return [mid - span / 2, mid + span / 2];
  };
  [minLon, maxLon] = growTo(minLon, maxLon, MIN_LON_SPAN);
  [minLat, maxLat] = growTo(minLat, maxLat, MIN_LAT_SPAN);

  return {
    minLon: Math.max(minLon, -180),
    maxLon: Math.min(maxLon, 180),
    minLat: Math.max(minLat, -75),
    maxLat: Math.min(maxLat, 80),
  };
}
