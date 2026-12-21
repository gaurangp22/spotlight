import { mixFeed } from './feed.mjs';
import { randomUUID, createHmac } from 'node:crypto';
import { fail, text, digest, equalText } from './security.mjs';
import { feedWeights } from './taste.mjs';

const PUBLIC_USER = 'u.id, u.handle, u.name, u.bio, u.status, u.avatar, u.favorite_artists, u.onboarding_complete, u.email_verified, u.created_at, u.is_bot';

export function expansionRoutes({ db, key, profile, validateItem, getPost, postJSON, postsJSON, visibleSQL, viewerArgs, emailOtp, push, taste }) {
  const blocked = (column) => `NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=${column}) OR (b.blocked_id=? AND b.user_id=${column}))`;
  const seal = (data) => { const json = Buffer.from(JSON.stringify(data)).toString('base64url'); return `${json}.${createHmac('sha256', key).update(json).digest('base64url')}`; };
  function cursor(input, scope) {
    if (!input) return null;
    if (input.length > 16000) fail(400, 'Invalid page cursor.');
    const [json, mac] = input.split('.');
    if (!json || !mac || !equalText(createHmac('sha256', key).update(json).digest('base64url'), mac)) fail(400, 'Invalid page cursor.');
    let value; try { value = JSON.parse(Buffer.from(json, 'base64url').toString()); } catch { fail(400, 'Invalid page cursor.'); }
    if (value.scope !== scope || Date.now() - value.time > 86400000) fail(400, 'This page expired. Refresh to continue.');
    return value;
  }
  const preferences = (u) => ({ push: !!u.push_enabled, messages: !!u.allow_messages, bots: u.show_bots !== 0, emailVerified: !!u.email_verified });
  const availableChat = "(c.kind<>'direct' OR NOT EXISTS(SELECT 1 FROM conversation_members cm JOIN users su ON su.id=cm.user_id WHERE cm.conversation_id=c.id AND su.suspended=1))";
  async function member(id, userId) {
    const row = await db.get(`SELECT c.*, m.last_read FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id
      WHERE c.id=? AND m.user_id=? AND ${availableChat} AND NOT EXISTS(SELECT 1 FROM conversation_members x JOIN blocks b ON
      ((b.user_id=? AND b.blocked_id=x.user_id) OR (b.blocked_id=? AND b.user_id=x.user_id)) WHERE x.conversation_id=c.id)`, id, userId, userId, userId);
    if (!row) fail(404, 'Conversation unavailable.'); return row;
  }
  async function threadsJSON(rows, userId) {
    if (!rows.length) return [];
    const ids = JSON.stringify(rows.map((c) => c.id));
    const [memberRows, unreadRows, latestRows] = await Promise.all([
      db.all(`SELECT m.conversation_id, ${PUBLIC_USER} FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id IN (SELECT value FROM json_each(?)) AND u.suspended=0 ORDER BY u.name,u.id`, ids),
      db.all(`SELECT m.conversation_id, COUNT(*) AS n FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=?
        WHERE m.conversation_id IN (SELECT value FROM json_each(?)) AND m.sender_id<>? AND m.sequence>cm.last_read AND m.deleted=0
        AND EXISTS(SELECT 1 FROM users active WHERE active.id=m.sender_id AND active.suspended=0) AND ${blocked('m.sender_id')} GROUP BY m.conversation_id`, userId, ids, userId, userId, userId),
      db.all(`SELECT * FROM (SELECT m.*, u.name, ROW_NUMBER() OVER (PARTITION BY m.conversation_id ORDER BY m.sequence DESC) AS rn
        FROM messages m JOIN users u ON u.id=m.sender_id WHERE u.suspended=0 AND m.conversation_id IN (SELECT value FROM json_each(?)) AND ${blocked('m.sender_id')}) WHERE rn=1`, ids, userId, userId),
    ]);
    const membersByConv = new Map();
    for (const r of memberRows) { let list = membersByConv.get(r.conversation_id); if (!list) { list = []; membersByConv.set(r.conversation_id, list); } list.push(r); }
    const unreadByConv = new Map(unreadRows.map((r) => [r.conversation_id, r.n]));
    const latestByConv = new Map(latestRows.map((r) => [r.conversation_id, r]));
    return rows.map((c) => {
      const members = membersByConv.get(c.id) || [];
      const latest = latestByConv.get(c.id);
      return { id: c.id, kind: c.kind, name: c.kind === 'direct' ? members.find((u) => u.id !== userId)?.name || 'Conversation' : c.name, ownerId: c.owner_id, members: members.map(profile), unread: unreadByConv.get(c.id) || 0,
        lastMessage: latest ? { sender: latest.name, text: latest.deleted ? 'Message removed' : latest.text.slice(0, 120) || 'Shared music', createdAt: latest.created_at } : null };
    });
  }
  const threadJSON = async (c, userId) => (await threadsJSON([c], userId))[0];
  /** `reactions` are this page's reaction rows; `replies` the messages it quotes, by id; `postsById` pre-fetched shared posts. */
  function messageJSON(row, viewer, { reactions = [], replies = new Map(), postsById = new Map() } = {}) {
    const post = row.post_id && !row.deleted ? postsById.get(row.post_id) || null : null;
    const quoted = row.reply_to && !row.deleted ? replies.get(row.reply_to) : null;
    const counts = new Map();
    if (!row.deleted) for (const r of reactions) if (r.message_id === row.id) { const entry = counts.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false }; entry.count++; entry.mine ||= r.user_id === viewer; counts.set(r.emoji, entry); }
    return { id: row.id, sequence: row.sequence, sender: profile({ ...row, id: row.sender_id }), text: row.deleted ? '' : row.text, item: !row.deleted && row.item ? JSON.parse(row.item) : null, post, deleted: !!row.deleted, createdAt: row.created_at,
      replyTo: quoted ? { id: quoted.id, senderId: quoted.sender_id, sender: quoted.name, text: quoted.deleted ? '' : quoted.text.slice(0, 160), itemTitle: !quoted.deleted && quoted.item ? JSON.parse(quoted.item).title : null, deleted: !!quoted.deleted } : null,
      reactions: [...counts.values()].sort((a, b) => b.count - a.count) };
  }

  // Live chat. Each conversation has a version that moves whenever anything in it changes: a message, a
  // removal, a reaction, a read, or someone starting or stopping typing. Clients long-poll /updates with
  // the version they last saw and get an answer as soon as it moves. This lives in memory, so it assumes
  // one API process; a restart changes the boot id and every waiting client simply reloads once.
  const WAIT_MS = 15000, TYPING_MS = 6000, LIVE_IDLE_MS = 5 * 60000, REACTIONS = ['❤️', '🔥', '😂', '😮', '😢', '👍'];
  const boot = randomUUID().slice(0, 8), live = new Map();
  const room = (id) => {
    let r = live.get(id);
    if (!r) { r = { version: 0, waiters: new Set(), typing: new Map(), touched: Date.now() }; live.set(id, r); }
    else r.touched = Date.now();
    return r;
  };
  const liveCleanup = setInterval(() => {
    const cutoff = Date.now() - LIVE_IDLE_MS;
    for (const [id, r] of live) if (!r.waiters.size && !r.typing.size && r.touched < cutoff) live.delete(id);
  }, 60000).unref();
  const versionOf = (id) => `${boot}.${room(id).version}`;
  function bump(id) { const r = room(id); r.version++; for (const wake of r.waiters) wake(true); r.waiters.clear(); }
  function stopTyping(id, userId) {
    const r = live.get(id);
    const entry = r?.typing.get(userId);
    if (!entry) return;
    clearTimeout(entry.timer);
    r.typing.delete(userId);
    bump(id);
  }
  function dropRoom(id) {
    const r = live.get(id);
    if (!r) return;
    for (const entry of r.typing.values()) clearTimeout(entry.timer);
    r.typing.clear();
    for (const wake of r.waiters) wake(true);
    r.waiters.clear();
    live.delete(id);
  }
  function waitForChange(id, res) {
    return new Promise((resolve) => {
      const r = room(id);
      let done = false;
      const cleanup = (active) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        r.waiters.delete(wake);
        res?.off?.('close', onDisconnect);
        resolve(active);
      };
      const wake = (active = true) => cleanup(active);
      const onDisconnect = () => { if (!res.writableEnded) cleanup(false); };
      const timer = setTimeout(() => cleanup(true), WAIT_MS);
      timer.unref?.();
      r.waiters.add(wake);
      res?.once?.('close', onDisconnect);
    });
  }
  async function liveState(id, viewer) {
    const reads = await db.all('SELECT user_id,last_read FROM conversation_members WHERE conversation_id=? AND user_id<>? AND user_id IN (SELECT id FROM users WHERE suspended=0)', id, viewer);
    return { version: versionOf(id), typing: [...room(id).typing.keys()].filter((uid) => reads.some(row => row.user_id === uid)), reads: reads.map((r) => ({ userId: r.user_id, sequence: r.last_read })) };
  }
  const handle = async ({ path, method, body, user, url, send, rate, req, res, peer }) => {
    const done = async (data, status = 200, opts) => { await send(data, status, opts); return true; };
    const signed = () => { if (!user) fail(401, 'Sign in to continue.'); };
    const viewer = user?.id || '';
    if (path === '/api/feed/feedback' && ['PUT', 'DELETE'].includes(method)) {
      signed();
      rate('feed-feedback:' + viewer, 100, 60000);
      if (method === 'DELETE' && body.all === true) {
        await db.run('DELETE FROM feed_feedback WHERE user_id=?', viewer);
      } else {
        const postId = text(body.postId, 'Post', 1, 100);
        if (method === 'DELETE') await db.run('DELETE FROM feed_feedback WHERE user_id=? AND post_id=?', viewer, postId);
        else {
          const post = await getPost(postId, viewer);
          if (post.user_id === viewer || !['more','less'].includes(body.choice)) fail(400, 'Choose a recommendation to adjust.');
          await db.run('INSERT INTO feed_feedback VALUES(?,?,?,?) ON CONFLICT(user_id,post_id) DO UPDATE SET choice=excluded.choice,created_at=excluded.created_at',
            viewer, postId, body.choice, new Date().toISOString());
        }
      }
      taste.invalidate(viewer);
      return done({ ok: true });
    }
    if (path === '/api/feed' && method === 'GET') {
      const requested = url.searchParams.get('mode');
      const mode = ['following', 'recent', 'challenges', 'hot'].includes(requested) ? requested : 'you';
      const query = (url.searchParams.get('q') || '').trim().slice(0, 100), scope = `feed:${viewer}:${mode}:${query}`;
      const page = cursor(url.searchParams.get('cursor'), scope), time = page?.time || Date.now();
      // The taste snapshot rides in the cursor so later pages rank with the same weights as the first.
      let items = page?.items || {}, artists = page?.artists || {}, genres = page?.genres || {}, decades = page?.decades || {}, follows = page?.follows || [];
      if (!page && user && mode === 'you') {
        const mine = await taste.profile(viewer);
        ({ items, artists, genres, decades } = feedWeights(mine)); follows = mine.follows;
      }
      // Best match across a post's picks for each signal, so one strong pick lifts a post and disliked ones pull it down:
      // the exact song or album (yours or a taste twin's favourite), the artist (including related artists), the genre,
      // and the decade. Then follows and a recency boost that fades over ~2 weeks.
      const name = `lower(CASE WHEN json_extract(i.value,'$.kind')='artist' THEN json_extract(i.value,'$.title') ELSE json_extract(i.value,'$.artist') END)`;
      // Taste matching skips your own posts: they match your taste by definition and would always lead the feed.
      const personalized = mode === 'you' && !!user;
      const score = personalized ? `(p.user_id<>?)*(8*coalesce((SELECT max(x.value) FROM json_each(p.items) i JOIN json_each(?) x ON json_extract(i.value,'$.id')=x.key WHERE i.key<30),0)
        +10*coalesce((SELECT max(a.value) FROM json_each(p.items) i JOIN json_each(?) a ON ${name}=a.key OR ${name} LIKE a.key||' &%' OR ${name} LIKE a.key||', %' OR ${name} LIKE a.key||' feat%' WHERE i.key<30),0)
        +6*coalesce((SELECT max(g.value) FROM json_each(p.items) i JOIN json_each(?) g ON lower(json_extract(i.value,'$.genre'))=g.key WHERE i.key<30),0)
        +2*coalesce((SELECT max(d.value) FROM json_each(p.items) i JOIN json_each(?) d ON (CAST(json_extract(i.value,'$.year') AS INTEGER)/10*10)||'s'=d.key WHERE i.key<30),0))
        +4*EXISTS(SELECT 1 FROM json_each(?) f WHERE f.value=p.user_id)+max(0,6-(julianday(?)-julianday(p.created_at))*.4)` : '0';
      const args = personalized ? [viewer, JSON.stringify(items), JSON.stringify(artists), JSON.stringify(genres), JSON.stringify(decades), JSON.stringify(follows), new Date(time).toISOString()] : [];
      const challengeFilter = mode === 'challenges' ? "AND p.kind='ranking' AND p.visibility='public' AND json_array_length(p.items)>=5 AND p.user_id<>?" : '';
      const hot = mode === 'hot';
      const exclude = personalized ? " AND NOT EXISTS(SELECT 1 FROM feed_feedback ff WHERE ff.user_id=? AND ff.post_id=p.id AND ff.choice='less')" : '';
      const filter = challengeFilter + exclude + (hot ? " AND p.visibility='public' AND p.created_at>=? AND u.is_bot=0" : '') + (mode === 'following' ? ' AND (p.user_id=? OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followed_id=p.user_id))' : '') + (user && user.show_bots === 0 ? ' AND u.is_bot=0' : '');
      const filterArgs = mode === 'following' ? [viewer, viewer] : mode === 'challenges' || exclude ? [viewer] : hot ? [new Date(time - 7 * 86400000).toISOString()] : [];
      const searchFilter = "AND (?='' OR lower(p.title||' '||p.subtitle||' '||p.items||' '||u.name) LIKE ?)";
      const searchArgs = [query, `%${query.toLowerCase()}%`];
      let rows;
      if (personalized) {
        const wherePage = page ? 'WHERE (rank_score<? OR (rank_score=? AND (created_at<? OR (created_at=? AND id<?))))' : '';
        rows = await db.all(`WITH pool AS (SELECT p.*,u.handle,u.name,u.avatar,u.is_bot FROM posts p JOIN users u ON u.id=p.user_id
          WHERE ${visibleSQL} AND p.visibility<>'private' AND p.created_at<=? ${filter} ${searchFilter}
          ORDER BY p.created_at DESC,p.id DESC LIMIT 1500),
          ranked AS (SELECT p.*, ${score} AS rank_score FROM pool p)
          SELECT * FROM ranked ${wherePage} ORDER BY rank_score DESC,created_at DESC,id DESC LIMIT 31`,
          ...viewerArgs(viewer), new Date(time).toISOString(), ...filterArgs, ...searchArgs, ...args,
          ...(page ? [page.score, page.score, page.date, page.date, page.id] : []));
      } else if (hot) {
        // Rank only lightweight metadata for trending. Large photo tiles stay in SQLite until the final 30 are known.
        const columns = "p.id,p.kind,p.created_at,p.user_id,CASE WHEN json_array_length(p.items)>0 THEN json_array(json_extract(p.items,'$[0]')) ELSE '[]' END AS items,u.handle,u.is_bot,0 AS rank_score";
        rows = await db.all(`SELECT ${columns} FROM posts p JOIN users u ON u.id=p.user_id
          WHERE ${visibleSQL} AND p.visibility<>'private' AND p.created_at<=? ${filter} ${searchFilter}
          ORDER BY p.created_at DESC,p.id DESC LIMIT 200`,
          ...viewerArgs(viewer), new Date(time).toISOString(), ...filterArgs, ...searchArgs);
      } else {
        const wherePage = page ? 'AND (p.created_at<? OR (p.created_at=? AND p.id<?))' : '';
        rows = await db.all(`SELECT p.*,u.handle,u.name,u.avatar,u.is_bot,0 AS rank_score FROM posts p JOIN users u ON u.id=p.user_id
          WHERE ${visibleSQL} AND p.visibility<>'private' AND p.created_at<=? ${filter} ${searchFilter} ${wherePage}
          ORDER BY p.created_at DESC,p.id DESC LIMIT 31`,
          ...viewerArgs(viewer), new Date(time).toISOString(), ...filterArgs, ...searchArgs,
          ...(page ? [page.date, page.date, page.id] : []));
      }
      const more = !hot && rows.length > 30;
      if (!hot) rows.splice(30);
      const last = rows.at(-1);
      const ordered = hot || mode === 'you' ? await mixFeed(db, rows, viewer, { items, artists, genres, follows }, hot, time) : rows;
      if (hot && ordered.length) {
        const details = await db.all(`SELECT p.*,u.name,u.handle,u.avatar FROM posts p JOIN users u ON u.id=p.user_id
          WHERE p.id IN (SELECT value FROM json_each(?)) AND p.visibility='public' AND ${visibleSQL}`,
          JSON.stringify(ordered.map(row => row.id)), ...viewerArgs(viewer));
        const byId = new Map(details.map(r => [r.id, r]));
        const visibleOrdered = ordered.filter(r => byId.has(r.id)).map(r => byId.get(r.id));
        const posts = await postsJSON(visibleOrdered, viewer);
        return done({ posts, nextCursor: null, personalized: false });
      }
      const formatted = await postsJSON(ordered, viewer);
      return done({ posts: formatted.map((post, i) => ({ ...post, reason: ordered[i].reason, feedback: ordered[i].feedback })), nextCursor: more ? seal({ scope, time, items, artists, genres, decades, follows, score: last.rank_score, date: last.created_at, id: last.id }) : null, personalized: !!(user && mode === 'you' && ([items, artists, genres].some((m) => Object.keys(m).length) || follows.length)) });
    }
    if (path === '/api/recommendations/artists' && method === 'GET') {
      if (!user) return done({ items: [] });
      rate('related-artists:' + viewer, 40, 60000);
      const name = (url.searchParams.get('name') || '').trim().toLowerCase();
      if (!name || name.length > 150) return done({ items: [] });
      const id = /^artist-dz(\d{1,16})$/.exec(url.searchParams.get('id') || '')?.[1];
      return done({ items: await taste.relatedTo(name, id) });
    }
    if (path === '/api/recommendations' && method === 'GET') {
      const kind = url.searchParams.get('kind') === 'album' ? 'album' : 'song', country = (url.searchParams.get('country') || 'US').toUpperCase();
      // Signed-out and brand-new listeners get personalized: false, and the app shows its stock starter list.
      if (!user) return done({ items: [], personalized: false, basis: [] });
      rate(`recommendations:${viewer}`, 30, 60000);
      return done(await taste.recommendations(viewer, kind, /^[A-Z]{2}$/.test(country) ? country : 'US'));
    }
    const opened = path.match(/^\/api\/posts\/([a-zA-Z0-9-]+)\/open$/);
    if (opened && method === 'POST') {
      signed(); rate(`post-open:${viewer}`, 120, 60000);
      const p = await getPost(opened[1], viewer);
      // Opens are a faint signal, so they refresh the profile on its normal schedule rather than invalidating it.
      if (p.user_id !== viewer) await db.run("INSERT OR REPLACE INTO post_engagements VALUES (?,?,'open',?)", viewer, p.id, new Date().toISOString());
      return done({ ok: true });
    }
    if (path === '/api/people' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').slice(0, 100), bots = url.searchParams.get('bots') === '1', scope = `people:${viewer}:${q}:${bots}`, page = cursor(url.searchParams.get('cursor'), scope), time = page?.time || Date.now();
      const rows = await db.all(`SELECT ${PUBLIC_USER} FROM users u WHERE u.suspended=0 AND ${blocked('u.id')} AND created_at<=? AND (handle LIKE ? OR name LIKE ?)${bots ? ' AND is_bot=1' : ''}
        ${page ? 'AND (created_at<? OR (created_at=? AND id<?))' : ''} ORDER BY created_at DESC,id DESC LIMIT 31`, viewer, viewer, new Date(time).toISOString(), `%${q}%`, `%${q}%`, ...(page ? [page.date, page.date, page.id] : []));
      const more = rows.length > 30; rows.splice(30); const last = rows.at(-1);
      return done({ people: rows.map(profile), nextCursor: more ? seal({ scope, time, date: last.created_at, id: last.id }) : null });
    }
    if (path === '/api/auth/signup/request' && method === 'POST') { rate(`signup:${peer || req.socket.remoteAddress}`, 10, 900000); return done(await emailOtp.request(body.email, 'signup')); }
    if (path === '/api/me/preferences') {
      signed();
      if (method === 'PATCH') {
        for (const field of ['push', 'messages', 'bots']) if (body[field] !== undefined && typeof body[field] !== 'boolean') fail(400, 'Use a true or false preference.');
        for (const [field, column] of [['push', 'push_enabled'], ['messages', 'allow_messages'], ['bots', 'show_bots']]) {
          if (body[field] === undefined) continue;
          if (typeof body[field] !== 'boolean') fail(400, 'Use a true or false preference.');
          await db.run(`UPDATE users SET ${column}=? WHERE id=?`, body[field] ? 1 : 0, viewer);
          if (field === 'push' && !body[field]) await db.run('DELETE FROM push_jobs WHERE user_id=?', viewer);
        }
      }
      if (['GET', 'PATCH'].includes(method)) return done(preferences(await db.get('SELECT * FROM users WHERE id=?', viewer)));
    }
    if (path === '/api/me/verify-email/request' && method === 'POST') { signed(); rate(`verify-email:${viewer}`, 5, 3600000); return done(await emailOtp.request(user.email, 'verify-account')); }
    if (path === '/api/me/verify-email' && method === 'POST') { signed(); const row = await db.get('SELECT user_id FROM email_otps WHERE challenge_hash=?', digest(String(body.challenge || ''))); if (row?.user_id !== viewer) fail(400, 'This code belongs to another account.'); await emailOtp.verify(body.challenge, body.code, 'verify-account'); return done({ ok: true }); }
    if (path === '/api/push/token' && ['PUT', 'DELETE'].includes(method)) {
      signed(); const token = text(body.token, 'Device token', 10, 250);
      if (!/^(ExpoPushToken|ExponentPushToken)\[[A-Za-z0-9_-]+\]$/.test(token)) fail(400, 'Invalid push token.');
      if (method === 'PUT') await db.run('INSERT INTO push_tokens VALUES (?,?,?) ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id,session_hash=excluded.session_hash', token, viewer, digest(req.headers.authorization.slice(7)));
      else await db.run('DELETE FROM push_tokens WHERE token=? AND user_id=?', token, viewer);
      return done({ ok: true });
    }
    if (path === '/api/history') {
      signed();
      if (method === 'POST') {
        rate(`history-log:${viewer}`, 60, 60000);
        const item = validateItem(body.item);
        if (!['song','album','artist'].includes(item.kind)) fail(400, 'Log a song, album, or artist.');
        const playedAt = new Date().toISOString();
        await db.run('INSERT INTO listening_history VALUES (?,?,?,?) ON CONFLICT DO NOTHING', viewer, item.id, playedAt, JSON.stringify(item));
        taste.invalidate(viewer);
        return done({ playedAt }, 201);
      }
      if (method === 'DELETE') { await db.run('DELETE FROM listening_history WHERE user_id=?', viewer); return done({ ok: true }); }
      if (method === 'GET') {
        const scope = `history:${viewer}`, page = cursor(url.searchParams.get('cursor'), scope), time = page?.time || Date.now();
        const rows = await db.all(`SELECT * FROM listening_history WHERE user_id=? ${page ? 'AND (played_at<? OR (played_at=? AND item_id<?))' : ''} ORDER BY played_at DESC,item_id DESC LIMIT 51`, viewer, ...(page ? [page.date, page.date, page.id] : []));
        const more = rows.length > 50; rows.splice(50); const last = rows.at(-1);
        return done({ plays: rows.map((r) => ({ item: JSON.parse(r.item), playedAt: r.played_at })), nextCursor: more ? seal({ scope, time, date: last.played_at, id: last.item_id }) : null });
      }
    }
    if (path === '/api/conversations') {
      signed();
      if (method === 'GET') {
        const offset = Math.max(0, Math.min(10000, Math.trunc(Number(url.searchParams.get('offset')) || 0)));
        const rows = await db.all(`SELECT c.*,m.last_read FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE m.user_id=? AND ${availableChat} AND NOT EXISTS(SELECT 1 FROM conversation_members x JOIN blocks b ON ((b.user_id=? AND b.blocked_id=x.user_id) OR (b.blocked_id=? AND b.user_id=x.user_id)) WHERE x.conversation_id=c.id)
          ORDER BY coalesce((SELECT max(created_at) FROM messages WHERE conversation_id=c.id),c.created_at) DESC,c.id LIMIT 31 OFFSET ?`, viewer, viewer, viewer, offset);
        const more = rows.length > 30; rows.splice(30); return done({ conversations: await threadsJSON(rows, viewer), nextOffset: more ? offset + 30 : null }, 200, { etag: true });
      }
      if (method === 'POST') {
        rate(`new-chat:${viewer}`, 20, 3600000);
        const kind = body.kind === 'group' ? 'group' : 'direct';
        if (!Array.isArray(body.handles) || !body.handles.length || body.handles.length > (kind === 'direct' ? 1 : 11)) fail(400, 'Choose one person for a message, or up to 11 for a group.');
        const chosen = new Set([viewer]);
        for (const handle of body.handles) {
          const target = await db.get(`SELECT id FROM users WHERE handle=? AND allow_messages=1 AND suspended=0 AND ${blocked('id')}`, String(handle).replace(/^@/, '').toLowerCase(), viewer, viewer);
          if (!target || target.id === viewer) fail(400, 'A selected person is unavailable for messages.'); chosen.add(target.id);
        }
        const ids = [...chosen]; if (ids.length < 2) fail(400, 'Choose another person.');
        // Prevent creating a group that contains a blocked pair, including between invitees.
        const marks = ids.map(() => '?').join(',');
        if (await db.get(`SELECT 1 FROM blocks WHERE user_id IN (${marks}) AND blocked_id IN (${marks})`, ...ids, ...ids)) fail(400, 'These people cannot share a conversation.');
        const directKey = kind === 'direct' ? ids.sort().join(':') : null;
        let existing = directKey ? await db.get('SELECT * FROM conversations WHERE direct_key=?', directKey) : null;
        if (!existing) {
          const id = randomUUID(), name = kind === 'group' ? text(body.name, 'Group name', 1, 60) : '';
          try { await db.batch([{ sql: 'INSERT INTO conversations VALUES (?,?,?,?,?,?)', args: [id, kind, name, viewer, directKey, new Date().toISOString()] }, ...ids.map((uid) => ({ sql: 'INSERT INTO conversation_members VALUES (?,?,0)', args: [id, uid] }))]); }
          catch (e) { if (!directKey || !/unique/i.test(e.message)) throw e; }
          existing = await db.get('SELECT * FROM conversations WHERE id=? OR direct_key=?', id, directKey);
        }
        return done({ conversation: await threadJSON(await member(existing.id, viewer), viewer) }, 201);
      }
    }
    const report = path.match(/^\/api\/conversations\/([a-zA-Z0-9-]+)\/messages\/([a-zA-Z0-9-]+)\/report$/);
    if (report && method === 'POST') {
      signed(); await member(report[1], viewer); rate(`message-report:${viewer}`, 10, 3600000);
      const message = await db.get(`SELECT sender_id FROM messages m WHERE id=? AND conversation_id=? AND deleted=0 AND ${blocked('m.sender_id')}`, report[2], report[1], viewer, viewer);
      if (!message || message.sender_id === viewer) fail(400, 'Choose another person’s message to report.');
      await db.run('INSERT INTO message_reports VALUES (?,?,?,?,?,0)', randomUUID(), viewer, report[2], text(body.reason, 'Reason', 3, 300), new Date().toISOString());
      return done({ ok: true }, 201);
    }
    const reaction = path.match(/^\/api\/conversations\/([a-zA-Z0-9-]+)\/messages\/([a-zA-Z0-9-]+)\/reaction$/);
    if (reaction && method === 'PUT') {
      signed(); await member(reaction[1], viewer); rate(`reaction:${viewer}`, 120, 60000);
      const emoji = body.emoji ?? null;
      if (emoji !== null && !REACTIONS.includes(emoji)) fail(400, 'Choose one of the quick reactions.');
      if (!await db.get('SELECT 1 FROM messages WHERE id=? AND conversation_id=? AND deleted=0', reaction[2], reaction[1])) fail(404, 'This message is unavailable.');
      if (emoji === null) await db.run('DELETE FROM message_reactions WHERE message_id=? AND user_id=?', reaction[2], viewer);
      else await db.run('INSERT INTO message_reactions VALUES (?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji', reaction[2], viewer, emoji);
      bump(reaction[1]);
      return done({ ok: true });
    }
    const route = path.match(/^\/api\/conversations\/([a-zA-Z0-9-]+)(?:\/(messages|read|leave|members|typing|updates)(?:\/([a-zA-Z0-9-]+))?)?$/);
    if (!route) return false;
    signed(); const [, id, action, messageId] = route;
    // Leaving remains possible after blocking another participant.
    if (action === 'leave' && method === 'POST') {
      const c = await db.get('SELECT c.* FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=? AND m.user_id=?', id, viewer);
      if (!c || c.kind !== 'group') fail(400, 'Only group conversations can be left.');
      const next = await db.get('SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>? ORDER BY user_id LIMIT 1', id, viewer);
      if (!next) { await db.run('DELETE FROM conversations WHERE id=?', id); dropRoom(id); }
      else {
        await db.batch([{ sql: 'UPDATE conversations SET owner_id=CASE WHEN owner_id=? THEN ? ELSE owner_id END WHERE id=?', args: [viewer, next.user_id, id] }, { sql: 'DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?', args: [id, viewer] }]);
        stopTyping(id, viewer); bump(id);
      }
      return done({ ok: true });
    }
    const c = await member(id, viewer);
    if (!action && method === 'GET') return done({ conversation: await threadJSON(c, viewer) });
    if (action === 'members' && method === 'DELETE') {
      if (c.kind !== 'group' || c.owner_id !== viewer || !messageId || messageId === viewer) fail(403, 'Only the group owner can remove another member.');
      await db.run('DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?', id, messageId); stopTyping(id, messageId); bump(id); return done({ ok: true });
    }
    if (action === 'updates' && method === 'GET') {
      rate(`updates:${viewer}`, 240, 60000);
      if ((url.searchParams.get('since') || '') === versionOf(id)) {
        const reason = await waitForChange(id, res);
        if (reason === false || res?.writableEnded || res?.destroyed) return true;
        if (reason === 'shutdown') {
          res?.setHeader?.('Connection', 'close');
          return done({ version: `${boot}.0`, typing: [], reads: [] });
        }
      }
      return done(await liveState(id, viewer));
    }
    if (action === 'typing' && method === 'POST') {
      rate(`typing:${viewer}`, 60, 60000);
      if (body.typing === false) { stopTyping(id, viewer); return done({ ok: true }); }
      const r = room(id), until = Date.now() + TYPING_MS, prev = r.typing.get(viewer), fresh = !prev;
      if (prev) clearTimeout(prev.timer);
      // Typing ends on its own if the phone goes quiet, without waiting for anyone to ask.
      const timer = setTimeout(() => { if (r.typing.get(viewer)?.until === until) stopTyping(id, viewer); }, TYPING_MS);
      timer.unref?.();
      r.typing.set(viewer, { until, timer });
      if (fresh) bump(id);
      return done({ ok: true });
    }
    if (action === 'read' && method === 'POST') {
      const seq = Number(body.sequence); if (!Number.isInteger(seq) || seq < 0) fail(400, 'Invalid read position.');
      const target = 'min(?,coalesce((SELECT max(sequence) FROM messages WHERE conversation_id=?),0))';
      // Only a read that moves forward wakes the others, so two open chats can't wake each other forever.
      const moved = await db.run(`UPDATE conversation_members SET last_read=${target} WHERE conversation_id=? AND user_id=? AND last_read<${target}`, seq, id, id, viewer, seq, id);
      if (moved.rowsAffected) bump(id);
      return done({ ok: true });
    }
    if (action === 'messages' && method === 'GET') {
      const after = url.searchParams.has('after') ? Math.max(0, Number(url.searchParams.get('after')) || 0) : null;
      const before = Math.max(0, Number(url.searchParams.get('before')) || 0);
      const records = await db.all(`SELECT m.*,u.name,u.handle,u.avatar FROM messages m JOIN users u ON u.id=m.sender_id WHERE u.suspended=0 AND m.conversation_id=? AND ${blocked('m.sender_id')} ${after !== null ? 'AND m.sequence>?' : before ? 'AND m.sequence<?' : ''} ORDER BY m.sequence ${after !== null ? 'ASC' : 'DESC'} LIMIT 51`, id, viewer, viewer, ...(after !== null ? [after] : before ? [before] : []));
      const more = records.length > 50; records.splice(50); if (after === null) records.reverse();
      const ids = records.map((r) => r.id), quotedIds = [...new Set(records.map((r) => r.reply_to).filter(Boolean))], postIds = [...new Set(records.filter((r) => r.post_id && !r.deleted).map((r) => r.post_id))];
      const marks = (list) => list.map(() => '?').join(',');
      const [reactions, replyRows, sharedPostRows, state] = await Promise.all([
        ids.length ? db.all(`SELECT message_id,user_id,emoji FROM message_reactions WHERE user_id IN (SELECT id FROM users WHERE suspended=0) AND message_id IN (${marks(ids)})`, ...ids) : [],
        quotedIds.length ? db.all(`SELECT m.id,m.sender_id,m.text,m.item,m.deleted,u.name FROM messages m JOIN users u ON u.id=m.sender_id WHERE u.suspended=0 AND m.conversation_id=? AND m.id IN (${marks(quotedIds)})`, id, ...quotedIds) : [],
        postIds.length ? db.all(`SELECT p.*, u.handle, u.name, u.avatar FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id IN (SELECT value FROM json_each(?)) AND ${visibleSQL}`, JSON.stringify(postIds), ...viewerArgs(viewer)) : [],
        liveState(id, viewer),
      ]);
      const replies = new Map(replyRows.map((r) => [r.id, r]));
      const formattedPosts = sharedPostRows.length ? await postsJSON(sharedPostRows, viewer) : [];
      const postsById = new Map(formattedPosts.map((p) => [p.id, p]));
      return done({ messages: records.map((r) => messageJSON({ ...r, sender_profile_id: r.sender_id }, viewer, { reactions, replies, postsById })), hasMore: more, ...state });
    }
    if (action === 'messages' && method === 'POST') {
      rate(`message:${viewer}`, 60, 60000);
      const clientId = text(body.clientId, 'Message key', 8, 100), value = text(body.text || (body.postId ? 'Shared a post' : ''), 'Message', 0, 2000);
      const item = body.item ? validateItem(body.item) : null;
      if (!value && !item && !body.postId) fail(400, 'Write a message or share a pick.');
      if (body.postId) await getPost(text(body.postId, 'Post', 1, 100), viewer);
      const replyTo = body.replyTo ? text(body.replyTo, 'Reply', 1, 100) : null;
      if (replyTo && !await db.get('SELECT 1 FROM messages WHERE id=? AND conversation_id=?', replyTo, id)) fail(400, 'The message you replied to is unavailable.');
      if (c.kind === 'direct') { const target = await db.get('SELECT u.allow_messages FROM users u JOIN conversation_members m ON m.user_id=u.id WHERE m.conversation_id=? AND u.suspended=0 AND u.id<>?', id, viewer); if (!target?.allow_messages) fail(403, 'This person has turned off messages.'); }
      let result = { rowsAffected: 0 };
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          result = await db.run(`INSERT INTO messages (id,conversation_id,sender_id,sequence,client_id,text,item,post_id,created_at,reply_to)
            SELECT ?,?,?,coalesce((SELECT max(sequence) FROM messages WHERE conversation_id=?),0)+1,?,?,?,?,?,?
            WHERE EXISTS(SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?)
            AND NOT EXISTS(SELECT 1 FROM conversation_members x JOIN blocks b ON ((b.user_id=? AND b.blocked_id=x.user_id) OR (b.blocked_id=? AND b.user_id=x.user_id)) WHERE x.conversation_id=?)
            AND EXISTS(SELECT 1 FROM conversations c WHERE c.id=? AND (c.kind<>'direct' OR EXISTS(SELECT 1 FROM conversation_members x JOIN users u ON u.id=x.user_id WHERE x.conversation_id=c.id AND x.user_id<>? AND u.suspended=0 AND u.allow_messages=1)))
            ON CONFLICT(conversation_id,sender_id,client_id) DO NOTHING`, randomUUID(), id, viewer, id, clientId, value, item ? JSON.stringify(item) : null, body.postId || null, new Date().toISOString(), replyTo, id, viewer, viewer, viewer, id, id, viewer);
          break;
        } catch (error) {
          if (attempt < 4 && /UNIQUE|unique/i.test(error.message)) continue;
          throw error;
        }
      }
      if (!await db.get('SELECT id FROM messages WHERE conversation_id=? AND sender_id=? AND client_id=?', id, viewer, clientId)) fail(404, 'This conversation changed. Your message was not sent.');
      if (result.rowsAffected) {
        const entry = live.get(id)?.typing.get(viewer);
        if (entry) { clearTimeout(entry.timer); live.get(id).typing.delete(viewer); }
        bump(id);
        const recipients = await db.all('SELECT user_id FROM conversation_members WHERE conversation_id=? AND user_id<>?', id, viewer);
        if (recipients.length) await push.enqueueMany(recipients.map((r) => r.user_id), viewer, 'message', null, id);
      }
      return done({ ok: true }, 201);
    }
    if (action === 'messages' && messageId && method === 'DELETE') {
      const removed = await db.run("UPDATE messages SET deleted=1,text='',item=NULL,post_id=NULL WHERE id=? AND conversation_id=? AND sender_id=?", messageId, id, viewer);
      if (removed.rowsAffected) { await db.run('DELETE FROM message_reactions WHERE message_id=?', messageId); bump(id); }
      return done({ ok: true });
    }
    return false;
  };
  // Answer anyone still waiting so the server can close.
  handle.close = () => {
    clearInterval(liveCleanup);
    for (const r of live.values()) {
      for (const entry of r.typing.values()) clearTimeout(entry.timer);
      r.typing.clear();
      for (const wake of r.waiters) wake('shutdown');
      r.waiters.clear();
    }
    live.clear();
  };
  handle.liveSize = () => live.size;
  handle.waiterCount = (id) => (id ? live.get(id)?.waiters.size || 0 : [...live.values()].reduce((s, r) => s + r.waiters.size, 0));
  return handle;
}
