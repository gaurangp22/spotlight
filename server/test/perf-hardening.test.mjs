import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db.mjs';
import { createApi, validatePost } from '../api.mjs';
import { verifyPassword } from '../security.mjs';
import { pushService } from '../push.mjs';

const song = (n, artist = 'Radiohead') => ({
  id: `song-${n}`, kind: 'song', title: `Track ${n}`, artist, genre: 'Alternative', year: '2007',
});

async function fixture(t, fetcher) {
  const db = await openDatabase({ url: '', file: ':memory:' });
  const server = createApi({ db, fetcher });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    server.shutdown();
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const request = async (path, { token, method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(`${base}/api${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, headers: res.headers, data };
  };
  const account = async (handle) => {
    const res = await request('/auth/register', {
      method: 'POST',
      body: { email: `${handle}@example.test`, handle, name: handle, password: 'a-long-password-123' },
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data;
  };
  return { db, server, port, base, request, account };
}

function rawGet(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('compression (br/gzip), Vary coexistence with CORS, and public cache headers', async (t) => {
  const { port, account, request } = await fixture(t, async () => new Response(JSON.stringify({
    results: Array.from({ length: 15 }, (_, i) => ({ trackId: 100 + i, trackName: `Song ${i}`, artistName: 'Radiohead', collectionName: 'In Rainbows' })),
  }), { status: 200 }));
  const alice = await account('alice');
  // Seed enough posts so /api/sync easily exceeds 1 KB threshold.
  for (let i = 0; i < 6; i++) {
    await request('/posts', { token: alice.token, method: 'POST', body: { kind: 'take', title: `Long musical take number ${i} about production and melodies.`, items: [song(i)], visibility: 'public' } });
  }

  const brRes = await rawGet(port, '/api/sync', {
    Authorization: `Bearer ${alice.token}`,
    'Accept-Encoding': 'gzip, br',
    Origin: 'http://localhost:8081',
  });
  assert.equal(brRes.status, 200);
  assert.equal(brRes.headers['content-encoding'], 'br');
  const varyTokens = String(brRes.headers.vary || '').toLowerCase().split(',').map((s) => s.trim());
  assert.ok(varyTokens.includes('origin'), `expected Vary to include Origin, got: ${brRes.headers.vary}`);
  assert.ok(varyTokens.includes('accept-encoding'), `expected Vary to include Accept-Encoding, got: ${brRes.headers.vary}`);
  assert.match(String(brRes.headers['access-control-allow-headers']), /If-None-Match/);
  assert.match(String(brRes.headers['access-control-expose-headers']), /ETag/);
  assert.equal(brRes.headers['access-control-max-age'], '86400');
  const brDecoded = JSON.parse(brotliDecompressSync(brRes.body).toString('utf8'));
  assert.equal(brDecoded.posts.length, 6);

  const gzRes = await rawGet(port, '/api/sync', {
    Authorization: `Bearer ${alice.token}`,
    'Accept-Encoding': 'gzip',
  });
  assert.equal(gzRes.status, 200);
  assert.equal(gzRes.headers['content-encoding'], 'gzip');
  const gzDecoded = JSON.parse(gunzipSync(gzRes.body).toString('utf8'));
  assert.equal(gzDecoded.posts.length, 6);

  const plainRes = await rawGet(port, '/api/sync', {
    Authorization: `Bearer ${alice.token}`,
    'Accept-Encoding': 'identity',
  });
  assert.equal(plainRes.status, 200);
  assert.equal(plainRes.headers['content-encoding'], undefined);
  assert.ok(brRes.body.length < plainRes.body.length, 'brotli payload should be smaller than uncompressed JSON');
  assert.ok(gzRes.body.length < plainRes.body.length, 'gzip payload should be smaller than uncompressed JSON');

  const cfg = await request('/config');
  assert.equal(cfg.headers.get('cache-control'), 'public, max-age=300');
  assert.ok(cfg.headers.get('etag'));

  const cat = await request('/catalog?kind=song&q=radiohead');
  assert.equal(cat.status, 200);
  assert.equal(cat.headers.get('cache-control'), 'public, max-age=600');
});

test('ETag / 304 Not Modified on /sync, /me, /me/ratings, /notifications, /people/:handle, /conversations', async (t) => {
  const { request, account } = await fixture(t);
  const alice = await account('alice'), bob = await account('bob');
  await request('/ratings', { token: alice.token, method: 'POST', body: { item: song(1), tier: 2, position: 0, review: 'Classic', visibility: 'public' } });
  await request('/people/alice/follow', { token: bob.token, method: 'PUT' });
  await request('/conversations', { token: alice.token, method: 'POST', body: { handles: ['bob'] } });

  // /api/me/ratings requires auth and matches /api/sync ratings shape.
  assert.equal((await request('/me/ratings')).status, 401);
  const myRatings = await request('/me/ratings', { token: alice.token });
  assert.equal(myRatings.status, 200);
  const sync1 = await request('/sync', { token: alice.token });
  assert.equal(sync1.status, 200);
  assert.deepEqual(myRatings.data.ratings, sync1.data.ratings);

  // Every cacheable private endpoint returns weak ETag and 304 when unchanged.
  for (const path of ['/sync', '/me', '/me/ratings', '/notifications', '/people/alice', '/conversations']) {
    const first = await request(path, { token: alice.token });
    assert.equal(first.status, 200, path);
    const etag = first.headers.get('etag');
    assert.ok(etag && etag.startsWith('W/"'), `${path} missing weak ETag: ${etag}`);
    assert.equal(first.headers.get('cache-control'), 'private, no-cache', path);
    const cached = await request(path, { token: alice.token, headers: { 'If-None-Match': etag } });
    assert.equal(cached.status, 304, `${path} should return 304 on matching ETag`);
    assert.equal(cached.data, null, `${path} 304 body must be empty`);
  }

  // Mutating state invalidates ETag cleanly.
  const oldSyncTag = sync1.headers.get('etag');
  await request('/posts', { token: alice.token, method: 'POST', body: { kind: 'take', title: 'Fresh take', items: [song(2)], visibility: 'public' } });
  const sync2 = await request('/sync', { token: alice.token, headers: { 'If-None-Match': oldSyncTag } });
  assert.equal(sync2.status, 200);
  assert.notEqual(sync2.headers.get('etag'), oldSyncTag);

  // PATCH /api/me preserves followers/following counts in response.
  const patched = await request('/me', { token: alice.token, method: 'PATCH', body: { name: 'Alice M', bio: 'Updated', status: 'Spinning' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.data.user.followers, 1);
  assert.equal(patched.data.user.following, 0);
});

test('SQLite PRAGMAs and EXPLAIN QUERY PLAN verify hot indexes and drop redundant messages_thread', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'riffs-pragma-'));
  const db = await openDatabase({ url: '', file: join(dir, 'test.db') });
  t.after(async () => { db.close(); await rm(dir, { recursive: true, force: true }); });

  assert.equal((await db.get('PRAGMA journal_mode')).journal_mode, 'wal');
  assert.equal((await db.get('PRAGMA synchronous')).synchronous, 1); // NORMAL
  assert.equal((await db.get('PRAGMA foreign_keys')).foreign_keys, 1);
  assert.equal((await db.get('PRAGMA temp_store')).temp_store, 2); // MEMORY
  assert.equal((await db.get('PRAGMA cache_size')).cache_size, -64000);
  assert.equal((await db.get('PRAGMA busy_timeout')).timeout, 5000);

  const redundant = await db.get("SELECT name FROM sqlite_master WHERE type='index' AND name='messages_thread'");
  assert.equal(redundant, undefined, 'redundant messages_thread index should be removed');

  const plan = async (sql, ...args) => (await db.all(`EXPLAIN QUERY PLAN ${sql}`, ...args)).map((r) => r.detail).join(' | ');
  assert.match(await plan('SELECT id FROM users ORDER BY created_at DESC, id DESC LIMIT 30'), /USING (COVERING )?INDEX users_created/);
  assert.match(await plan('SELECT id FROM users WHERE is_bot=1'), /USING (COVERING )?INDEX users_is_bot/);
  assert.match(await plan('SELECT id FROM posts ORDER BY created_at DESC, id DESC LIMIT 30'), /USING (COVERING )?INDEX posts_created_id/);
  assert.match(await plan("SELECT id FROM posts WHERE kind='pod' ORDER BY updated_at DESC LIMIT 20"), /USING INDEX posts_pods_updated/);
  assert.match(await plan('SELECT token_hash FROM sessions WHERE expires_at < ?', 1000), /USING (COVERING )?INDEX sessions_expires/);
  assert.match(await plan('SELECT item FROM saved_items WHERE user_id=? ORDER BY created_at DESC LIMIT 50', 'u1'), /USING INDEX saved_items_user_date/);
  assert.match(await plan('SELECT post_id FROM saved_posts WHERE user_id=? ORDER BY created_at DESC LIMIT 50', 'u1'), /USING (COVERING )?INDEX saved_posts_user_date/);
  assert.match(await plan('SELECT item FROM messages WHERE sender_id=? AND item IS NOT NULL AND deleted=0 ORDER BY created_at DESC LIMIT 50', 'u1'), /USING INDEX messages_sender_items/);
  assert.match(await plan('SELECT id FROM notifications WHERE user_id=? AND seen=0', 'u1'), /USING (COVERING )?INDEX notifications_user_seen/);
  assert.match(await plan('SELECT token FROM push_tokens WHERE user_id=?', 'u1'), /USING (COVERING )?INDEX push_tokens_user/);
  assert.match(await plan("SELECT 1 FROM bot_actions WHERE target=? AND kind='like'", 'p1'), /USING (COVERING )?INDEX bot_actions_target/);
});

test('>100-user exact handle lookups, twins discovery, suspended followers hiding, and block taste invalidation', async (t) => {
  const prevAdmin = process.env.ADMIN_TOKEN;
  process.env.ADMIN_TOKEN = 'test-admin-token-at-least-32-characters-long';
  t.after(() => { if (prevAdmin === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = prevAdmin; });

  const { db, request, account } = await fixture(t, async () => new Response(JSON.stringify({ results: [] }), { status: 200 }));
  const vintage = await account('vintage');
  const seeker = await account('seeker');
  // Put vintage far earlier in created_at, then insert 120 newer users whose handles contain "vintage".
  await db.run('UPDATE users SET created_at=? WHERE id=?', '2025-01-01T00:00:00.000Z', vintage.user.id);
  const stored = await db.get('SELECT password FROM users WHERE id=?', seeker.user.id);
  await db.batch(Array.from({ length: 120 }, (_, i) => ({
    sql: 'INSERT INTO users (id,email,handle,name,password,created_at) VALUES (?,?,?,?,?,?)',
    args: [`v-${i}`, `v${i}@example.test`, `vintage_${i}`, `Vintage Fan ${i}`, stored.password, `2026-06-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`],
  })));

  // Both rate the same 3 songs + vintage rates a 4th song so twin recommendations can pick it up.
  for (const n of [1, 2, 3]) {
    await request('/ratings', { token: vintage.token, method: 'POST', body: { item: song(n), tier: 2, position: 0, visibility: 'public' } });
    await request('/ratings', { token: seeker.token, method: 'POST', body: { item: song(n), tier: 2, position: 0, visibility: 'public' } });
  }
  await request('/ratings', { token: vintage.token, method: 'POST', body: { item: song(4, 'Portishead'), tier: 2, position: 0, visibility: 'public' } });

  // Exact lookups must find @vintage even though 120 newer users match "%vintage%".
  assert.equal((await request('/people/vintage', { token: seeker.token })).status, 200);
  assert.equal((await request('/people/vintage/follow', { token: seeker.token, method: 'PUT' })).status, 200);
  const match = await request('/people/vintage/match', { token: seeker.token });
  assert.equal(match.status, 200);
  assert.ok(match.data.percent >= 80);
  assert.equal((await request('/people/vintage/report', { token: seeker.token, method: 'POST', body: { reason: 'Test moderation report' } })).status, 201);

  const twins = await request('/twins', { token: seeker.token });
  assert.equal(twins.status, 200);
  assert.ok(twins.data.twins.some((x) => x.user.handle === '@vintage'), 'twins must find older shared-rating users beyond newest 100');

  // Recommendations include vintage's 4th song; blocking vintage must immediately invalidate taste cache.
  const recsBefore = await request('/recommendations?kind=song', { token: seeker.token });
  assert.ok(recsBefore.data.items.some((i) => i.id === 'song-4'), 'twin pick should appear before block');
  await request('/people/vintage/block', { token: seeker.token, method: 'PUT' });
  const recsAfter = await request('/recommendations?kind=song', { token: seeker.token });
  assert.equal(recsAfter.data.items.some((i) => i.id === 'song-4'), false, 'blocking twin must immediately evict cached twin picks');
  await request('/people/vintage/block', { token: seeker.token, method: 'DELETE' });

  // Suspending vintage must hide /followers and /following too.
  assert.equal((await request('/people/vintage/followers')).status, 200);
  assert.equal((await request('/admin/users/vintage', { token: process.env.ADMIN_TOKEN, method: 'PATCH', body: { suspended: true } })).status, 200);
  assert.equal((await request('/people/vintage/followers')).status, 404);
  assert.equal((await request('/people/vintage/following')).status, 404);
});

test('proxy signup OTP rate limit, per-route body limits, moodboard magic bytes, admin brute-force limit, verifyPassword guard', async (t) => {
  const prev = { proxy: process.env.TRUSTED_PROXY_IPS, key: process.env.RESEND_API_KEY, from: process.env.EMAIL_FROM, admin: process.env.ADMIN_TOKEN };
  process.env.TRUSTED_PROXY_IPS = '*';
  process.env.RESEND_API_KEY = 'test-key';
  process.env.EMAIL_FROM = 'Riffs <test@example.test>';
  process.env.ADMIN_TOKEN = 'test-admin-token-at-least-32-characters-long';
  t.after(() => {
    for (const [k, v] of [['TRUSTED_PROXY_IPS', prev.proxy], ['RESEND_API_KEY', prev.key], ['EMAIL_FROM', prev.from], ['ADMIN_TOKEN', prev.admin]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  });

  const { request, account } = await fixture(t, async () => new Response('{}', { status: 200 }));
  // 12 distinct forwarded IPs must all pass signup OTP limit (previously capped globally at 10 on 127.0.0.1).
  for (let i = 1; i <= 12; i++) {
    const res = await request('/auth/signup/request', {
      method: 'POST',
      headers: { 'X-Forwarded-For': `198.51.100.${i}` },
      body: { email: `user${i}@example.test` },
    });
    assert.equal(res.status, 200, `IP #${i} should not hit shared proxy limit`);
  }
  // 11th request from one IP hits 429.
  for (let i = 1; i <= 10; i++) {
    await request('/auth/signup/request', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.99' }, body: { email: `same${i}@example.test` } });
  }
  const blocked = await request('/auth/signup/request', { method: 'POST', headers: { 'X-Forwarded-For': '203.0.113.99' }, body: { email: 'same11@example.test' } });
  assert.equal(blocked.status, 429);

  // Per-route body size limits: reject >64 KB on /auth/login and unauthenticated /posts.
  const bigBody = JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(70 * 1024) });
  assert.equal((await request('/auth/login', { method: 'POST', body: bigBody })).status, 413);
  assert.equal((await request('/posts', { method: 'POST', body: bigBody })).status, 413);

  // Authenticated /posts allows >64 KB moodboards, and validates JPEG/PNG/WebP magic bytes.
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  const alice = await account('alice');
  const validJpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60 * 1024, 1)]).toString('base64');
  const validWebp = 'data:image/webp;base64,' + Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'binary').toString('base64');
  const okBoard = await request('/posts', {
    token: alice.token,
    method: 'POST',
    body: {
      kind: 'moodboard', title: 'Big valid board', visibility: 'public', items: [],
      tiles: [{ id: 'p1', type: 'photo', uri: validJpeg }, { id: 'p2', type: 'photo', uri: validWebp }],
    },
  });
  assert.equal(okBoard.status, 201, JSON.stringify(okBoard.data));
  assert.throws(() => validatePost({ kind: 'moodboard', title: 'Fake', visibility: 'public', items: [], tiles: [{ id: 'f1', type: 'photo', uri: 'data:image/jpeg;base64,ZmFrZQ==' }] }), /not a valid image/);
  assert.throws(() => validatePost({ kind: 'moodboard', title: 'Fake webp', visibility: 'public', items: [], tiles: [{ id: 'f2', type: 'photo', uri: 'data:image/webp;base64,ZmFrZQ==' }] }), /not a valid image/);

  // verifyPassword never throws on malformed hash strings.
  assert.equal(await verifyPassword('anything', 'not-a-valid-hash'), false);
  assert.equal(await verifyPassword('anything', 'salt:zzzz'), false);

  // Admin auth failures are rate-limited after 20 tries.
  for (let i = 0; i < 20; i++) {
    assert.equal((await request('/admin/reports', { token: 'wrong-token', headers: { 'X-Forwarded-For': '203.0.113.55' } })).status, 403);
  }
  assert.equal((await request('/admin/reports', { token: 'wrong-token', headers: { 'X-Forwarded-For': '203.0.113.55' } })).status, 429);
});

