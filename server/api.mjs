import { board } from './challenges.mjs';
import { webSettings } from './web-origin.mjs';
import { drops, today } from './drops.mjs';
import { pulseService } from './pulse.mjs';
import { trivia, highlights } from './trivia.mjs';
import { createServer } from 'node:http';
import { duel } from './duel.mjs';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { brotliCompress as brotliCb, gzip as gzipCb, constants as zlibConstants } from 'node:zlib';
import { promisify } from 'node:util';
import { isIP } from 'node:net';
import { digest, equalText, randomToken, hashPassword, verifyPassword, fail, text, password, reservedHandle, displayName } from './security.mjs';
import { spotifyService } from './spotify.mjs';
import { expansionRoutes } from './expansion.mjs';
import { pushService } from './push.mjs';
import { playlistLink, playlistSource } from './playlist.mjs';
import { pages } from './pages.mjs';
import { ALBUM_LIMIT, catalogService } from './catalog.mjs';
import { emailOtpService } from './email-otp.mjs';
import { communityRoutes } from './community.mjs';
import { betaRoutes } from './beta.mjs';
import { leadArtist, tasteService } from './taste.mjs';

const now = () => new Date().toISOString();
const brotli = promisify(brotliCb), gzip = promisify(gzipCb);
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MAX_BODY = 14 * 1024 * 1024;
const DEFAULT_MAX_BODY = 64 * 1024;
const MAX_RATES = 50000;
const SESSION_LIFETIME = 30 * 24 * 60 * 60 * 1000;
const PUBLIC_USER = 'id, handle, name, bio, status, avatar, favorite_artists, onboarding_complete, email_verified, created_at, is_bot';
const INSERT_POST = 'INSERT INTO posts (id, user_id, kind, title, subtitle, items, tiles, theme, visibility, origin_id, created_at, updated_at, meta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)';
const anonymousId = '';
export const CATEGORIES = ['song', 'album', 'artist', 'movie', 'show', 'podcast', 'book', 'game'];
// Each gut reaction owns a band of the 0–10 scale; position inside the band sets the exact score.
const TIER_RANGE = { 2: [6.8, 10], 1: [3.4, 6.7], 0: [0, 3.3] };
export function tierScores(tier, count) {
  const [lo, hi] = TIER_RANGE[tier];
  return Array.from({ length: count }, (_, i) => Math.round((lo + (hi - lo) * (count - i) / count) * 10) / 10);
}
const ITEM_ID = /^[A-Za-z0-9_.:-]{1,150}$/;
export const POD_LIMIT = 500;

function profile(row) { return { id: row.id, fandom: row.fandom ? JSON.parse(row.fandom) : undefined, pinnedId: row.pinned_id || undefined, perfectRounds: row.perfect_rounds || undefined, handle: `@${row.handle}`, name: row.name, ...(row.is_bot ? { bot: true } : {}), bio: row.bio, status: row.status || '', avatar: row.avatar || undefined, favoriteArtists: JSON.parse(row.favorite_artists || '[]'), onboardingComplete: !!row.onboarding_complete, emailVerified: !!row.email_verified, followers: row.followers || 0, following: row.following || 0 }; }
function hasValidImageMagic(dataUri, allowWebp = false) {
  const comma = dataUri.indexOf(',');
  if (comma < 0) return false;
  const bytes = Buffer.from(dataUri.slice(comma + 1), 'base64');
  if (dataUri.startsWith('data:image/jpeg')) return bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (dataUri.startsWith('data:image/png')) return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIG);
  if (allowWebp && dataUri.startsWith('data:image/webp')) {
    return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}
function avatarData(value) {
  if (value === '') return '';
  if (typeof value !== 'string' || value.length > 240000 || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(value)) fail(400, 'Choose a JPEG or PNG profile photo under 180 KB.');
  if (!hasValidImageMagic(value, false)) fail(400, 'This profile photo is not a valid image.');
  return value;
}
// 30-second previews come from Apple's catalog; nothing else may be embedded as playable audio.
const PREVIEW_HOSTS = /(^|\.)(apple\.com|mzstatic\.com)$/;
function previewUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) fail(400, 'Invalid preview link.');
  let url;
  try { url = new URL(value); } catch { fail(400, 'Invalid preview link.'); }
  if (url.protocol !== 'https:') fail(400, 'Preview links must use HTTPS.');
  if (!PREVIEW_HOSTS.test(url.hostname)) fail(400, 'Previews can only come from Apple Music.');
  return value;
}

/**
 * How alike two people's taste is, from their ratings: agreement on the things both rated, weighted by
 * how much of the smaller collection overlaps, plus how many artists they share. 0-100, or null when
 * either side has rated fewer than three things.
 */
