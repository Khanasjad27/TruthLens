import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INCIDENT_STORAGE_KEY,
  PAGE_STORAGE_KEY,
  VOICE_OPEN_STORAGE_KEY,
  buildHashForPage,
  clearPersistedNavigation,
  loadPersistedNavigation,
  parseHashRoute,
  savePersistedNavigation,
} from './pagePersistence.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

test('buildHashForPage formats routes and embeds claim ID for investigation-scoped views', () => {
  assert.equal(buildHashForPage('home'), '#/');
  assert.equal(buildHashForPage('dashboard'), '#/dashboard');
  assert.equal(
    buildHashForPage('investigation', 'CLM-2026-009'),
    '#/investigation?claim=CLM-2026-009',
  );
  assert.equal(buildHashForPage('live_claims', 'CLM-2026-009'), '#/live_claims');
});

test('parseHashRoute rejects unknown pages cleanly', () => {
  assert.deepEqual(parseHashRoute('#/unknown_route'), { page: null, incidentId: '' });
  assert.deepEqual(parseHashRoute('#/counter_narrative?claim=CLM-42'), {
    page: 'counter_narrative',
    incidentId: 'CLM-42',
  });
});

test('loadPersistedNavigation preserves hash page and falls back to sessionStorage on refresh', () => {
  const mem = createMemoryStorage({
    [PAGE_STORAGE_KEY]: 'spread_intelligence',
    [INCIDENT_STORAGE_KEY]: 'CLM-77',
  });

  // Refresh when hash is present
  assert.deepEqual(loadPersistedNavigation('#/evidence_review', mem), {
    page: 'evidence_review',
    incidentId: 'CLM-77',
  });

  // Refresh when URL hash is empty restores saved tab page & incident
  assert.deepEqual(loadPersistedNavigation('', mem), {
    page: 'spread_intelligence',
    incidentId: 'CLM-77',
  });
});

test('savePersistedNavigation and clearPersistedNavigation handle sign out cleanly', () => {
  const mem = createMemoryStorage({ [VOICE_OPEN_STORAGE_KEY]: '1' });
  savePersistedNavigation('profile', 'CLM-99', mem);
  assert.equal(mem.getItem(PAGE_STORAGE_KEY), 'profile');
  assert.equal(mem.getItem(INCIDENT_STORAGE_KEY), 'CLM-99');

  clearPersistedNavigation(mem);
  assert.equal(mem.getItem(PAGE_STORAGE_KEY), null);
  assert.equal(mem.getItem(INCIDENT_STORAGE_KEY), null);
  assert.equal(mem.getItem(VOICE_OPEN_STORAGE_KEY), null);
});
