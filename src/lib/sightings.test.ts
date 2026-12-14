import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSightings,
  formatDuration,
  formatOffset,
  parseSightingTime,
  platformLabel,
  safeSightingUrl,
} from './sightings';

test('no sightings gives an empty summary, not invented rows', () => {
  for (const empty of [undefined, null, [], [null as never]]) {
    const s = buildSightings(empty as never);
    assert.equal(s.rows.length, 0);
    assert.equal(s.datedCount, 0);
    assert.equal(s.firstAt, null);
    assert.equal(s.spanMs, 0);
  }
});

test('sightings are ordered earliest first, whatever order they arrive in', () => {
  const s = buildSightings([
    { outlet: 'B', platform: 'rss', timestamp: '2026-12-10T12:00:00Z' },
    { outlet: 'A', platform: 'youtube', timestamp: '2026-12-10T09:00:00Z' },
    { outlet: 'C', platform: 'rss', timestamp: '2026-12-10T10:30:00Z' },
  ]);
  assert.deepEqual(s.rows.map((r) => r.outlet), ['A', 'C', 'B']);
  assert.equal(s.rows[0].first, true);
  assert.equal(s.rows[1].first, false);
  assert.equal(s.rows[0].offsetMs, 0);
  assert.equal(s.rows[1].offsetMs, 90 * 60_000);
  assert.equal(s.spanMs, 3 * 3_600_000);
});

test('track positions run from 0 (first) to 1 (latest)', () => {
  const s = buildSightings([
    { outlet: 'A', timestamp: '2026-12-10T00:00:00Z' },
    { outlet: 'B', timestamp: '2026-12-10T01:00:00Z' },
    { outlet: 'C', timestamp: '2026-12-10T04:00:00Z' },
  ]);
  assert.deepEqual(s.rows.map((r) => r.position), [0, 0.25, 1]);
});

test('one dated sighting, or several at the same moment, sit in the middle of the track', () => {
  assert.equal(buildSightings([{ outlet: 'A', timestamp: '2026-12-10T00:00:00Z' }]).rows[0].position, 0.5);
  const same = buildSightings([
    { outlet: 'A', timestamp: '2026-12-10T00:00:00Z' },
    { outlet: 'B', timestamp: '2026-12-10T00:00:00Z' },
  ]);
  assert.deepEqual(same.rows.map((r) => r.position), [0.5, 0.5]);
  assert.equal(same.spanMs, 0);
});

test('a sighting with no usable time is listed after the dated ones, without a time', () => {
  const s = buildSightings([
    { outlet: 'NoTime', timestamp: '' },
    { outlet: 'Bad', timestamp: 'not a date' },
    { outlet: 'Dated', timestamp: '2026-12-10T08:00:00Z' },
  ]);
  assert.deepEqual(s.rows.map((r) => r.outlet), ['Dated', 'NoTime', 'Bad']);
  assert.equal(s.rows[1].at, null);
  assert.equal(s.rows[1].offsetMs, null);
  assert.equal(s.rows[1].position, null);
  assert.equal(s.datedCount, 1);
});

test('RSS style (RFC 822) times are understood as well as ISO times', () => {
  assert.notEqual(parseSightingTime('Thu, 10 Dec 2026 14:07:47 GMT'), null);
  assert.notEqual(parseSightingTime('2026-12-10T14:07:47Z'), null);
  assert.equal(parseSightingTime(''), null);
  assert.equal(parseSightingTime(undefined), null);
  assert.equal(parseSightingTime(12345), null);
});

test('only http and https links are kept', () => {
  assert.equal(safeSightingUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeSightingUrl('http://example.com/a'), 'http://example.com/a');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.test', '', undefined, null, 5]) {
    assert.equal(safeSightingUrl(bad), '', String(bad));
  }
  assert.equal(buildSightings([{ outlet: 'A', url: 'javascript:alert(1)' }]).rows[0].url, '');
});

test('missing outlet or platform get honest placeholders', () => {
  const r = buildSightings([{ timestamp: '2026-12-10T00:00:00Z' }]).rows[0];
  assert.equal(r.outlet, 'Unknown outlet');
  assert.equal(r.platform, 'Unknown');
  assert.equal(platformLabel('rss'), 'RSS');
  assert.equal(platformLabel('YOUTUBE'), 'YouTube');
  assert.equal(platformLabel('mastodon'), 'Mastodon');
});

test('platforms are listed once each, in order of first appearance', () => {
  const s = buildSightings([
    { outlet: 'A', platform: 'rss', timestamp: '2026-12-10T00:00:00Z' },
    { outlet: 'B', platform: 'youtube', timestamp: '2026-12-10T01:00:00Z' },
    { outlet: 'C', platform: 'rss', timestamp: '2026-12-10T02:00:00Z' },
  ]);
  assert.deepEqual(s.platforms, ['RSS', 'YouTube']);
});

test('durations read as people say them', () => {
  assert.equal(formatDuration(30_000), '<1 min');
  assert.equal(formatDuration(12 * 60_000), '12 min');
  assert.equal(formatDuration(3 * 3_600_000), '3 h');
  assert.equal(formatDuration(3 * 3_600_000 + 20 * 60_000), '3 h 20 min');
  assert.equal(formatDuration(2 * 86_400_000), '2 d');
  assert.equal(formatDuration(2 * 86_400_000 + 4 * 3_600_000), '2 d 4 h');
  assert.equal(formatOffset(0), 'same time');
  assert.equal(formatOffset(45 * 60_000), '+45 min');
});
