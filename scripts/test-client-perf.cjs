const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

function loadTs(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (name) => {
    if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name];
    return require(name);
  };
  new Function('require', 'module', 'exports', '__DEV__', output)(customRequire, mod, mod.exports, true);
  return mod.exports;
}

async function run() {
  // 1. sizedArtworkUrl bucket sizing (Apple mzstatic, TMDB, passthrough)
  const { sizedArtworkUrl } = loadTs('src/lib/artwork.ts');
  const apple = 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/600x600bb.jpg';
  assert.equal(sizedArtworkUrl(apple, 80), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/100x100bb.jpg');
  assert.equal(sizedArtworkUrl(apple, 100), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/100x100bb.jpg');
  assert.equal(sizedArtworkUrl(apple, 101), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/150x150bb.jpg');
  assert.equal(sizedArtworkUrl(apple, 220), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/300x300bb.jpg');
  assert.equal(sizedArtworkUrl(apple, 540), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/600x600bb.jpg');
  assert.equal(sizedArtworkUrl(apple, 1800), 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/dd/50/c7/cover.png/1200x1200bb.jpg');
  assert.equal(
    sizedArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.webp?v=1', 120),
    'https://is1-ssl.mzstatic.com/image/thumb/a/150x150bb.webp?v=1',
  );

  const tmdb = 'https://image.tmdb.org/t/p/w500/abc123.jpg';
  assert.equal(sizedArtworkUrl(tmdb, 90), 'https://image.tmdb.org/t/p/w92/abc123.jpg');
  assert.equal(sizedArtworkUrl(tmdb, 150), 'https://image.tmdb.org/t/p/w185/abc123.jpg');
  assert.equal(sizedArtworkUrl(tmdb, 300), 'https://image.tmdb.org/t/p/w342/abc123.jpg');
  assert.equal(sizedArtworkUrl(tmdb, 500), 'https://image.tmdb.org/t/p/w500/abc123.jpg');
  assert.equal(sizedArtworkUrl(tmdb, 900), 'https://image.tmdb.org/t/p/w780/abc123.jpg');

  assert.equal(sizedArtworkUrl('data:image/jpeg;base64,abc', 100), 'data:image/jpeg;base64,abc');
  assert.equal(sizedArtworkUrl('file:///tmp/photo.jpg', 100), 'file:///tmp/photo.jpg');
  assert.equal(sizedArtworkUrl('https://i.scdn.co/image/ab67616d0000b2731234', 100), 'https://i.scdn.co/image/ab67616d0000b2731234');
  assert.equal(sizedArtworkUrl(undefined, 100), undefined);
  assert.equal(sizedArtworkUrl(apple, 0), apple);
  console.log('Artwork sizing checks passed: Apple mzstatic, TMDB buckets, and passthrough URIs.');

  // 2. api.ts: ETag/304, clearApiCache/session isolation, composed timeout, in-flight GET dedup
  const origFetch = global.fetch;
  const origEnv = process.env.EXPO_PUBLIC_API_URL;
  process.env.EXPO_PUBLIC_API_URL = 'https://api.riffs.test';
  try {
    const apiMod = loadTs('src/lib/api.ts', {
      'expo-constants': { __esModule: true, default: { expoConfig: {} } },
      'react-native': { Platform: { OS: 'ios' } },
      'expo-secure-store': { getItemAsync: async () => null, setItemAsync: async () => {}, deleteItemAsync: async () => {} },
    });

    // 2a. ETag / 304 Not Modified & session invalidation
    let calls = 0;
    let lastIfNoneMatch = null;
    global.fetch = async (_url, init) => {
      calls++;
      lastIfNoneMatch = init.headers['If-None-Match'] || null;
      if (lastIfNoneMatch === 'W/"v1"') {
        return { ok: false, status: 304, headers: { get: () => 'W/"v1"' }, json: async () => ({}) };
      }
      return { ok: true, status: 200, headers: { get: (k) => (k.toLowerCase() === 'etag' ? 'W/"v1"' : null) }, json: async () => ({ posts: ['p1'] }) };
    };
    const r1 = await apiMod.apiCached('/sync');
    assert.equal(r1.notModified, false);
    assert.deepEqual(r1.data, { posts: ['p1'] });
    assert.equal(lastIfNoneMatch, null);

    const r2 = await apiMod.apiCached('/sync');
    assert.equal(r2.notModified, true);
    assert.deepEqual(r2.data, { posts: ['p1'] });
    assert.equal(lastIfNoneMatch, 'W/"v1"');

    apiMod.clearApiCache();
    const r3 = await apiMod.apiCached('/sync');
    assert.equal(r3.notModified, false);
    assert.equal(lastIfNoneMatch, null);

    apiMod.setApiToken('tok-1');
    await apiMod.apiCached('/sync');
    apiMod.setApiToken('tok-2');
    await apiMod.apiCached('/sync');
    assert.equal(lastIfNoneMatch, null, 'Switching session token must clear ETag cache');

    // 2b. Timeout applies even when external AbortSignal is passed
    global.fetch = (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const callerCtrl = new AbortController();
    await assert.rejects(
      apiMod.api('/slow', { signal: callerCtrl.signal, timeoutMs: 35 }),
      (err) => err instanceof apiMod.ApiError && err.status === 0,
    );

    // 2c. In-flight GET dedup: caller A aborting does NOT kill caller B; all waiters aborting DOES abort fetch
    let fetchCount = 0;
    let underlyingAborted = false;
    let releaseFetch;
    global.fetch = (_url, init) => {
      fetchCount++;
      init.signal.addEventListener('abort', () => { underlyingAborted = true; });
      return new Promise((resolve) => {
        releaseFetch = () => resolve({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ ok: true }) });
      });
    };
    const ctrlA = new AbortController();
    const ctrlB = new AbortController();
    const pA = apiMod.api('/feed', { signal: ctrlA.signal, timeoutMs: 5000 });
    const pB = apiMod.api('/feed', { signal: ctrlB.signal, timeoutMs: 5000 });
    assert.equal(fetchCount, 1, 'Concurrent identical GETs must share 1 fetch');
    ctrlA.abort();
    await assert.rejects(pA);
    assert.equal(underlyingAborted, false, 'Aborting one waiter must not cancel remaining waiter');
    releaseFetch();
    assert.deepEqual(await pB, { ok: true });

    // All waiters aborting cancels underlying socket
    fetchCount = 0;
    underlyingAborted = false;
    const ctrlOnly = new AbortController();
    const pOnly = apiMod.api('/feed', { signal: ctrlOnly.signal, timeoutMs: 5000 });
    ctrlOnly.abort();
    await assert.rejects(pOnly);
    assert.equal(underlyingAborted, true, 'Aborting final waiter must abort underlying fetch');

    // Long-poll `/updates` must NOT be deduplicated
    fetchCount = 0;
    global.fetch = async () => {
      fetchCount++;
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ version: '1' }) };
    };
    await Promise.all([apiMod.api('/conversations/c1/updates?since=1'), apiMod.api('/conversations/c1/updates?since=1')]);
    assert.equal(fetchCount, 2, 'Long-poll updates must bypass GET deduplication');
    assert.ok(calls >= 5);
    console.log('API checks passed: ETag/304, cache clear, composed timeouts, and safe GET deduplication.');
  } finally {
    global.fetch = origFetch;
    if (origEnv === undefined) delete process.env.EXPO_PUBLIC_API_URL;
    else process.env.EXPO_PUBLIC_API_URL = origEnv;
  }

  // 3. LRU eviction & clearRemoteCaches in remote.ts and pages.ts
  const pagesMod = loadTs('src/ui/pages.ts', {
    react: { useCallback: (fn) => fn, useEffect: () => {}, useLayoutEffect: () => {}, useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    '../lib/api': { api: async () => ({}), errorMessage: (e) => String(e) },
    '../store/AppContext': { useSession: () => ({ user: null }) },
  });
  const remoteMod = loadTs('src/ui/remote.ts', {
    react: { useCallback: (fn) => fn, useEffect: () => {}, useState: (v) => [v, () => {}] },
    '../lib/api': { api: async () => ({}), errorMessage: (e) => String(e) },
    '../store/AppContext': { useSession: () => ({ user: null }) },
    './pages': pagesMod,
  });

  for (let i = 0; i < 55; i++) {
    remoteMod.writeRemoteCache(`k:${i}`, { i });
    pagesMod.writePageCache(`p:${i}`, { rows: [i], next: null });
    if (i === 10) {
      // Touch k:0 and p:0 so they become most-recently-used before eviction starts at > 50.
      assert.deepEqual(remoteMod.readRemoteCache('k:0'), { i: 0 });
      assert.deepEqual(pagesMod.readPageCache('p:0'), { rows: [0], next: null });
    }
  }
  assert.equal(remoteMod.remoteCacheSize(), 50);
  assert.equal(pagesMod.pagesCacheSize(), 50);
  assert.deepEqual(remoteMod.readRemoteCache('k:0'), { i: 0 }, 'LRU-touched remote entry must survive eviction');
  assert.equal(remoteMod.readRemoteCache('k:1'), undefined, 'Oldest untouched remote entry must be evicted');
  assert.deepEqual(pagesMod.readPageCache('p:0'), { rows: [0], next: null }, 'LRU-touched page entry must survive eviction');
  assert.equal(pagesMod.readPageCache('p:1'), undefined, 'Oldest untouched page entry must be evicted');

  remoteMod.clearRemoteCaches();
  assert.equal(remoteMod.remoteCacheSize(), 0);
  assert.equal(pagesMod.pagesCacheSize(), 0);
  console.log('Remote & Pages LRU cache checks passed: 50-entry cap, recency refresh, and clearRemoteCaches.');

  // 4. Draft persistence debounce + legacy v2 -> v3 migration in AppContext.tsx
  const appCtx = loadTs('src/store/AppContext.tsx', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: {} },
    react: { __esModule: true, default: {}, createContext: () => ({}), useCallback: (f) => f, useContext: () => null, useEffect: () => {}, useLayoutEffect: () => {}, useMemo: (f) => f(), useRef: (v) => ({ current: v }), useState: (v) => [v, () => {}] },
    'expo-splash-screen': { hideAsync: async () => {} },
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, StyleSheet: { absoluteFill: {} }, View: 'View' },
    '../lib/sample': { sampleRankings: [] },
    '../lib/api': { api: async () => ({}), apiCached: async () => ({ data: {}, notModified: false }), ApiError: Error, clearApiCache: () => {}, errorMessage: (e) => String(e), readToken: async () => null, setApiToken: () => {}, storeToken: async () => {} },
    '../lib/lastGame': { forgetRound: async () => {} },
    '../lib/invite': { clearInvite: async () => {} },
    '../ui/remote': { clearRemoteCaches: () => {} },
    '../ui/theme': { useTheme: () => ({ c: { bg: '#000' } }) },
  });

  const store = new Map();
  let multiSetCalls = 0;
  const mockStorage = {
    multiGet: async (keys) => keys.map((k) => [k, store.has(k) ? store.get(k) : null]),
    multiSet: async (pairs) => {
      multiSetCalls++;
      for (const [k, v] of pairs) store.set(k, v);
    },
    multiRemove: async (keys) => {
      for (const k of keys) store.delete(k);
    },
  };

  // Seed legacy v2 payload and verify transparent migration to split v3 keys
  const legacyPayload = {
    draft: { title: 'My Top 5', subtitle: 'Classics', items: [{ id: 's1', title: 'Track', artist: 'Band', kind: 'song' }], visibility: 'public' },
    moodDraft: { title: 'Night Drive', subtitle: '', items: [], tiles: [{ id: 'n1', type: 'note', text: 'neon' }], theme: 'night', visibility: 'public' },
    takeDraft: { title: 'Hot take', items: [], poll: false, visibility: 'public' },
    archivedDrafts: [{ id: 'd1', draft: { title: 'Old', subtitle: '', items: [], visibility: 'private' } }],
    archivedTakes: [],
    archivedMoods: [],
  };
  store.set('margin-drafts-v2:u42', JSON.stringify(legacyPayload));
  const migrated = await appCtx.readScopedDrafts(mockStorage, 'u42');
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.failed, false);
  assert.equal(migrated.state.draft.title, 'My Top 5');
  assert.equal(migrated.state.moodDraft.tiles.length, 1);
  assert.equal(migrated.state.archivedDrafts.length, 1);
  assert.equal(store.has('margin-drafts-v2:u42'), false, 'Legacy v2 key should be removed after migration');
  assert.equal(store.has('margin-draft-ranking-v3:u42'), true);

  // Subsequent read comes straight from v3 keys
  const secondRead = await appCtx.readScopedDrafts(mockStorage, 'u42');
  assert.equal(secondRead.migrated, false);
  assert.equal(secondRead.state.draft.title, 'My Top 5');

  // Corrupted legacy JSON fails gracefully without throwing
  store.set('margin-drafts-v2:broken', '{not valid json');
  const brokenRead = await appCtx.readScopedDrafts(mockStorage, 'broken');
  assert.equal(brokenRead.failed, true);
  assert.equal(brokenRead.state.draft.title, '');

  // Debounced persister: rapid typing coalesces into 1 lazy serialization & 1 multiSet
  multiSetCalls = 0;
  let serializeCalls = 0;
  let liveText = '';
  const persister = appCtx.createDraftPersister(mockStorage, 30);
  for (const ch of ['h', 'he', 'hel', 'hell', 'hello']) {
    liveText = ch;
    persister.schedule('margin-draft-take-v3:u42', () => {
      serializeCalls++;
      return JSON.stringify({ title: liveText });
    });
  }
  assert.equal(multiSetCalls, 0, 'Debounced writes must not fire synchronously on keystroke');
  assert.equal(serializeCalls, 0, 'Serialization must be deferred until debounce flush');
  await new Promise((r) => setTimeout(r, 60));
  await persister.pending();
  assert.equal(multiSetCalls, 1);
  assert.equal(serializeCalls, 1);
  assert.deepEqual(JSON.parse(store.get('margin-draft-take-v3:u42')), { title: 'hello' });

  // Explicit flush writes immediately without waiting for timer
  liveText = 'flushed';
  persister.schedule('margin-draft-take-v3:u42', () => JSON.stringify({ title: liveText }));
  await persister.flush();
  assert.equal(multiSetCalls, 2);
  assert.deepEqual(JSON.parse(store.get('margin-draft-take-v3:u42')), { title: 'flushed' });
  console.log('Draft persistence checks passed: legacy v2->v3 migration, corruption guard, lazy debounce, and flush.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