test('concurrent pod contributions, chat message sends, and category ratings have zero lost updates or sequence 500s', async (t) => {
  const { request, account } = await fixture(t);
  const alice = await account('alice'), bob = await account('bob');

  // Open pod concurrent contributions (CAS retry).
  const created = await request('/posts', {
    token: alice.token, method: 'POST',
    body: { kind: 'pod', title: 'Shared crate', open: true, visibility: 'public', items: [song(0)] },
  });
  assert.equal(created.status, 201);
  const podId = created.data.post.id;
  const contribResults = await Promise.all([1, 2, 3, 4, 5, 6].map((n) =>
    request(`/posts/${podId}/items`, { token: n % 2 ? alice.token : bob.token, method: 'POST', body: { item: song(n) } }),
  ));
  assert.ok(contribResults.every((r) => r.status === 200), JSON.stringify(contribResults.map((r) => r.status)));
  const finalPod = (await request(`/posts/${podId}`, { token: alice.token })).data.post;
  assert.equal(finalPod.items.length, 7, 'all 6 concurrent contributions must survive without lost updates');

  // Concurrent chat sends from both participants.
  const chat = await request('/conversations', { token: alice.token, method: 'POST', body: { handles: ['bob'] } });
  const convId = chat.data.conversation.id;
  const msgResults = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    request(`/conversations/${convId}/messages`, {
      token: i % 2 ? alice.token : bob.token,
      method: 'POST',
      body: { clientId: `concurrent-msg-${i}`, text: `Hello ${i}` },
    }),
  ));
  assert.ok(msgResults.every((r) => r.status === 201), JSON.stringify(msgResults.map((r) => r.status)));
  const thread = (await request(`/conversations/${convId}/messages`, { token: alice.token })).data;
  assert.deepEqual(thread.messages.map((m) => m.sequence), [1, 2, 3, 4, 5, 6, 7, 8]);

  // Concurrent category rating insertions must keep contiguous positions.
  const rateResults = await Promise.all([10, 11, 12, 13, 14, 15].map((n) =>
    request('/ratings', { token: alice.token, method: 'POST', body: { item: song(n), tier: 2, position: 0, visibility: 'public' } }),
  ));
  assert.ok(rateResults.every((r) => r.status === 201));
  const ratings = (await request('/me/ratings', { token: alice.token })).data.ratings;
  assert.deepEqual(ratings.map((r) => r.position), [0, 1, 2, 3, 4, 5]);
});