export function tasteMatch(mine, theirs) {
  const parse = (r) => ({ id: r.item_id, score: r.score, item: typeof r.item === 'string' ? JSON.parse(r.item) : r.item });
  const a = mine.map(parse), b = theirs.map(parse);
  const byId = new Map(b.map((r) => [r.id, r]));
  const shared = a.filter((r) => byId.has(r.id)).map((r) => ({ item: r.item, mine: r.score, theirs: byId.get(r.id).score }));
  const artists = (list) => {
    const found = new Map();
    for (const { item } of list) {
      if (!['song', 'album', 'artist'].includes(item.kind)) continue;
      const name = leadArtist(item.kind === 'artist' ? item.title : item.artist);
      if (!name) continue;
      const key = name.toLowerCase();
      const entry = found.get(key) || { name, count: 0 };
      entry.count++;
      // An artist's own photo beats an album cover for the chip.
      if (item.artwork && (item.kind === 'artist' || !entry.artwork)) entry.artwork = item.artwork;
      found.set(key, entry);
    }
    return found;
  };
  const ours = artists(a), yours = artists(b);
  const common = [...ours.keys()].filter((k) => yours.has(k));
  const union = new Set([...ours.keys(), ...yours.keys()]).size;
  const sharedArtists = common
    .map((k) => ({ name: ours.get(k).name, artwork: ours.get(k).artwork || yours.get(k).artwork, weight: ours.get(k).count + yours.get(k).count }))
    .sort((x, y) => y.weight - x.weight).slice(0, 8).map(({ name, artwork }) => ({ name, ...(artwork ? { artwork } : {}) }));
  const closest = shared.sort((x, y) => Math.abs(x.mine - x.theirs) - Math.abs(y.mine - y.theirs)).slice(0, 12);
  if (a.length < 3 || b.length < 3) return { percent: null, shared: closest, sharedArtists };
  const agreement = shared.length ? shared.reduce((sum, r) => sum + 1 - Math.abs(r.mine - r.theirs) / 10, 0) / shared.length : 0;
  const coverage = shared.length / Math.min(a.length, b.length);
  const artistOverlap = union ? common.length / union : 0;
  const percent = Math.round(100 * Math.min(1, (union ? 0.6 : 1) * agreement * Math.sqrt(coverage) + 0.4 * Math.sqrt(artistOverlap)));
  return { percent, shared: closest, sharedArtists };
}
function safeUrl(value) {
  if (!value) return undefined;
  if (typeof value !== 'string' || value.length > 2000) fail(400, 'Invalid artwork link.');
  try { if (new URL(value).protocol !== 'https:') fail(400, 'Artwork links must use HTTPS.'); } catch { fail(400, 'Invalid artwork link.'); }
  return value;
}
export function validateItem(i, { allowAddedBy = false, allowScore = false } = {}) {
  if (!i || typeof i !== 'object' || Array.isArray(i)) fail(400, 'Invalid pick.');
  const id = text(i.id, 'Item ID', 1, 150);
  if (!ITEM_ID.test(id)) fail(400, 'Invalid item ID.');
  if (!CATEGORIES.includes(i.kind)) fail(400, 'Invalid category.');
  return { id, kind: i.kind, title: text(i.title, 'Title', 1, 300), artist: text(i.artist, 'Artist', 1, 300),
    ...(i.album ? { album: text(i.album, 'Album', 1, 300) } : {}),
    ...(i.genre ? { genre: text(i.genre, 'Genre', 1, 60) } : {}),
    ...(i.year ? { year: /^\d{4}$/.test(String(i.year)) ? String(i.year) : fail(400, 'Invalid release year.') } : {}),
    ...(i.artwork ? { artwork: safeUrl(i.artwork) } : {}),
    ...(i.externalUrl ? { externalUrl: safeUrl(i.externalUrl) } : {}),
    ...(i.spotifyId ? { spotifyId: text(i.spotifyId, 'Spotify ID', 1, 50) } : {}),
    ...(i.previewUrl ? { previewUrl: previewUrl(i.previewUrl) } : {}),
    ...(allowAddedBy && typeof i.addedBy === 'string' && /^@[a-z0-9_]{3,24}$/.test(i.addedBy) ? { addedBy: i.addedBy } : {}),
    ...(allowScore && i.favourite === true ? { favourite: true } : {}),
    ...(allowScore && i.score !== undefined ? { score: Number.isFinite(i.score) && i.score >= 0 && i.score <= 10 ? Math.round(i.score * 10) / 10 : fail(400, 'Scores run from 0 to 10.') } : {}),
  };
}
export function validatePost(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Send a valid post.');
  if (body.kind !== undefined && !['ranking', 'moodboard', 'pod', 'take'].includes(body.kind)) fail(400, 'Choose a valid post type.');
  const kind = ['moodboard', 'pod', 'take'].includes(body.kind) ? body.kind : 'ranking';
  if (!['public', 'followers', 'private'].includes(body.visibility)) fail(400, 'Choose a valid visibility.');
  const items = Array.isArray(body.items) ? body.items : [];
  // An album rating scores every track, however long the album; it keeps a copy of the album itself.
  const album = kind === 'ranking' && body.album ? validateItem(body.album) : null;
  if (album && album.kind !== 'album') fail(400, 'Choose an album to rate.');
  if (album && items.length > ALBUM_LIMIT) fail(400, `An album rating holds up to ${ALBUM_LIMIT} tracks.`);
  // Pods hold whole playlists; rankings stay short enough to actually order.
  if (!album && items.length > (kind === 'pod' ? POD_LIMIT : 100)) fail(400, kind === 'pod' ? `A pod holds up to ${POD_LIMIT} songs.` : 'Rank between 2 and 100 picks.');
  if (kind === 'ranking' && items.length < 2) fail(400, album ? 'Score at least two tracks to post.' : 'Rank between 2 and 100 picks.');
  // A take is a short opinion with at most one attached pick, or a this-or-that poll between exactly two.
  const poll = kind === 'take' && body.poll === true;
  if (poll && items.length !== 2) fail(400, 'A poll needs exactly two picks.');
  if (kind === 'take' && !poll && items.length > 1) fail(400, 'Attach one pick to a take, or make it a poll.');
  const seen = new Set();
  const clean = items.map((i) => {
    const item = validateItem(i, { allowAddedBy: kind === 'pod', allowScore: !!album });
    if (seen.has(item.id)) fail(400, 'A pick can only appear once.');
    seen.add(item.id);
    return item;
  });
  const tiles = kind === 'moodboard' && Array.isArray(body.tiles) ? body.tiles : [];
  if (tiles.length > 12 || (kind === 'moodboard' && !tiles.length && !clean.length)) fail(400, 'Add music, a photo, or a note to your mood board.');
  const cleanTiles = tiles.map((t) => {
    if (!t || typeof t !== 'object' || Array.isArray(t)) fail(400, 'Invalid mood board tile.');
    const id = text(t.id, 'Tile ID', 1, 100);
    if (seen.has(id)) fail(400, 'Each tile must have a unique ID.');
    seen.add(id);
    if (t.type === 'note') return { id, type: 'note', text: text(t.text, 'Note', 1, 500) };
    if (t.type === 'photo') {
      if (typeof t.uri !== 'string' || t.uri.length > 1100000 || !/^data:image\/(jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(t.uri)) fail(400, 'Choose a smaller photo (under 800 KB).');
      if (!hasValidImageMagic(t.uri, true)) fail(400, 'This mood board photo is not a valid image.');
      return { id, type: 'photo', uri: t.uri, text: text(t.text || '', 'Caption', 0, 500) };
    }
    fail(400, 'Invalid mood board tile.');
  });
  return { kind, title: kind === 'take' ? text(body.title, 'Take', 1, 280) : text(body.title, 'Title', 1, 100), subtitle: text(body.subtitle || '', 'Description', 0, 500), items: clean, tiles: cleanTiles,
    theme: ['night', 'paper', 'rose', 'forest'].includes(body.theme) ? body.theme : 'night', visibility: body.visibility,
    originId: typeof body.originId === 'string' ? body.originId.slice(0, 150) : null,
    meta: kind === 'pod' ? { open: body.open === true, ...(body.sourceUrl ? { sourceUrl: playlistSource(body.sourceUrl) } : {}) } : poll ? { poll: true } : album ? { album } : {},
  };
}

export function createApi({ db, key = randomBytes(32), fetcher = fetch } = {}) {
  const spotify = spotifyService(db, key, fetcher);
  const catalog = catalogService(fetcher);
  const emailOtp = emailOtpService(db, key, fetcher);
  const rates = new Map();
  // Expiring, bounded buckets do not retain a history of client IPs.
  const rateCleanup = setInterval(() => { for (const [id, entry] of rates) if (entry.until < Date.now()) rates.delete(id); }, 60000).unref();
  function hit(id, windowMs) {
    const nowMs = Date.now(), current = rates.get(id);
    if (!current || current.until < nowMs) {
      if (rates.size >= MAX_RATES) {
        for (const [k, entry] of rates) if (entry.until < nowMs) rates.delete(k);
        while (rates.size >= MAX_RATES) rates.delete(rates.keys().next().value);
      }
      rates.set(id, { count: 1, until: nowMs + windowMs });
      return 1;
    }
    return ++current.count;
  }
  function limited(id, limit, message = 'Too many attempts. Please try again later.') {
    const current = rates.get(id);
    if (current && current.until >= Date.now() && current.count >= limit) fail(429, message);
  }
  function rate(id, limit, windowMs) {
    if (hit(id, windowMs) > limit) fail(429, 'Too many attempts. Please try again later.');
  }
  const production = process.env.NODE_ENV === 'production';
  const { origins, webApp } = webSettings();
  const blockedSQL = `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id = ? AND b.blocked_id = p.user_id) OR (b.blocked_id = ? AND b.user_id = p.user_id))`;
  const visibleSQL = `(p.user_id = ? OR p.visibility = 'public' OR (p.visibility = 'followers' AND EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followed_id = p.user_id))) AND ${blockedSQL} AND NOT EXISTS (SELECT 1 FROM users su WHERE su.id = p.user_id AND su.suspended = 1)`;
  const viewerArgs = (id) => [id || anonymousId, id || anonymousId, id || anonymousId, id || anonymousId];
  const taste = tasteService({ db, catalog, fetcher, match: tasteMatch, visibleSQL, viewerArgs });

  async function userFor(req) {
    const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    if (!token) return null;
    return await db.get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.suspended=0`, digest(token), Date.now()) || null;
  }
  function requireUser(user) { if (!user) fail(401, 'Sign in to continue.'); return user; }
  async function session(user) {
    if (user.suspended) fail(403, 'This account has been suspended. Contact support if you think this is a mistake.');
    const token = randomToken();
    await db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    await db.run('INSERT INTO sessions VALUES (?, ?, ?)', digest(token), user.id, Date.now() + SESSION_LIFETIME);
    return { token, user: profile(user) };
  }
  async function getPost(id, viewer) {
    const p = await db.get(`SELECT p.*, u.handle, u.name, u.avatar FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=? AND ${visibleSQL}`, id, ...viewerArgs(viewer));
    if (!p) fail(404, 'This post is unavailable or private.');
    return p;
  }
  // House bots are labelled everywhere they appear; their ids rarely change, so they're cached briefly.
  let botCache = { ids: new Set(), until: 0 }, botInflight = null;
  async function botIds() {
    if (botCache.until > Date.now()) return botCache.ids;
    if (!botInflight) {
      botInflight = db.all('SELECT id FROM users WHERE is_bot=1')
        .then((rows) => { botCache = { ids: new Set(rows.map((r) => r.id)), until: Date.now() + 30000 }; return botCache.ids; })
        .finally(() => { botInflight = null; });
    }
    return botInflight;
  }
  async function postsJSON(rows, viewer) {
    if (!rows.length) return [];
    const ids = JSON.stringify(rows.map((p) => p.id));
    const reviewIds = rows.filter((p) => p.kind === 'review').map((p) => p.id);
    const pollIds = rows.filter((p) => p.kind === 'take' && JSON.parse(p.meta || '{}').poll).map((p) => p.id);
    const v = viewer || '';
    const [bots, commentRows, reactionRows, ratingRows, pollRows] = await Promise.all([
      botIds(),
      db.all(`SELECT id, user_id, post_id, text, item_id, created_at, parent_id, name, handle, avatar FROM (
        SELECT c.*, u.name, u.handle, u.avatar,
          ROW_NUMBER() OVER (PARTITION BY c.post_id ORDER BY c.created_at DESC, c.id DESC) AS rn
        FROM comments c JOIN users u ON u.id=c.user_id
        WHERE c.post_id IN (SELECT value FROM json_each(?)) AND u.suspended=0
          AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=c.user_id) OR (b.blocked_id=? AND b.user_id=c.user_id))
      ) WHERE rn <= 200 ORDER BY post_id, rn DESC`, ids, v, v),
      db.all(`SELECT post_id, COUNT(*) AS count, MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS reacted
        FROM reactions WHERE post_id IN (SELECT value FROM json_each(?)) GROUP BY post_id`, v, ids),
      reviewIds.length
        ? db.all('SELECT post_id, score, tier FROM ratings WHERE post_id IN (SELECT value FROM json_each(?))', JSON.stringify(reviewIds))
        : [],
      pollIds.length
        ? db.all('SELECT post_id, choice, COUNT(*) AS n, MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS mine FROM poll_votes WHERE post_id IN (SELECT value FROM json_each(?)) GROUP BY post_id, choice', v, JSON.stringify(pollIds))
        : [],
    ]);
    const commentsByPost = new Map();
    for (const c of commentRows) {
      let list = commentsByPost.get(c.post_id);
      if (!list) { list = []; commentsByPost.set(c.post_id, list); }
      list.push({ id: c.id, userId: c.user_id, author: c.name, ...(bots.has(c.user_id) ? { bot: true } : {}), handle: `@${c.handle}`, avatar: c.avatar || undefined, text: c.text, itemId: c.item_id || undefined, parentId: c.parent_id || undefined, createdAt: c.created_at });
    }
    const reactionsByPost = new Map(reactionRows.map((r) => [r.post_id, r]));
    const ratingsByPost = new Map(ratingRows.map((r) => [r.post_id, r]));
    const pollsByPost = new Map();
    for (const r of pollRows) {
      let list = pollsByPost.get(r.post_id);
      if (!list) { list = []; pollsByPost.set(r.post_id, list); }
      list.push(r);
    }
    return rows.map((p) => {
      const meta = JSON.parse(p.meta || '{}');
      const reaction = reactionsByPost.get(p.id) || { count: 0, reacted: 0 };
      const rating = p.kind === 'review' ? ratingsByPost.get(p.id) : null;
      let poll;
      if (p.kind === 'take' && meta.poll) {
        const voteRows = pollsByPost.get(p.id) || [];
        const counts = [0, 1].map((c) => voteRows.find((r) => r.choice === c)?.n || 0);
        const mine = voteRows.find((r) => r.mine)?.choice ?? null;
        // Results stay hidden until you vote so the tally can't sway you; the author always sees them.
        poll = { total: counts[0] + counts[1], mine, counts: mine !== null || (!!viewer && p.user_id === viewer) ? counts : null };
      }
      return { id: p.id, userId: p.user_id, kind: p.kind, title: p.title, subtitle: p.subtitle,
        ...(rating ? { score: rating.score, tier: rating.tier } : {}), ...(p.kind === 'pod' ? { open: !!meta.open } : {}), ...(poll ? { poll } : {}),
        author: p.name, handle: `@${p.handle}`, ...(bots.has(p.user_id) ? { authorBot: true } : {}), avatar: p.avatar || undefined, clubId: meta.clubId, items: JSON.parse(p.items), tiles: JSON.parse(p.tiles), theme: p.theme,
        sourceUrl: meta.sourceUrl, ...(meta.album ? { album: meta.album } : {}),
        createdAt: p.created_at, updatedAt: p.updated_at, visibility: p.visibility,
        reactionCount: reaction.count, reacted: !!reaction.reacted,
        comments: commentsByPost.get(p.id) || [],
        originId: p.origin_id || undefined,
      };
    });
  }
  const postJSON = async (p, viewer) => (await postsJSON([p], viewer))[0];
  const userLocks = new Map();
  function withUserLock(userId, fn) {
    const prev = userLocks.get(userId) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    const tracked = next.finally(() => { if (userLocks.get(userId) === tracked) userLocks.delete(userId); });
    userLocks.set(userId, tracked);
    return next;
  }
  /** Rewrites tier, position, and score for a user's ratings in one category, in the given order. */
  function reorder(userId, tiers) {
    const statements = [];
    for (const tier of [2, 1, 0]) {
      const scores = tierScores(tier, tiers[tier].length);
      tiers[tier].forEach((itemId, position) => statements.push({ sql: 'UPDATE ratings SET tier=?, position=?, score=? WHERE user_id=? AND item_id=?', args: [tier, position, scores[position], userId, itemId] }));
    }
    return statements;
  }
  async function tiersFor(userId, category, exclude) {
    const rows = await db.all('SELECT item_id, tier FROM ratings WHERE user_id=? AND category=? ORDER BY tier DESC, position', userId, category);
    const tiers = { 0: [], 1: [], 2: [] };
    for (const row of rows) if (row.item_id !== exclude) tiers[row.tier].push(row.item_id);
    return tiers;
  }
  function ratingJSON(r) {
    return { item: JSON.parse(r.item), category: r.category, tier: r.tier, position: r.position, score: r.score, postId: r.post_id,
      review: r.subtitle ?? '', visibility: r.visibility, createdAt: r.created_at, updatedAt: r.updated_at };
  }
  async function notify(target, actor, kind, postId = null) {
    if (target === actor) return;
    if (await db.get('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', target, actor, actor, target)) return;
    await db.run('INSERT INTO notifications VALUES (?, ?, ?, ?, ?, 0, ?)', randomUUID(), target, actor, postId, kind, now());
    await push.enqueue(target, actor, kind, postId, null, { skipBlockCheck: true });
  }
  async function findVisibleUser(handle, viewer, { counts = false } = {}) {
    const v = viewer || '';
    const extra = counts ? ', (SELECT COUNT(*) FROM follows WHERE followed_id=u.id) AS followers, (SELECT COUNT(*) FROM follows WHERE follower_id=u.id) AS following' : '';
    return db.get(`SELECT ${PUBLIC_USER}${extra} FROM users u WHERE u.handle=? AND u.suspended=0 AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id))`, handle.toLowerCase(), v, v);
  }
  async function people(viewer, query = '') {
    return (await db.all(`SELECT ${PUBLIC_USER} FROM users u WHERE (handle LIKE ? OR name LIKE ?) AND u.suspended=0 AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) ORDER BY created_at DESC LIMIT 100`, `%${query}%`, `%${query}%`, viewer || '', viewer || '')).map(profile);
  }
  function bodyLimit(method, path, user) {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return 0;
    if (user && (path === '/api/posts' || /^\/api\/posts\/[a-zA-Z0-9-]+$/.test(path)) && (method === 'POST' || method === 'PUT')) return MAX_BODY;
    if (user && path === '/api/ratings/import' && method === 'POST') return 512 * 1024;
    if (user && path === '/api/me' && method === 'PATCH') return 320 * 1024;
    return DEFAULT_MAX_BODY;
  }
  async function readBody(req, maxBytes = DEFAULT_MAX_BODY) {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      fail(413, 'This upload is too large. Choose smaller photos.');
    }
    let bytes = 0; const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > maxBytes) fail(413, 'This upload is too large. Choose smaller photos.');
      chunks.push(chunk);
    }
    try {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Send a JSON object.');
      return body;
    } catch { fail(400, 'Invalid JSON object.'); }
  }
  function appendVary(res, value) {
    const existing = res.getHeader('Vary');
    const current = existing ? String(existing).split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (!current.some((s) => s.toLowerCase() === value.toLowerCase())) {
      current.push(value);
      res.setHeader('Vary', current.join(', '));
    }
  }
  function matchesEtag(ifNoneMatch, etag) {
    if (!ifNoneMatch) return false;
    const strip = (s) => s.trim().replace(/^W\//i, '');
    const target = strip(etag);
    return String(ifNoneMatch).split(',').some((candidate) => candidate.trim() === '*' || strip(candidate) === target);
  }
  let proxyEnv = null, proxyList = [];
  function trustedProxies() {
    const raw = process.env.TRUSTED_PROXY_IPS || '';
    if (raw !== proxyEnv) { proxyEnv = raw; proxyList = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : []; }
    return proxyList;
  }
  const pulse = pulseService({ db, fetcher, validateItem, requireUser, rate, blockedSQL, profile });
  const push = pushService({ db, fetcher, getPost });
  const community = communityRoutes({ db, profile, validateItem, getPost, postJSON, postsJSON, visibleSQL, viewerArgs, notify, push, taste });
  const expansion = expansionRoutes({ db, key, profile, validateItem, getPost, postJSON, postsJSON, visibleSQL, viewerArgs, emailOtp, push, taste });
  const beta = betaRoutes({ db, profile, notify, webApp });
  let closed = false;
  // Include replacement sockets opened after an aborted poll, even before
  // their first request. Keep pipelined responses alive until all finish.
  const connections = new Map();
  const server = createServer(async (req, res) => {
    const socket = req.socket;
    connections.set(socket, (connections.get(socket) || 0) + 1);
    const requestId = randomUUID();
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (closed) res.setHeader('Connection', 'close');
    res.once('finish', () => {
      if (!connections.has(socket)) return;
      const pending = connections.get(socket) - 1;
      connections.set(socket, pending);
      if (closed && !pending) socket.end();
    });
    const sendBytes = async (raw, contentType, status = 200, { etag = false, cache = null, extraHeaders = null } = {}) => {
      if (res.writableEnded || res.destroyed) return;
      if (closed) res.setHeader('Connection', 'close');
      if (cache) res.setHeader('Cache-Control', cache);
      if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
      if (raw.length >= 1024 && status !== 204) appendVary(res, 'Accept-Encoding');
      if (etag && status === 200 && req.method === 'GET') {
        const tag = `W/"${createHash('sha256').update(raw).digest('base64url').slice(0, 22)}"`;
        res.setHeader('ETag', tag);
        if (!cache) res.setHeader('Cache-Control', 'private, no-cache');
        if (matchesEtag(req.headers['if-none-match'], tag)) {
          if (closed) res.setHeader('Connection', 'close');
          res.writeHead(304);
          res.end();
          return;
        }
      }
      let body = raw;
      if (raw.length >= 1024 && status !== 204 && status !== 304) {
        const ae = String(req.headers['accept-encoding'] || '');
        if (/\bbr\b/i.test(ae)) {
          body = await brotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } });
          res.setHeader('Content-Encoding', 'br');
        } else if (/\bgzip\b/i.test(ae)) {
          body = await gzip(raw, { level: 6 });
          res.setHeader('Content-Encoding', 'gzip');
        }
      }
      if (res.writableEnded || res.destroyed) return;
      if (closed) res.setHeader('Connection', 'close');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Length', body.length);
      res.writeHead(status);
      res.end(body);
    };
    const send = (data, status = 200, opts = {}) => sendBytes(Buffer.from(JSON.stringify(data)), 'application/json', status, opts);
    try {
      const origin = req.headers.origin;
      if (origin) {
        // In development, phones on the same Wi-Fi can open the web app by the laptop's LAN address.
        const lan = !production && /^http:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(origin);
        if (!origins.includes(origin) && !lan) fail(403, 'This web origin is not allowed.');
        res.setHeader('Access-Control-Allow-Origin', origin);
        appendVary(res, 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-None-Match');
        res.setHeader('Access-Control-Expose-Headers', 'ETag');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Max-Age', '86400');
      }
      if (req.method === 'OPTIONS') { if (closed) res.setHeader('Connection', 'close'); res.writeHead(204); res.end(); return; }
      let url;
      try { url = new URL(req.url, 'http://api.local'); } catch { fail(400, 'Invalid request URL.'); }
      const path = url.pathname.replace(/\/$/, '');
      const method = req.method;
      let peer = req.socket.remoteAddress || 'unknown';
      const proxies = trustedProxies();
      // '*' is for platforms (Render, Railway, Fly) where every request arrives through the platform's own proxy.
      if (proxies.includes('*') || proxies.includes(peer)) {
        const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').at(-1)?.trim();
        if (forwarded && isIP(forwarded)) peer = forwarded;
      }
      rate(`requests:${peer}`, production ? 1200 : 10000, 60000);
      const guess = method === 'GET' && path.match(/^\/guess\/([a-zA-Z0-9-]{1,64})$/);
      if (guess) {
        res.writeHead(302, { Location: `${webApp}/guess/${guess[1]}`, 'Cache-Control': 'no-store' });
        res.end(); return;
      }
      const join = method === 'GET' && path.match(/^\/join\/([a-z0-9_]{3,24})$/i);
      const shared = method === 'GET' && path.match(/^\/p\/([a-zA-Z0-9-]{1,64})$/);
      if (join || shared) {
        // Public HTML: covers come from HTTPS catalog hosts; nothing else loads.
        const html = join ? await beta.landing(join[1].toLowerCase()) : await beta.postLanding(shared[1]);
        await sendBytes(Buffer.from(html), 'text/html; charset=utf-8', 200, { cache: 'public, max-age=300', extraHeaders: { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src https:; frame-ancestors 'none'" } });
        return;
      }
      if (method === 'GET' && Object.hasOwn(pages, path)) {
        await sendBytes(Buffer.from(pages[path]), 'text/html; charset=utf-8', 200, { cache: 'public, max-age=3600', extraHeaders: { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } });
        return;
      }
      if (path === '/api/health') { await db.get('SELECT 1'); return send({ ok: true, database: db.mode }); }
      if (path === '/api/config') return send({ spotify: spotify.configured, spotifyCatalog: spotify.catalog, catalog: catalog.kinds, passwordRecovery: !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM), emailOtp: emailOtp.configured(), signupVerification: emailOtp.configured(), push: push.configured() }, 200, { cache: 'public, max-age=300', etag: true });
      if (path === '/api/spotify/callback' && method === 'GET') {
        const returnUrl = await spotify.callback(url.searchParams);
        res.writeHead(302, { Location: returnUrl }); res.end(); return;
      }
      const user = await userFor(req);
      await beta.seen(user);
      const maxBytes = bodyLimit(method, path, user);
      const body = maxBytes ? await readBody(req, maxBytes) : {};
      const challenge = path.match(/^\/api\/challenges\/([a-zA-Z0-9-]{1,64})$/);
      if (challenge && ['GET', 'POST', 'DELETE'].includes(method)) {
        rate('challenge:' + (user?.id || peer), method === 'GET' ? 120 : 30, 60000);
        return send(await board({ db, getPost, id: challenge[1], user, method, body }));
      }
      if (path === '/api/today' && method === 'GET') return send(await today(db, user));
      if (path === '/api/drops' && ['GET', 'POST'].includes(method)) {
        requireUser(user); rate('drops:' + user.id, 40, 60000);
        const country = url.searchParams.get('country') || 'US';
        return send(await drops({ db, user, taste, validateItem, country: /^[A-Z]{2}$/.test(country) ? country : 'US', body: method === 'POST' ? body : null }));
      }
      if (path.startsWith('/api/pulse/')) {
        const data = await pulse({ path, method, user, body, url });
        return send(data, 200, path === '/api/pulse/news' && method === 'GET' ? { cache: 'public, max-age=300', etag: true } : {});
      }
      if (path === '/api/trivia' && (method === 'GET' || method === 'POST')) {
        rate('trivia:' + (user?.id || peer), 60, 60000);
        return send(await trivia(db, user, method === 'POST' ? body : undefined));
      }
      if (path === '/api/me/review' && method === 'PATCH') {
        requireUser(user);
        rate('review-edit:' + user.id, 60, 60000);
        const updated = await db.run("UPDATE posts SET subtitle=?, updated_at=? WHERE id=? AND user_id=? AND kind='review'",
          text(body.review, 'Review', 0, 10000), now(), text(body.postId, 'Review ID', 1, 64), user.id);
        if (!updated.rowsAffected) fail(404, 'Review not found.');
        return send({ ok: true });
      }
      if (path === '/api/me/pin' && method === 'PUT') {
        requireUser(user);
        if (body.postId === null) await db.run('DELETE FROM profile_pins WHERE user_id=?', user.id);
        else {
          const id = text(body.postId, 'Review', 1, 64);
          const saved = await db.run(`INSERT INTO profile_pins(user_id, post_id)
            SELECT user_id, id FROM posts WHERE id=? AND user_id=? AND kind='review' AND visibility='public'
            ON CONFLICT(user_id) DO UPDATE SET post_id=excluded.post_id`, id, user.id);
          if (!saved.rowsAffected) fail(400, 'Pick one of your public reviews.');
        }
        return send({ ok: true });
      }
      if (path === '/api/duel' && method === 'GET') return send(await duel(db, user));
      if (path === '/api/duel' && method === 'POST') {
        requireUser(user);
        rate(`duel:${user.id}`, 30, 60000);
        return send(await duel(db, user, body));
      }
      if (path === '/api/catalog/playlist-link' && method === 'POST') { requireUser(user); rate(`playlist-link:${user.id}`, 20, 60000); const imported = await playlistLink(body.url, fetcher, spotify); return send({ ...imported, items: imported.items.flatMap((item) => { try { return [validateItem(item)]; } catch { return []; } }) }); }
      if (await expansion({ path, method, body, user, url, send, rate, req, res, peer })) return;
      if (await community({ path, method, body, user, url, send, rate })) return;
      if (await beta.routes({ path, method, body, user, url, send, rate, peer })) return;
      if (path.startsWith('/api/admin/')) {
        limited(`admin-fail:${peer}`, 20);
        const expected = process.env.ADMIN_TOKEN;
        const supplied = req.headers.authorization?.replace(/^Bearer /, '') || '';
        if (!expected || expected.length < 32 || !equalText(digest(supplied), digest(expected))) {
          hit(`admin-fail:${peer}`, 900000);
          fail(403, 'Administrative access denied.');
        }
        if (await beta.admin({ path, method, send })) return;
        if (path === '/api/admin/message-reports' && method === 'GET') return send({ reports: await db.all('SELECT r.*,m.text,m.conversation_id,u.handle AS reporter FROM message_reports r JOIN messages m ON m.id=r.message_id JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.created_at LIMIT 200') });
        const messageReport = path.match(/^\/api\/admin\/message-reports\/([a-zA-Z0-9-]+)$/);
        if (messageReport && method === 'PATCH') {
          const row = await db.get('SELECT message_id FROM message_reports WHERE id=?', messageReport[1]);
          if (!row) fail(404, 'Report unavailable.');
          await db.batch([...(body.removeMessage === true ? [{ sql: "UPDATE messages SET deleted=1,text='',item=NULL,post_id=NULL WHERE id=?", args: [row.message_id] }] : []), { sql: 'UPDATE message_reports SET resolved=1 WHERE id=?', args: [messageReport[1]] }]);
          return send({ ok: true });
        }
        if (path === '/api/admin/reports' && method === 'GET') return send({ reports: await db.all('SELECT r.*, p.title, u.handle AS reporter FROM reports r JOIN posts p ON p.id=r.post_id JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.created_at LIMIT 200') });
        const report = path.match(/^\/api\/admin\/reports\/([a-zA-Z0-9-]+)$/);
        if (report && method === 'PATCH') {
          const row = await db.get('SELECT * FROM reports WHERE id=?', report[1]);
          if (!row) fail(404, 'Report not found.');
          if (body.removePost === true) await db.run('DELETE FROM posts WHERE id=?', row.post_id);
          else await db.run('UPDATE reports SET resolved=1 WHERE id=?', row.id);
          return send({ ok: true });
        }
        if (path === '/api/admin/comment-reports' && method === 'GET') return send({ reports: await db.all('SELECT r.id, r.reason, r.created_at, c.id AS comment_id, c.text, c.post_id, a.handle AS author, u.handle AS reporter FROM comment_reports r JOIN comments c ON c.id=r.comment_id JOIN users a ON a.id=c.user_id JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.created_at LIMIT 200') });
        const commentReport = path.match(/^\/api\/admin\/comment-reports\/([a-zA-Z0-9-]+)$/);
        if (commentReport && method === 'PATCH') {
          const row = await db.get('SELECT * FROM comment_reports WHERE id=?', commentReport[1]);
          if (!row) fail(404, 'Report not found.');
          // Removing the comment also removes its reports.
          if (body.removeComment === true) await db.run('DELETE FROM comments WHERE id=?', row.comment_id);
          else await db.run('UPDATE comment_reports SET resolved=1 WHERE id=?', row.id);
          return send({ ok: true });
        }
        if (path === '/api/admin/user-reports' && method === 'GET') return send({ reports: await db.all('SELECT r.id, r.reason, r.created_at, t.handle AS target, t.name AS target_name, t.suspended, u.handle AS reporter FROM user_reports r JOIN users t ON t.id=r.target_id JOIN users u ON u.id=r.user_id WHERE r.resolved=0 ORDER BY r.created_at LIMIT 200') });
        const userReport = path.match(/^\/api\/admin\/user-reports\/([a-zA-Z0-9-]+)$/);
        if (userReport && method === 'PATCH') {
          const row = await db.get('SELECT * FROM user_reports WHERE id=?', userReport[1]);
          if (!row) fail(404, 'Report not found.');
          await db.batch([
            ...(body.suspend === true ? [{ sql: 'UPDATE users SET suspended=1 WHERE id=?', args: [row.target_id] }, { sql: 'DELETE FROM sessions WHERE user_id=?', args: [row.target_id] }] : []),
            { sql: 'UPDATE user_reports SET resolved=1 WHERE id=?', args: [row.id] },
          ]);
          return send({ ok: true });
        }
        const suspendRoute = path.match(/^\/api\/admin\/users\/([a-z0-9_]{3,24})$/);
        if (suspendRoute && method === 'PATCH') {
          if (typeof body.suspended !== 'boolean') fail(400, 'Send suspended: true or false.');
          const target = await db.get('SELECT id FROM users WHERE handle=?', suspendRoute[1]);
          if (!target) fail(404, 'No account has that username.');
          // Suspending signs the person out everywhere; their push registrations go with their sessions.
          await db.batch([
            { sql: 'UPDATE users SET suspended=? WHERE id=?', args: [body.suspended ? 1 : 0, target.id] },
            ...(body.suspended ? [{ sql: 'DELETE FROM sessions WHERE user_id=?', args: [target.id] }] : []),
          ]);
          return send({ ok: true, suspended: body.suspended });
        }
        fail(404, 'Administrative endpoint not found.');
      }
      if (path === '/api/auth/register' && method === 'POST') {
        // Signups have their own bucket, so failed sign-ins on a shared network can't block new accounts.
        rate(`signup:${peer}`, 30, 900000);
        const email = text(body.email, 'Email', 3, 254).toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
        const handle = text(body.handle, 'Username', 3, 24).toLowerCase().replace(/^@/, '');
        if (!/^[a-z0-9_]{3,24}$/.test(handle)) fail(400, 'Use 3–24 letters, numbers, or underscores for your username.');
        if (reservedHandle(handle)) fail(400, 'That username is reserved. Choose a different one.');
        const name = displayName(body.name);
        const rawPassword = password(body.password);
        const id = randomUUID();
        if (await db.get('SELECT 1 FROM users WHERE email=? OR handle=?', email, handle)) fail(409, 'That email or username is already registered.');
        let verified = 0;
        if (emailOtp.configured()) { const proof = await emailOtp.verify(body.challenge, body.code, 'signup'); if (proof.email !== email) fail(400, 'Request a code for this email address.'); verified = 1; }
        const encoded = await hashPassword(rawPassword);
        try { await db.run('INSERT INTO users (id,email,handle,name,password,created_at,email_verified) VALUES (?,?,?,?,?,?,?)', id, email, handle, name, encoded, now(), verified); }
        catch (error) { if (/UNIQUE|unique/i.test(error.message)) fail(409, 'That email or username is already registered.'); throw error; }
        await beta.joined(id, body.invite);
        return send(await session(await db.get('SELECT * FROM users WHERE id=?', id)), 201);
      }
      if (path === '/api/auth/login' && method === 'POST') {
        // Only failures count. The per-account limit stops guessing one password from many addresses;
        // it applies whether or not the email is registered, so it reveals nothing about accounts.
        const email = text(body.email, 'Email', 3, 254).toLowerCase();
        limited(`login-fail:${peer}`, 30);
        limited(`login-fail:${email}`, 8, 'Too many incorrect passwords for this email. Try again in 15 minutes.');
        const candidate = await db.get('SELECT * FROM users WHERE email=?', email);
        const input = typeof body.password === 'string' && body.password.length <= 128 ? body.password : '';
        const dummy = '00000000000000000000000000000000:' + '00'.repeat(64);
        if (!await verifyPassword(input, candidate?.password || dummy) || !candidate) {
          hit(`login-fail:${peer}`, 900000); hit(`login-fail:${email}`, 900000);
          fail(401, 'Email or password is incorrect.');
        }
        rates.delete(`login-fail:${email}`);
        return send(await session(candidate));
      }
      if (path === '/api/auth/otp/request' && method === 'POST') {
        rate(`otp-request:${peer}`, 10, 900000);
        return send(await emailOtp.request(body.email));
      }
      if (path === '/api/auth/otp/verify' && method === 'POST') {
        rate(`otp-verify:${peer}`, 50, 900000);
        return send(await session(await emailOtp.verify(body.challenge, body.code)));
      }
      if (path === '/api/auth/forgot' && method === 'POST') {
        rate(`reset:${peer}`, 5, 900000);
        if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) fail(503, 'Password recovery email is not configured. Contact the app owner.');
        const candidate = await db.get('SELECT * FROM users WHERE email=?', text(body.email, 'Email', 3, 254).toLowerCase());
        if (candidate) {
          const token = randomToken();
          await db.run('INSERT INTO password_resets VALUES (?,?,?)', digest(token), candidate.id, Date.now() + 1800000);
          const response = await fetcher('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: process.env.EMAIL_FROM, to: candidate.email, subject: 'Reset your Riffs password', text: `Reset your password within 30 minutes: ${webApp}/reset-password?token=${token}` }), signal: AbortSignal.timeout(15000) });
          if (!response.ok) { await db.run('DELETE FROM password_resets WHERE token_hash=?', digest(token)); console.error('Password recovery delivery failed', requestId); }
        }
        return send({ ok: true, message: 'If this email is registered, a recovery link will arrive shortly.' });
      }
      if (path === '/api/auth/reset' && method === 'POST') {
        rate(`reset:${peer}`, 10, 900000);
        const token = text(body.token, 'Recovery code', 43, 43);
        const row = await db.get('SELECT * FROM password_resets WHERE token_hash=? AND expires_at>?', digest(token), Date.now());
        if (!row) fail(400, 'This recovery link expired or was already used.');
        const encoded = await hashPassword(password(body.password));
        // Password update and token/session revocation are one atomic batch.
        const results = await db.batch([
          { sql: 'UPDATE users SET password=? WHERE id=? AND EXISTS(SELECT 1 FROM password_resets WHERE token_hash=? AND expires_at>?)', args: [encoded, row.user_id, digest(token), Date.now()] },
          { sql: 'DELETE FROM password_resets WHERE user_id=?', args: [row.user_id] },
          { sql: 'DELETE FROM sessions WHERE user_id=?', args: [row.user_id] },
        ]);
        if (!results[0].rowsAffected) fail(400, 'This recovery link was already used.');
        return send({ ok: true });
      }
      if (path === '/api/auth/logout' && method === 'POST') { if (user) await db.run('DELETE FROM sessions WHERE token_hash=?', digest(req.headers.authorization.slice(7))); return send({ ok: true }); }
      if (path === '/api/me' && method === 'GET') {
        requireUser(user);
        const [counts, userHighlights, spotifyRow] = await Promise.all([
          db.get('SELECT (SELECT COUNT(*) FROM follows WHERE followed_id=?) AS followers, (SELECT COUNT(*) FROM follows WHERE follower_id=?) AS following', user.id, user.id),
          highlights(db, user.id),
          db.get('SELECT user_id FROM spotify WHERE user_id=?', user.id),
        ]);
        return send({ user: profile({ ...user, ...counts, ...userHighlights }), spotifyConnected: !!spotifyRow }, 200, { etag: true });
      }
      if (path === '/api/me/ratings' && method === 'GET') {
        requireUser(user);
        const ratings = await db.all('SELECT r.*, p.subtitle, p.visibility FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? ORDER BY r.category, r.tier DESC, r.position', user.id);
        return send({ ratings: ratings.map(ratingJSON) }, 200, { etag: true });
      }
      if (path === '/api/me' && method === 'PATCH') {
        requireUser(user);
        const status = body.status === undefined ? user.status || '' : text(body.status || '', 'Status', 0, 60);
        const avatar = body.avatar === undefined ? user.avatar || '' : avatarData(body.avatar);
        await db.run('UPDATE users SET name=?, bio=?, status=?, avatar=? WHERE id=?', body.name === user.name ? user.name : displayName(body.name), text(body.bio || '', 'Bio', 0, 160), status, avatar, user.id);
        const [updated, counts, userHighlights] = await Promise.all([
          db.get('SELECT * FROM users WHERE id=?', user.id),
          db.get('SELECT (SELECT COUNT(*) FROM follows WHERE followed_id=?) AS followers, (SELECT COUNT(*) FROM follows WHERE follower_id=?) AS following', user.id, user.id),
          highlights(db, user.id),
        ]);
        return send({ user: profile({ ...updated, ...counts, ...userHighlights }) });
      }
      if (path === '/api/me/password' && method === 'PUT') {
        requireUser(user); rate(`password:${user.id}`, 5, 900000);
        if (!await verifyPassword(text(body.currentPassword, 'Current password', 1, 128), user.password)) fail(401, 'Current password is incorrect.');
        await db.batch([{ sql: 'UPDATE users SET password=? WHERE id=?', args: [await hashPassword(password(body.password)), user.id] }, { sql: 'DELETE FROM sessions WHERE user_id=? AND token_hash<>?', args: [user.id, digest(req.headers.authorization.slice(7))] }]);
        return send({ ok: true });
      }
      if (path === '/api/me' && method === 'DELETE') {
        requireUser(user); rate(`password:${user.id}`, 5, 900000);
        if (!await verifyPassword(text(body.password, 'Password', 1, 128), user.password)) fail(401, 'Password is incorrect.');
        await db.run('DELETE FROM users WHERE id=?', user.id); return send({ ok: true });
      }
      const matchRoute = path.match(/^\/api\/people\/([a-z0-9_]{3,24})\/match$/);
      if (matchRoute && method === 'GET') {
        requireUser(user);
        const target = await findVisibleUser(matchRoute[1], user.id);
        if (!target || target.id === user.id) fail(404, 'Profile unavailable.');
        const [mine, theirs] = await Promise.all([
          db.all('SELECT item_id, score, item FROM ratings WHERE user_id=?', user.id),
          db.all(`SELECT r.item_id, r.score, r.item FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? AND ${visibleSQL}`, target.id, ...viewerArgs(user.id)),
        ]);
        return send(tasteMatch(mine, theirs));
      }
      if (path === '/api/twins' && method === 'GET') {
        requireUser(user); rate(`twins:${user.id}`, 30, 60000);
        const mine = await db.all('SELECT item_id, score, item FROM ratings WHERE user_id=?', user.id);
        if (mine.length < 3) return send({ twins: [], needed: 3 - mine.length });
        const overlapRows = await db.all(`SELECT DISTINCT r2.user_id AS id FROM ratings r1 JOIN ratings r2 ON r2.item_id=r1.item_id AND r2.user_id<>r1.user_id
          JOIN users u ON u.id=r2.user_id WHERE r1.user_id=? AND u.suspended=0
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id)) LIMIT 100`, user.id, user.id, user.id);
        const candidateIdSet = new Set(overlapRows.map((r) => r.id));
        if (candidateIdSet.size < 100) {
          const extra = await db.all(`SELECT DISTINCT r.user_id AS id FROM ratings r JOIN users u ON u.id=r.user_id
            WHERE r.user_id<>? AND u.suspended=0 AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id))
            ORDER BY r.updated_at DESC LIMIT ?`, user.id, user.id, user.id, 100 - candidateIdSet.size);
          for (const r of extra) candidateIdSet.add(r.id);
        }
        const candidateIds = [...candidateIdSet];
        if (!candidateIds.length) return send({ twins: [], needed: 0 });
        const idsJson = JSON.stringify(candidateIds);
        const [candidateUsers, rows] = await Promise.all([
          db.all(`SELECT ${PUBLIC_USER} FROM users WHERE id IN (SELECT value FROM json_each(?))`, idsJson),
          db.all(`SELECT r.user_id, r.item_id, r.score, r.item FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id IN (SELECT value FROM json_each(?)) AND ${visibleSQL} LIMIT 20000`, idsJson, ...viewerArgs(user.id)),
        ]);
        const candidates = candidateUsers.map(profile);
        const byUser = new Map();
        for (const r of rows) { let list = byUser.get(r.user_id); if (!list) { list = []; byUser.set(r.user_id, list); } list.push(r); }
        const parsedMine = mine.map((r) => ({ item_id: r.item_id, score: r.score, item: typeof r.item === 'string' ? JSON.parse(r.item) : r.item }));
        const twins = candidates.map((person) => ({ person, match: tasteMatch(parsedMine, byUser.get(person.id) || []) }))
          .filter((t) => t.match.percent !== null).sort((x, y) => y.match.percent - x.match.percent).slice(0, 20)
          .map(({ person, match }) => ({ user: person, percent: match.percent, sharedArtists: match.sharedArtists.slice(0, 3) }));
        return send({ twins, needed: 0 });
      }
      const personRoute = path.match(/^\/api\/people\/([a-z0-9_]{3,24})$/);
      if (personRoute && method === 'GET') {
        const p = await findVisibleUser(personRoute[1], user?.id, { counts: true });
        if (!p) fail(404, 'Profile unavailable.');
        const [posts, ratings, userHighlights] = await Promise.all([
          db.all(`SELECT p.*, u.handle, u.name, u.avatar FROM posts p JOIN users u ON u.id=p.user_id WHERE p.user_id=? AND ${visibleSQL} ORDER BY p.created_at DESC LIMIT 200`, p.id, ...viewerArgs(user?.id)),
          db.all(`SELECT r.*, p.subtitle, p.visibility FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? AND ${visibleSQL} ORDER BY r.category, r.tier DESC, r.position LIMIT 1000`, p.id, ...viewerArgs(user?.id)),
          highlights(db, p.id),
        ]);
        return send({ user: profile({ ...p, ...userHighlights }), posts: await postsJSON(posts, user?.id), ratings: ratings.map(ratingJSON) }, 200, { etag: true });
      }
      if (path === '/api/sync' && method === 'GET') {
        const id = user?.id || '';
        const [posts, users, following, blocks, savedItems, savedPosts, ratings] = await Promise.all([
          db.all(`SELECT p.*, u.handle, u.name, u.avatar FROM posts p JOIN users u ON u.id=p.user_id WHERE ${visibleSQL} ORDER BY p.created_at DESC LIMIT 200`, ...viewerArgs(id)),
          people(id),
          id ? db.all('SELECT u.handle FROM follows f JOIN users u ON u.id=f.followed_id WHERE f.follower_id=?', id) : [],
          id ? db.all('SELECT u.id, u.handle, u.name, u.bio FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.user_id=?', id) : [],
          id ? db.all('SELECT item FROM saved_items WHERE user_id=? ORDER BY created_at DESC LIMIT 300', id) : [],
          id ? db.all(`SELECT p.id FROM saved_posts s JOIN posts p ON p.id=s.post_id WHERE s.user_id=? AND ${visibleSQL} ORDER BY s.created_at DESC LIMIT 200`, id, ...viewerArgs(id)) : [],
          id ? db.all('SELECT r.*, p.subtitle, p.visibility FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? ORDER BY r.category, r.tier DESC, r.position', id) : [],
        ]);
        return send({ posts: await postsJSON(posts, id), following: following.map((u) => `@${u.handle}`), people: users, blocks: blocks.map(profile), ratings: ratings.map(ratingJSON), savedItems: savedItems.map((row) => JSON.parse(row.item)), savedPostIds: savedPosts.map((row) => row.id) }, 200, { etag: true });
      }
      const followRoute = path.match(/^\/api\/people\/([a-z0-9_]{3,24})\/follow$/);
      if (followRoute && ['PUT', 'DELETE'].includes(method)) {
        requireUser(user);
        const target = await findVisibleUser(followRoute[1], user.id);
        if (!target || target.id === user.id) fail(400, 'Cannot follow this profile.');
        if (method === 'PUT') { const r = await db.run('INSERT OR IGNORE INTO follows VALUES (?,?)', user.id, target.id); if (r.rowsAffected) await notify(target.id, user.id, 'follow'); }
        else await db.run('DELETE FROM follows WHERE follower_id=? AND followed_id=?', user.id, target.id);
        taste.invalidate(user.id);
        return send({ ok: true });
      }
      const blockRoute = path.match(/^\/api\/people\/([a-z0-9_]{3,24})\/block$/);
      if (blockRoute && ['PUT', 'DELETE'].includes(method)) {
        requireUser(user);
        const target = await db.get('SELECT id FROM users WHERE handle=?', blockRoute[1]);
        if (!target || target.id === user.id) fail(400, 'Cannot block this profile.');
        if (method === 'PUT') await db.batch([
          { sql: 'INSERT OR IGNORE INTO blocks VALUES (?,?)', args: [user.id, target.id] },
          { sql: 'DELETE FROM follows WHERE (follower_id=? AND followed_id=?) OR (follower_id=? AND followed_id=?)', args: [user.id, target.id, target.id, user.id] },
        ]);
        else await db.run('DELETE FROM blocks WHERE user_id=? AND blocked_id=?', user.id, target.id);
        taste.invalidate(user.id);
        taste.invalidate(target.id);
        return send({ ok: true });
      }
      const postRoute = path.match(/^\/api\/posts(?:\/([a-zA-Z0-9-]+))?$/);
      if (postRoute) {
        const id = postRoute[1];
        if (method === 'GET' && id) return send({ post: await postJSON(await getPost(id, user?.id), user?.id) });
        if (method === 'POST' && !id || method === 'PUT' && id) {
          requireUser(user); rate(`publish:${user.id}`, 60, 60000);
          const p = validatePost(body);
          if (id) {
            const existing = await getPost(id, user.id);
            if (existing.user_id !== user.id) fail(403, 'Only the author can edit this post.');
            if (JSON.parse(existing.meta || '{}').clubId) fail(400, 'The club’s weekly album stays fixed. Choose another album next week.');
            if (existing.kind === 'review') fail(400, 'Edit a review by rating the item again.');
            if (p.kind !== existing.kind) fail(400, 'The post type cannot be changed.');
            const sameOptions = JSON.stringify(p.items.map((i) => i.id)) === JSON.stringify(JSON.parse(existing.items).map((i) => i.id));
            if (p.kind === 'take' && !sameOptions && await db.get('SELECT 1 AS voted FROM poll_votes WHERE post_id=? LIMIT 1', id)) fail(400, 'A poll’s options can’t change after people vote.');
            if (p.kind === 'pod') {
              // Keep contributors' credit when the owner edits; the owner's own additions stay unattributed.
              const credit = new Map(JSON.parse(existing.items).filter((i) => i.addedBy).map((i) => [i.id, i.addedBy]));
              p.items = p.items.map(({ addedBy: _ignored, ...i }) => credit.has(i.id) ? { ...i, addedBy: credit.get(i.id) } : i);
            }
          }
          if (!id && p.kind === 'pod') p.items = p.items.map(({ addedBy: _ignored, ...i }) => i);
          const postId = id || randomUUID(), date = now();
          if (id) await db.run('UPDATE posts SET title=?,subtitle=?,items=?,tiles=?,theme=?,visibility=?,meta=?,updated_at=? WHERE id=? AND user_id=?', p.title, p.subtitle, JSON.stringify(p.items), JSON.stringify(p.tiles), p.theme, p.visibility, JSON.stringify(p.meta), date, id, user.id);
          else await db.run(INSERT_POST, postId, user.id, p.kind, p.title, p.subtitle, JSON.stringify(p.items), JSON.stringify(p.tiles), p.theme, p.visibility, p.originId, date, date, JSON.stringify(p.meta));
          if (id && p.kind === 'ranking') {
            const edition = JSON.stringify(p.items.slice(0,5).map(i => i.id));
            await db.run("DELETE FROM challenge_scores WHERE post_id=? AND (edition<>? OR ?<>'public')",postId,edition,p.visibility);
          }
          return send({ post: await postJSON(await getPost(postId, user.id), user.id) }, id ? 200 : 201);
        }
        if (method === 'DELETE' && id) {
          requireUser(user); if ((await getPost(id, user.id)).user_id !== user.id) fail(403, 'Only the author can delete this post.');
          await withUserLock(user.id, async () => {
            const rating = await db.get('SELECT item_id, category FROM ratings WHERE post_id=?', id);
            // Deleting a review removes its rating (cascade); close the gap so the remaining scores stay continuous.
            const tiers = rating ? await tiersFor(user.id, rating.category, rating.item_id) : null;
            await db.batch([{ sql: 'DELETE FROM posts WHERE id=?', args: [id] }, ...(tiers ? reorder(user.id, tiers) : [])]);
            if (rating) taste.invalidate(user.id);
          });
          return send({ ok: true });
        }
      }
      const voteRoute = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/vote$/);
      if (voteRoute && ['PUT', 'DELETE'].includes(method)) {
        requireUser(user); rate(`votes:${user.id}`, 120, 60000);
        const p = await getPost(voteRoute[1], user.id);
        if (p.kind !== 'take' || !JSON.parse(p.meta || '{}').poll) fail(400, 'This post is not a poll.');
        if (method === 'DELETE') await db.run('DELETE FROM poll_votes WHERE user_id=? AND post_id=?', user.id, p.id);
        else {
          if (![0, 1].includes(body.choice)) fail(400, 'Pick one of the two options.');
          await db.run('INSERT INTO poll_votes VALUES (?, ?, ?, ?) ON CONFLICT(user_id, post_id) DO UPDATE SET choice=excluded.choice', user.id, p.id, body.choice, now());
        }
        return send({ post: await postJSON(p, user.id) });
      }
      const reactionRoute = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/reaction$/);
      if (reactionRoute && ['PUT', 'DELETE'].includes(method)) {
        requireUser(user); const p = await getPost(reactionRoute[1], user.id);
        if (method === 'PUT') {
          const r = await db.run('INSERT OR IGNORE INTO reactions VALUES (?,?)', user.id, p.id);
          if (r.rowsAffected) { await db.run("INSERT OR REPLACE INTO post_engagements VALUES (?,?,'like',?)", user.id, p.id, now()); await notify(p.user_id, user.id, 'reaction', p.id); }
        } else await db.batch([{ sql: 'DELETE FROM reactions WHERE user_id=? AND post_id=?', args: [user.id, p.id] }, { sql: "DELETE FROM post_engagements WHERE user_id=? AND post_id=? AND kind='like'", args: [user.id, p.id] }]);
        taste.invalidate(user.id);
        return send({ post: await postJSON(p, user.id) });
      }
      const commentsRoute = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/comments$/);
      if (commentsRoute && method === 'POST') {
        requireUser(user); rate(`comments:${user.id}`, 30, 60000);
        const p = await getPost(commentsRoute[1], user.id);
        const commentText = text(body.text, 'Comment', 1, 1000);
        if (body.itemId && !JSON.parse(p.items).some((i) => i.id === body.itemId)) fail(400, 'This pick does not belong to the post.');
        let parent;
        if (body.parentId) {
          parent = await db.get(`SELECT c.* FROM comments c WHERE c.id=? AND c.post_id=? AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=c.user_id) OR (b.blocked_id=? AND b.user_id=c.user_id))`, text(body.parentId, 'Reply', 1, 100), p.id, user.id, user.id);
          if (!parent) fail(400, 'That comment is unavailable. Choose another reply.');
        }
        await db.run('INSERT INTO comments (id,user_id,post_id,text,item_id,created_at,parent_id) VALUES (?,?,?,?,?,?,?)', randomUUID(), user.id, p.id, commentText, body.itemId || parent?.item_id || null, now(), parent?.id || null);
        const targets = new Map([[p.user_id, 'comment']]);
        if (parent) targets.set(parent.user_id, 'reply');
        const handles = [...new Set([...commentText.matchAll(/(?:^|[^a-zA-Z0-9_])@([a-z0-9_]{3,24})(?![a-z0-9_])/gi)].map((m) => m[1].toLowerCase()))].slice(0, 5);
        if (handles.length) {
          const mentionedRows = await db.all('SELECT id FROM users WHERE handle IN (SELECT value FROM json_each(?)) AND suspended=0', JSON.stringify(handles));
          for (const mentioned of mentionedRows) if (!targets.has(mentioned.id)) targets.set(mentioned.id, 'mention');
        }
        await Promise.all([...targets].map(async ([target, kind]) => {
          try { await getPost(p.id, target); await notify(target, user.id, kind, p.id); }
          catch (error) { if (error.status !== 404) throw error; }
        }));
        return send({ post: await postJSON(p, user.id) }, 201);
      }
      const commentRoute = path.match(/^\/api\/comments\/([a-zA-Z0-9-]+)$/);
      if (commentRoute && method === 'DELETE') {
        requireUser(user);
        const c = await db.get('SELECT c.*, p.user_id AS owner FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.id=?', commentRoute[1]);
        if (!c || (c.user_id !== user.id && c.owner !== user.id)) fail(403, 'Only the comment or post author can remove this comment.');
        await db.run('DELETE FROM comments WHERE id=?', c.id); return send({ ok: true });
      }
      const reportRoute = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/report$/);
      if (reportRoute && method === 'POST') {
        requireUser(user); rate(`reports:${user.id}`, 10, 3600000); const p = await getPost(reportRoute[1], user.id);
        await db.run('INSERT INTO reports VALUES (?,?,?,?,?,0)', randomUUID(), user.id, p.id, text(body.reason, 'Reason', 3, 500), now());
        return send({ ok: true }, 201);
      }
      const commentReportRoute = path.match(/^\/api\/comments\/([a-zA-Z0-9-]+)\/report$/);
      if (commentReportRoute && method === 'POST') {
        requireUser(user); rate(`reports:${user.id}`, 10, 3600000);
        const c = await db.get('SELECT * FROM comments WHERE id=?', commentReportRoute[1]);
        if (!c) fail(404, 'This comment is unavailable.');
        await getPost(c.post_id, user.id);
        if (c.user_id === user.id) fail(400, 'You can remove your own comment instead.');
        await db.run('INSERT INTO comment_reports VALUES (?,?,?,?,?,0)', randomUUID(), user.id, c.id, text(body.reason, 'Reason', 3, 500), now());
        return send({ ok: true }, 201);
      }
      const personReportRoute = path.match(/^\/api\/people\/([a-z0-9_]{3,24})\/report$/);
      if (personReportRoute && method === 'POST') {
        requireUser(user); rate(`reports:${user.id}`, 10, 3600000);
        const target = await findVisibleUser(personReportRoute[1], user.id);
        if (!target) fail(404, 'Profile unavailable.');
        if (target.id === user.id) fail(400, 'You can’t report your own profile.');
        await db.run('INSERT INTO user_reports VALUES (?,?,?,?,?,0)', randomUUID(), user.id, target.id, text(body.reason, 'Reason', 3, 500), now());
        return send({ ok: true }, 201);
      }
      if (path === '/api/catalog' && method === 'GET') {
        rate(`catalog:${peer}`, 90, 60000);
        const kind = url.searchParams.get('kind') || '', q = text(url.searchParams.get('q'), 'Search', 2, 100);
        if (['song', 'album', 'artist'].includes(kind) && spotify.catalog) return send({ items: await spotify.search(null, q, kind), source: 'spotify' }, 200, { cache: 'public, max-age=600' });
        return send({ items: await catalog.search(kind, q, (url.searchParams.get('country') || 'US').toUpperCase()) }, 200, { cache: 'public, max-age=600' });
      }
      if (path === '/api/catalog/album-tracks' && method === 'GET') {
        rate(`catalog:${peer}`, 90, 60000);
        const id = text(url.searchParams.get('id'), 'Album', 3, 150);
        const spotifyAlbum = id.match(/^spotify-album-([A-Za-z0-9]{22})$/)?.[1];
        return send(spotifyAlbum ? await spotify.albumTracks(spotifyAlbum, ALBUM_LIMIT) : await catalog.albumTracks(id), 200, { cache: 'public, max-age=600' });
      }
      if (path === '/api/catalog/spotify-link' && method === 'GET') {
        rate(`catalog:${peer}`, 90, 60000);
        return send(await spotify.fromLink(text(url.searchParams.get('url'), 'Link', 10, 300)));
      }
      if (path === '/api/ratings/import' && method === 'POST') {
        requireUser(user); rate('ratings-import:' + user.id, 10, 60000);
        if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 30) fail(400, 'Import 1 to 30 ratings at a time.');
        const rows = body.rows.map(row => {
          const item = validateItem(row?.item);
          if (!Number.isFinite(row.score) || row.score < 0 || row.score > 10) fail(400, 'Ratings must be between 0 and 10.');
          return { item, score: row.score, review: text(row.review || '', 'Review', 0, 10000) };
        }).sort((a, b) => b.score - a.score);
        const category = rows[0].item.kind;
        if (rows.some(r => r.item.kind !== category)) fail(400, 'Import one category at a time.');
        const result = await withUserLock(user.id, async () => {
          const tiers = await tiersFor(user.id, category);
          const seen = new Set(Object.values(tiers).flat());
          const date = now(), writes = [];
          let imported = 0;
          for (const { item, score, review } of rows) {
            if (seen.has(item.id)) continue;
            const tier = score >= 6.8 ? 2 : score >= 3.4 ? 1 : 0;
            const postId = randomUUID();
            writes.push({ sql: INSERT_POST, args: [postId, user.id, 'review', item.title, review, JSON.stringify([item]), '[]', 'night', 'private', null, date, date, '{}'] },
              { sql: 'INSERT INTO ratings (user_id,item_id,category,item,tier,position,score,post_id,created_at,updated_at) VALUES (?,?,?,?,?,?,0,?,?,?)',
                args: [user.id, item.id, category, JSON.stringify(item), tier, tiers[tier].length, postId, date, date] });
            tiers[tier].push(item.id); seen.add(item.id); imported++;
          }
          if (imported) {
            await db.batch([...writes, ...reorder(user.id, tiers)]);
            taste.invalidate(user.id);
          }
          return { imported, skipped: rows.length - imported };
        });
        return send(result);
      }
      if (path === '/api/ratings' && method === 'POST') {
        requireUser(user); rate(`ratings:${user.id}`, 120, 60000);
        const item = validateItem(body.item);
        if (![0, 1, 2].includes(body.tier)) fail(400, 'Choose how you felt about it.');
        if (!['public', 'followers', 'private'].includes(body.visibility)) fail(400, 'Choose a valid visibility.');
        const review = text(body.review || '', 'Review', 0, 10000);
        const { saved, postId, existed } = await withUserLock(user.id, async () => {
          const existing = await db.get('SELECT post_id FROM ratings WHERE user_id=? AND item_id=?', user.id, item.id);
          const tiers = await tiersFor(user.id, item.kind, item.id);
          const position = Math.max(0, Math.min(tiers[body.tier].length, Number.isInteger(body.position) ? body.position : tiers[body.tier].length));
          tiers[body.tier].splice(position, 0, item.id);
          const postId = existing?.post_id || randomUUID(), date = now();
          await db.batch([
            existing
              ? { sql: 'UPDATE posts SET title=?, subtitle=?, items=?, visibility=?, updated_at=? WHERE id=?', args: [item.title, review, JSON.stringify([item]), body.visibility, date, postId] }
              : { sql: INSERT_POST, args: [postId, user.id, 'review', item.title, review, JSON.stringify([item]), '[]', 'night', body.visibility, null, date, date, '{}'] },
            { sql: `INSERT INTO ratings (user_id, item_id, category, item, tier, position, score, post_id, created_at, updated_at) VALUES (?,?,?,?,?,?,0,?,?,?)
              ON CONFLICT(user_id, item_id) DO UPDATE SET item=excluded.item, updated_at=excluded.updated_at`, args: [user.id, item.id, item.kind, JSON.stringify(item), body.tier, position, postId, date, date] },
            ...(body.visibility !== 'public' ? [{ sql: 'DELETE FROM profile_pins WHERE post_id=?', args: [postId] }] : []),
            ...reorder(user.id, tiers),
          ]);
          taste.invalidate(user.id);
          const saved = await db.get('SELECT r.*, p.subtitle, p.visibility FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? AND r.item_id=?', user.id, item.id);
          return { saved, postId, existed: !!existing };
        });
        return send({ rating: ratingJSON(saved), post: await postJSON(await getPost(postId, user.id), user.id) }, existed ? 200 : 201);
      }
      const itemRoute = path.match(/^\/api\/items\/([^/]{1,200})$/);
      if (itemRoute && method === 'GET') {
        let itemId;
        try { itemId = decodeURIComponent(itemRoute[1]); } catch { fail(400, 'Invalid item ID.'); }
        if (!ITEM_ID.test(itemId)) fail(400, 'Invalid item ID.');
        const [rows, pods] = await Promise.all([
          db.all(`SELECT p.*, u.handle, u.name, u.avatar, r.score FROM ratings r JOIN posts p ON p.id=r.post_id JOIN users u ON u.id=p.user_id WHERE r.item_id=? AND ${visibleSQL} ORDER BY p.updated_at DESC LIMIT 100`, itemId, ...viewerArgs(user?.id)),
          db.all(`SELECT p.*, u.handle, u.name, u.avatar FROM posts p JOIN users u ON u.id=p.user_id WHERE p.kind='pod' AND instr(p.items, ?) > 0 AND ${visibleSQL} ORDER BY p.updated_at DESC LIMIT 20`, `"id":${JSON.stringify(itemId)}`, ...viewerArgs(user?.id)),
        ]);
        const average = rows.length ? Math.round(rows.reduce((sum, r) => sum + r.score, 0) / rows.length * 10) / 10 : null;
        // How many visible ratings land on each whole point, 0 to 10, for the item page's chart.
        const distribution = Array(11).fill(0);
        for (const r of rows) distribution[Math.max(0, Math.min(10, Math.round(r.score)))]++;
        const [reviews, formattedPods] = await Promise.all([postsJSON(rows, user?.id), postsJSON(pods, user?.id)]);
        return send({ item: rows[0] ? JSON.parse(rows[0].items)[0] : null, average, count: rows.length, distribution,
          reviews, pods: formattedPods });
      }
      const contributeRoute = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/items(?:\/([^/]{1,200}))?$/);
      if (contributeRoute && ((method === 'POST' && !contributeRoute[2]) || (method === 'DELETE' && contributeRoute[2]))) {
        requireUser(user); rate(`contribute:${user.id}`, 60, 60000);
        let itemId;
        if (method === 'DELETE') {
          try { itemId = decodeURIComponent(contributeRoute[2]); } catch { fail(400, 'Invalid item ID.'); }
        }
        const incoming = method === 'POST' ? validateItem(body.item) : null;
        let updatedPost = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          const p = await getPost(contributeRoute[1], user.id);
          if (p.kind !== 'pod') fail(400, 'Only pods take contributions.');
          const meta = JSON.parse(p.meta || '{}');
          if (meta.clubId) fail(400, 'The club’s weekly album stays fixed.');
          const owner = p.user_id === user.id;
          let items = JSON.parse(p.items);
          if (method === 'POST') {
            if (!owner && !meta.open) fail(403, 'This pod is closed to contributions.');
            if (items.some((i) => i.id === incoming.id)) fail(409, 'That’s already in this pod.');
            if (items.length >= POD_LIMIT) fail(400, `This pod is full (${POD_LIMIT} items).`);
            items = [...items, owner ? incoming : { ...incoming, addedBy: `@${user.handle}` }];
          } else {
            const target = items.find((i) => i.id === itemId);
            if (!target) fail(404, 'That item isn’t in this pod.');
            if (!owner && target.addedBy !== `@${user.handle}`) fail(403, 'Only the pod owner or the person who added it can remove this.');
            items = items.filter((i) => i.id !== itemId);
          }
          const prevMs = Date.parse(p.updated_at);
          const nextDate = new Date(Number.isFinite(prevMs) ? Math.max(Date.now(), prevMs + 1) : Date.now()).toISOString();
          const resUpdate = await db.run('UPDATE posts SET items=?, updated_at=? WHERE id=? AND updated_at=?', JSON.stringify(items), nextDate, p.id, p.updated_at);
          if (resUpdate.rowsAffected) { updatedPost = p; break; }
        }
        if (!updatedPost) fail(409, 'This pod was updated at the same time. Try again.');
        if (method === 'POST') await notify(updatedPost.user_id, user.id, 'contribution', updatedPost.id);
        return send({ post: await postJSON(await getPost(updatedPost.id, user.id), user.id) });
      }
      if (path === '/api/notifications' && method === 'GET') {
        requireUser(user);
        const notes = await db.all(`SELECT n.*, u.name, u.handle, u.avatar FROM notifications n JOIN users u ON u.id=n.actor_id LEFT JOIN posts p ON p.id=n.post_id WHERE n.user_id=? AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=n.actor_id) OR (b.blocked_id=? AND b.user_id=n.actor_id)) AND (n.post_id IS NULL OR (p.id IS NOT NULL AND ${visibleSQL})) ORDER BY n.created_at DESC LIMIT 100`, user.id, user.id, user.id, ...viewerArgs(user.id));
        return send({ notifications: notes.map((n) => ({ id: n.id, name: n.name, avatar: n.avatar || undefined, handle: `@${n.handle}`, postId: n.post_id, kind: n.kind, seen: !!n.seen, createdAt: n.created_at })) }, 200, { etag: true });
      }
      if (path === '/api/notifications/read' && method === 'POST') { requireUser(user); await db.run('UPDATE notifications SET seen=1 WHERE user_id=?', user.id); return send({ ok: true }); }
      if (path.startsWith('/api/spotify')) {
        requireUser(user);
        if (path === '/api/spotify/start' && method === 'POST') return send(await spotify.start(user.id, body.returnUri));
        if (path === '/api/spotify' && method === 'DELETE') { await db.batch([{ sql: 'DELETE FROM spotify WHERE user_id=?', args: [user.id] }, { sql: 'DELETE FROM oauth_states WHERE user_id=?', args: [user.id] }]); return send({ ok: true }); }
        const offset = Math.max(0, Math.min(10000, Number(url.searchParams.get('offset')) || 0));
        if (path === '/api/spotify/search' && method === 'GET') return send({ items: await spotify.search(user.id, text(url.searchParams.get('q'), 'Search', 2, 100), ['album', 'artist'].includes(url.searchParams.get('kind')) ? url.searchParams.get('kind') : 'song') });
        if (path === '/api/spotify/playlists' && method === 'GET') return send(await spotify.playlists(user.id, offset));
        if (path === '/api/spotify/current' && method === 'GET') {
          rate('spotify-current:' + user.id, 15, 60000);
          return send(await spotify.current(user.id));
        }
        if (path === '/api/spotify/top' && method === 'GET') {
          const range = ['short_term', 'medium_term', 'long_term'].includes(url.searchParams.get('range')) ? url.searchParams.get('range') : 'medium_term';
          return send(await spotify.top(user.id, url.searchParams.get('type') === 'artists' ? 'artists' : 'tracks', range));
        }
        const tracks = path.match(/^\/api\/spotify\/playlists\/([a-zA-Z0-9]{22})$/);
        if (tracks && method === 'GET') return send(await spotify.tracks(user.id, tracks[1], offset));
      }
      fail(404, 'Endpoint not found.');
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      const status = error.status || 500;
      if (status === 500) console.error(`API error ${requestId} ${req.method} ${req.url}`, error.stack || error.message);
      await send({ error: status === 500 ? 'The server could not complete the request. Please try again.' : error.message, requestId }, status);
    }
  });
  server.on('connection', socket => {
    if (closed) return socket.destroy();
    connections.set(socket, 0);
    socket.once('close', () => connections.delete(socket));
  });
  server.shutdown = () => {
    if (closed) return;
    closed = true;
    clearInterval(rateCleanup);
    push.close();
    expansion.close();
    for (const [socket, pending] of connections) {
      if (!pending) socket.end();
    }
  };
  server.liveWaiters = (id) => expansion.waiterCount(id);
  server.on('close', () => server.shutdown());
  server.requestTimeout = 30000;
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  return server;
}
