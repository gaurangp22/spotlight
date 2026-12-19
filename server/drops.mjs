import { readFileSync } from 'node:fs';
import { DAY } from './duel.mjs';
import { fail } from './security.mjs';

const pool = Object.values(JSON.parse(readFileSync(new URL('./demo/catalog.json', import.meta.url))).artists).flat();
const trackKey = t => (t.artist + '|' + t.title.split(' (')[0]).toLowerCase().trim();

export async function today(db, user, now = Date.now()) {
  const day = Math.floor(now / DAY);
  const [activity, status, challenges] = user ? await Promise.all([
    db.all(`SELECT day, sum(points) AS points FROM (
      SELECT day,1 points FROM duel_votes WHERE user_id=? AND day>=?
      UNION ALL SELECT day,1 FROM trivia_scores WHERE user_id=? AND day>=?
      UNION ALL SELECT day,1 FROM drop_choices WHERE user_id=? AND day>=? GROUP BY day HAVING COUNT(*)=3
    ) GROUP BY day`, user.id, day - 6, user.id, day - 6, user.id, day - 6),
    db.get(`SELECT
      (SELECT score FROM trivia_scores WHERE user_id=? AND day=?) AS score,
      (SELECT COUNT(*) FROM drop_choices WHERE user_id=? AND day=?) AS heard,
      EXISTS(SELECT 1 FROM duel_votes WHERE user_id=? AND day=?) AS voted`, user.id, day, user.id, day, user.id, day),
    // Only public activity. Never infer a play from someone opening a link.
    db.all(`WITH circle AS (
      SELECT p.id,p.title,u.handle,p.created_at, p.user_id
      FROM follows f JOIN users u ON u.id=f.followed_id JOIN posts p ON p.user_id=u.id
      WHERE f.follower_id=? AND u.suspended=0 AND p.visibility='public' AND p.kind='ranking'
        AND json_array_length(p.items)>=5 AND p.created_at>=?
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE (user_id=u.id AND blocked_id=?) OR (blocked_id=u.id AND user_id=?))
        AND NOT EXISTS (SELECT 1 FROM challenge_scores WHERE post_id=p.id AND user_id=?)
      ORDER BY p.created_at DESC LIMIT 4
    ), scores AS (
      SELECT p.id,p.title,COUNT(*) AS players,MAX(s.played_at) AS recent
      FROM posts p JOIN challenge_scores s ON s.post_id=p.id JOIN users u ON u.id=s.user_id
      WHERE p.user_id=? AND p.visibility='public' AND u.suspended=0 AND u.is_bot=0
        AND NOT EXISTS (SELECT 1 FROM blocks WHERE (user_id=u.id AND blocked_id=?) OR (blocked_id=u.id AND user_id=?))
      GROUP BY p.id HAVING MAX(s.played_at)>=? ORDER BY recent DESC LIMIT 1
    )
    SELECT id,title,NULL AS handle,players FROM scores
    UNION ALL SELECT id,title,handle,NULL FROM circle`,
    user.id, new Date(now - 14 * DAY).toISOString(), user.id, user.id, user.id,
    user.id, user.id, user.id, new Date(now - 7 * DAY).toISOString()),
  ]) : [[], { score: null, heard: 0, voted: 0 }, []];
  return { ...status, challenges, day, remaining: (day + 1) * DAY - now,
    week: Array.from({ length: 7 }, (_, i) => activity.find(a => a.day === day - 6 + i)?.points || 0) };
}