test('live chat cleans up waiters immediately on disconnect and server.shutdown() unblocks active long-pollers', async (t) => {
  const { server, base, request, account } = await fixture(t);
  const alice = await account('alice'), bob = await account('bob');
  const convId = (await request('/conversations', { token: alice.token, method: 'POST', body: { handles: ['bob'] } })).data.conversation.id;
  const initial = (await request(`/conversations/${convId}/messages`, { token: alice.token })).data;

  // 1. Client disconnect immediately cleans up waiter instead of leaking for WAIT_MS.
  const controller = new AbortController();
  const poll = fetch(`${base}/api/conversations/${convId}/updates?since=${encodeURIComponent(initial.version)}`, {
    headers: { Authorization: `Bearer ${alice.token}` },
    signal: controller.signal,
  }).catch(() => null);
  for (let i = 0; i < 40 && server.liveWaiters(convId) === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(server.liveWaiters(convId), 1);
  controller.abort();
  await poll;
  for (let i = 0; i < 40 && server.liveWaiters(convId) > 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(server.liveWaiters(convId), 0, 'aborted client must release waiter immediately');

  // 2. Active long-poll does not deadlock server.shutdown() + server.close().
  const hanging = fetch(`${base}/api/conversations/${convId}/updates?since=${encodeURIComponent(initial.version)}`, {
    headers: { Authorization: `Bearer ${bob.token}` },
  });
  for (let i = 0; i < 40 && server.liveWaiters(convId) === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(server.liveWaiters(convId), 1);
  const started = Date.now();
  server.shutdown();
  const [resp] = await Promise.all([hanging, new Promise((resolve) => server.close(resolve))]);
  assert.equal(resp.status, 200);
  assert.ok(Date.now() - started < 1000, 'shutdown with active long-poll must finish immediately, not wait 15s');
});

test('pushService batches send and getReceipts calls into single Expo API requests', async (t) => {
  const before = process.env.PUSH_ENABLED;
  process.env.PUSH_ENABLED = '1';
  t.after(() => { if (before === undefined) delete process.env.PUSH_ENABLED; else process.env.PUSH_ENABLED = before; });

  const { db, request, account } = await fixture(t);
  const alice = await account('alice'), bob = await account('bob'), carol = await account('carol');
  await request('/me/preferences', { token: bob.token, method: 'PATCH', body: { push: true } });
  await request('/me/preferences', { token: carol.token, method: 'PATCH', body: { push: true } });
  await request('/push/token', { token: bob.token, method: 'PUT', body: { token: 'ExpoPushToken[bob-good]' } });
  await request('/push/token', { token: bob.token, method: 'PUT', body: { token: 'ExpoPushToken[bob-dead]' } });
  await request('/push/token', { token: carol.token, method: 'PUT', body: { token: 'ExpoPushToken[carol-good]' } });

  const calls = [];
  const push = pushService({
    db,
    getPost: async () => ({ id: 'p1' }),
    fetcher: async (url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push({ url, body });
      if (url.endsWith('/send')) {
        return {
          ok: true,
          json: async () => ({
            data: body.map((msg, idx) => msg.to === 'ExpoPushToken[bob-dead]'
              ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
              : { status: 'ok', id: `ticket-${idx}` }),
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          data: Object.fromEntries(body.ids.map((id) => [id, { status: 'ok' }])),
        }),
      };
    },
  });
  t.after(push.close);

  await push.enqueueMany([bob.user.id, carol.user.id], alice.user.id, 'club', null);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM push_jobs')).n, 3);
  await push.flush();

  // One batched /send call for all 3 notifications!
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/send'));
  assert.equal(calls[0].body.length, 3);
  // Dead token deleted; 2 good jobs now hold tickets.
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM push_tokens')).n, 2);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM push_jobs WHERE ticket IS NOT NULL')).n, 2);

  // Move due_at into the past and verify one batched /getReceipts call cleans both jobs.
  await db.run('UPDATE push_jobs SET due_at=0');
  await push.flush();
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.endsWith('/getReceipts'));
  assert.equal(calls[1].body.ids.length, 2);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM push_jobs')).n, 0);
});

test('server.shutdown() closes keep-alive sockets for in-flight normal requests without 65s hang', async (t) => {
  const db = await openDatabase({ url: '', file: ':memory:' });
  let releaseHealth;
  let healthEntered;
  const entered = new Promise((resolve) => { healthEntered = resolve; });
  const slowDb = {
    ...db,
    get: async (sql, ...args) => {
      if (sql === 'SELECT 1') {
        healthEntered();
        await new Promise((resolve) => { releaseHealth = resolve; });
      }
      return db.get(sql, ...args);
    },
  };
  const server = createApi({ db: slowDb });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(() => db.close());

  const inflight = fetch(`http://127.0.0.1:${port}/api/health`);
  await entered;
  const started = Date.now();
  server.shutdown();
  const closing = new Promise((resolve) => server.close(resolve));
  setTimeout(() => releaseHealth(), 30);
  const [res] = await Promise.all([inflight, closing]);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('connection')?.toLowerCase(), 'close');
  assert.ok(Date.now() - started < 1000, `expected <1000ms shutdown, took ${Date.now() - started}ms`);
});
