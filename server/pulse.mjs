import { fail } from './security.mjs';

function headlines(fetcher) {
  let cached = [], expires = 0, pending;
  async function read() {
    const response = await fetcher('https://pitchfork.com/feed/feed-news/rss', { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw Error();
    const MAX_RSS_BYTES = 2 * 1024 * 1024;
    if (Number(response.headers?.get?.('content-length') || 0) > MAX_RSS_BYTES) { response.body?.cancel?.().catch?.(() => {}); throw Error(); }
    const xml = await response.text();
    if (Buffer.byteLength(xml) > MAX_RSS_BYTES) throw Error();
    const stories = xml.split('<item>').slice(1, 17).flatMap(block => {
      const field = key => block.split('<' + key + '>')[1]?.split('</' + key + '>')[0]?.trim() || '';
      const url = field('link'), title = field('title').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'");
      const date = Date.parse(field('pubDate'));
      if (!title || !/^https:\/\/pitchfork\.com\/[^\s<>]+$/.test(url) || !Number.isFinite(date)) return [];
      return [{ title: title.slice(0, 250), url, date }];
    });
    if (!stories.length) throw Error();
    cached = stories;
    expires = Date.now() + 900000;
  }
  return async () => {
    if (Date.now() >= expires) {
      pending ??= read().catch(() => { expires = Date.now() + 60000; }).finally(() => { pending = null; });
      await pending;
    }
    if (!cached.length) fail(503, 'Headlines are unavailable. Try again in a minute.');
    return { stories: cached };
  };
}

export function pulseService({ db, fetcher, validateItem, requireUser, rate, blockedSQL, profile }) {
  const news = headlines(fetcher);
  function record(raw) {
    const item = validateItem(raw);
    if (!['song', 'album'].includes(item.kind)) fail(400, 'Choose a song or album.');
    return item;
  }
  return async ({ path, method, user, body, url }) => {
    const viewer = user?.id || '';
    if (method === 'GET' && path === '/api/pulse/news') return news();
    if (path === '/api/pulse/room' && method === 'GET') {
      const artist = url.searchParams.get('artist') || '';
      if (!/^[\w.:-]{1,150}$/.test(artist)) fail(400, 'Choose an artist.');
      // Room posts are public takes. They retain the usual moderation, replies and author controls.
      const rows = await db.all("SELECT p.id,p.title,p.created_at,u.name,u.handle,u.is_bot FROM posts p JOIN users u ON u.id=p.user_id WHERE u.suspended=0 AND p.visibility='public' AND p.kind='take' AND json_extract(p.items,'$[0].kind')='artist' AND json_extract(p.items,'$[0].id')=? AND json_array_length(p.items)=1 AND " + blockedSQL + " ORDER BY p.created_at DESC,p.id LIMIT 60", artist, viewer, viewer);
      return { messages: rows };
    }
    if (path === '/api/pulse/wall') {
      if (method === 'GET') {
        const row = await db.get('SELECT u.handle,p.items FROM users u LEFT JOIN vinyl_walls p ON p.user_id=u.id WHERE u.handle=? AND u.suspended=0 AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=u.id) OR (b.blocked_id=? AND b.user_id=u.id))', url.searchParams.get('handle'), viewer, viewer);
        if (!row) fail(404, 'Wall unavailable.');
        return { items: JSON.parse(row.items || '[]') };
      }
      if (method === 'PUT') {
        requireUser(user);
        rate('wall:' + viewer, 60, 60000);
        if (!Array.isArray(body.items) || body.items.length > 12) fail(400, 'Display up to 12 records.');
        const items = body.items.map(record);
        if (new Set(items.map(i => i.id)).size !== items.length) fail(400, 'Choose distinct records.');
        await db.run('INSERT INTO vinyl_walls(user_id,items) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET items=excluded.items', viewer, JSON.stringify(items));
        return { items };
      }
    }
    if (path === '/api/pulse/playing') {
      requireUser(user);
      if (method === 'PUT') {
        rate('playing:' + viewer, 30, 60000);
        const item = record(body.item);
        await db.run('DELETE FROM playing WHERE expires<=?', Date.now());
        await db.run('INSERT INTO playing(user_id,item,expires) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET item=excluded.item,expires=excluded.expires', viewer, JSON.stringify(item), Date.now() + 900000);
        return { ok: true };
      }
      if (method === 'DELETE') {
        await db.run('DELETE FROM playing WHERE user_id=?', viewer);
        return { ok: true };
      }
      if (method === 'GET') {
        const rows = await db.all('SELECT u.id,u.handle,u.name,u.is_bot,p.item,p.expires FROM playing p JOIN users u ON p.user_id=u.id WHERE u.suspended=0 AND p.expires>? AND (p.user_id=? OR EXISTS(SELECT 1 FROM follows WHERE follower_id=? AND followed_id=p.user_id)) AND ' + blockedSQL + ' ORDER BY (p.user_id=?) DESC,p.expires DESC LIMIT 50', Date.now(), viewer, viewer, viewer, viewer, viewer);
        return { listeners: rows.map(row => ({ user: profile(row), item: JSON.parse(row.item), expires: row.expires })) };
      }
    }
    fail(404, 'Unknown page.');
  };
}