async function select(db, userId, day, taste, validateItem, country) {
  let recTimer;
  const recTimeout = new Promise(resolve => { recTimer = setTimeout(() => resolve(null), 4500); recTimer.unref?.(); });
  const [past, library, suggestions, favourites] = await Promise.all([
    db.all('SELECT picks FROM daily_drops WHERE user_id=? AND day>=? ORDER BY day DESC', userId, day-21),
    db.all("SELECT item FROM ratings WHERE user_id=? AND category='song' UNION ALL SELECT item FROM saved_items WHERE user_id=?", userId, userId),
    Promise.race([taste.recommendations(userId, 'song', country).catch(() => null), recTimeout]).finally(() => clearTimeout(recTimer)),
    db.get('SELECT favorite_artists FROM users WHERE id=?', userId),
  ]);
  const known = new Set([...past.flatMap(r => JSON.parse(r.picks)), ...library.map(r => JSON.parse(r.item))].map(trackKey));
  const result = [], artists = new Set(), ids = new Set();
  function add(track, fallback = false) {
    if (result.length >= 3 || ids.has(track.id) || artists.has(track.artist) || (!fallback && known.has(trackKey(track)))) return;
    let item;
    try { item = validateItem(track); } catch { return; }
    if (item.kind !== 'song' || !item.externalUrl) return;
    artists.add(item.artist); ids.add(item.id);
    const reason = track.reason && !track.reason.startsWith('Loved by') ? track.reason : 'A discovery pick';
    result.push({ ...item, reason });
  }
  // Reserve one wildcard even for people with a very consistent listening history.
  for (const track of suggestions?.items || []) {
    if (result.length === 2) break;
    add(track);
  }
  const start = [...userId].reduce((n, ch) => n + ch.charCodeAt(0), day * 17) % pool.length;
  const shuffled = pool.map((_, i) => pool[(start + i * 47) % pool.length]);
  const seeds = new Set(JSON.parse(favourites?.favorite_artists || '[]').map(a => a.title.toLowerCase()));
  for (const track of shuffled) {
    if (result.length === 2) break;
    if (seeds.has(track.artist.toLowerCase())) add({ ...track, reason: 'From your favourite artists' });
  }
  // Try a genuinely unfamiliar artist before falling back to the rest of the catalog.
  for (const track of shuffled) if (!seeds.has(track.artist.toLowerCase())) add(track);
  for (const track of shuffled) add(track);
  for (const track of shuffled) add({ ...track, reason: 'Back in rotation' }, true);
  if (result.length !== 3) fail(503, 'Could not put together your picks. Try again later.');
  return result;
}

export async function drops({ db, user, taste, validateItem, country, body, now = Date.now() }) {
  const day = Math.floor(now / DAY), id = user.id;
  const read = () => db.get('SELECT picks FROM daily_drops WHERE user_id=? AND day=?', id, day);
  let row = await read();
  if (!row && !body) {
    const picks = await select(db, id, day, taste, validateItem, country);
    await db.batch([
      { sql: 'DELETE FROM daily_drops WHERE user_id=? AND day<?', args: [id, day-21] },
      { sql: 'INSERT OR IGNORE INTO daily_drops VALUES(?,?,?)', args: [id, day, JSON.stringify(picks)] },
    ]);
    row = await read();
  }
  if (!row || (body && body.day !== day)) fail(409, 'New picks are ready. Refresh your drop.');
  const picks = JSON.parse(row.picks);
  if (body) {
    const item = picks.find(t => t.id === body.id);
    if (!item || !['pass', 'save'].includes(body.choice)) fail(400, 'Choose a track from today’s drop.');
    const actions = [{ sql: 'INSERT OR IGNORE INTO drop_choices VALUES(?,?,?,?)', args: [id,day,item.id,body.choice] }];
    if (body.choice === 'save') actions.push({
      sql: "INSERT OR IGNORE INTO saved_items SELECT ?,?,?,? WHERE changes()=1",
      args: [id, item.id, JSON.stringify(validateItem(item)), new Date(now).toISOString()],
    });
    await db.batch(actions);
    taste.invalidate(id);
  }
  const choices = await db.all('SELECT track_id,choice FROM drop_choices WHERE user_id=? AND day=?', id,day);
  return { day, picks, choices: Object.fromEntries(choices.map(r => [r.track_id,r.choice])) };
}
