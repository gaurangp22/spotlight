import { albums } from './duel-albums.mjs';
import { fail } from './security.mjs';

export const DAY = 86400000;
// Round robin. Every album appears once per round and every pair once per cycle.
const rotation = [];
const order = [...albums];
for (let round = 1; round < albums.length; round++) {
  for (let i = 0; i < order.length / 2; i++) {
    rotation.push([order[i], order[order.length - 1 - i]]);
  }
  order.splice(1, 0, order.pop());
}
const epoch = Date.UTC(2026, 11, 18) / DAY;
export function pair(day) {
  const slot = (day - epoch) % rotation.length;
  return rotation[(slot + rotation.length) % rotation.length];
}

export async function duel(db, user, vote, now = Date.now()) {
  const day = Math.floor(now / DAY);
  const items = pair(day);
  if (vote !== undefined) {
    if (vote?.day !== day) fail(409, 'A new duel has started. Refresh to see it.');
    if (!items.some(item => item.id === vote.albumId)) fail(400, 'Pick one of today’s albums.');
    await db.run(`INSERT INTO duel_votes(day, user_id, album_id) VALUES(?,?,?)
      ON CONFLICT(day,user_id) DO UPDATE SET album_id=excluded.album_id`, day, user.id, vote.albumId);
  }

  const [rows, history] = await Promise.all([
    db.all(`SELECT album_id, COUNT(*) AS votes, MAX(v.user_id=?) AS mine
      FROM duel_votes v JOIN users u ON u.id=v.user_id
      WHERE day=? AND u.suspended=0 GROUP BY album_id`, user?.id ?? null, day),
    user ? db.all('SELECT day FROM duel_votes WHERE user_id=? AND day<=? ORDER BY day DESC LIMIT 1000', user.id, day) : [],
  ]);
  const pick = rows.find(row => row.mine)?.album_id ?? null;
  const counts = items.map(item => rows.find(row => row.album_id === item.id)?.votes ?? 0);
  let streak = 0;
  if (user) {
    const last = pick ? day : day - 1;
    for (const entry of history) {
      if (entry.day !== last - streak) break;
      streak++;
    }
  }
  return { day, items, counts, pick, streak, remaining: (day + 1) * DAY - now };
}
