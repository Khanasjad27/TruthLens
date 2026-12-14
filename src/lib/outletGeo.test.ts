import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSightings } from './sightings';
import { placeForOutlet, placeSightings, viewBounds } from './outletGeo';

test('known outlets get their home city, whatever the spacing or case', () => {
  assert.equal(placeForOutlet('TV9 Kannada')?.city, 'Bengaluru');
  assert.equal(placeForOutlet('  tv9   kannada ')?.city, 'Bengaluru');
  assert.equal(placeForOutlet('Public TV')?.city, 'Bengaluru');
  assert.equal(placeForOutlet('BBC News')?.city, 'London');
  assert.equal(placeForOutlet('WHO')?.country, 'Switzerland');
});

test('outlets we are not sure of are not placed, never guessed', () => {
  for (const name of ['BBC Hindi', 'BBC Tamil', 'Snopes', 'Vishvas News Hindi', 'ABP Sanjha', 'Some Blog', '', undefined, null]) {
    assert.equal(placeForOutlet(name as never), null, String(name));
  }
});

test('fact-checkers we verified are placed at their stated base', () => {
  assert.equal(placeForOutlet('Newschecker Tamil')?.city, 'New Delhi');
  assert.equal(placeForOutlet('Alt News Hindi')?.city, 'Ahmedabad');
  assert.match(placeForOutlet('FactCrescendo Marathi')?.city ?? '', /Aurangabad/);
});

test('every coordinate is a real latitude and longitude', () => {
  const names = ['BBC News', 'WHO', 'NDTV', 'Dainik Bhaskar', 'Sakshi', 'ABP Ananda', 'TV9 Gujarati', 'NPR', 'PolitiFact', 'Al Jazeera'];
  for (const n of names) {
    const p = placeForOutlet(n)!;
    assert.ok(p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180, n);
  }
});

test('outlets in one city share a marker, numbered by time order', () => {
  const s = buildSightings([
    { outlet: 'Public TV', platform: 'rss', timestamp: '2026-12-13T08:00:00Z' },
    { outlet: 'Sakshi', platform: 'rss', timestamp: '2026-12-13T08:10:00Z' },
    { outlet: 'TV9 Kannada', platform: 'rss', timestamp: '2026-12-13T08:24:00Z' },
  ]);
  const placed = placeSightings(s.rows);
  assert.equal(placed.markers.length, 2);
  const blr = placed.markers.find((m) => m.place.city === 'Bengaluru')!;
  assert.deepEqual(blr.outlets, [
    { outlet: 'Public TV', number: 1 },
    { outlet: 'TV9 Kannada', number: 3 },
  ]);
  assert.equal(blr.firstNumber, 1);
  assert.equal(blr.hasFirst, true);
  assert.equal(placed.markers.find((m) => m.place.city === 'Hyderabad')!.hasFirst, false);
  assert.equal(placed.unplaced.length, 0);
});

test('unplaced outlets keep their list number and are reported', () => {
  const s = buildSightings([
    { outlet: 'Mystery Blog', timestamp: '2026-12-13T08:00:00Z' },
    { outlet: 'NDTV', timestamp: '2026-12-13T09:00:00Z' },
  ]);
  const placed = placeSightings(s.rows);
  assert.deepEqual(placed.unplaced, [{ outlet: 'Mystery Blog', number: 1 }]);
  assert.equal(placed.markers.length, 1);
  assert.equal(placed.markers[0].firstNumber, 2);
  assert.equal(placed.markers[0].hasFirst, false);
});

test('nothing to place gives an empty result and no view', () => {
  const placed = placeSightings([]);
  assert.deepEqual(placed, { markers: [], unplaced: [] });
  assert.equal(viewBounds([]), null);
});

test('one city still gets a sensible, not street-level, window', () => {
  const b = viewBounds([{ lat: 12.97, lon: 77.59 }])!;
  assert.ok(b.maxLon - b.minLon >= 8.999);
  assert.ok(b.maxLat - b.minLat >= 6.999);
  assert.ok(b.minLon < 77.59 && b.maxLon > 77.59 && b.minLat < 12.97 && b.maxLat > 12.97);
});

test('a spread across continents zooms out, with padding, within map limits', () => {
  const b = viewBounds([
    { lat: 51.5, lon: -0.12 },
    { lat: 19.07, lon: 72.87 },
    { lat: 38.9, lon: -77.03 },
  ])!;
  assert.ok(b.minLon < -77.03 && b.maxLon > 72.87);
  assert.ok(b.minLon >= -180 && b.maxLon <= 180 && b.minLat >= -75 && b.maxLat <= 80);
});
