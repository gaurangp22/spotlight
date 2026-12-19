import { fail } from './security.mjs';

// Opt-in, casual play. A ranking is public, so guesses are never proof of skill.
// Store only the score and the ordered pick IDs for this edition, never the guessed order.
export async function board({ db, getPost, id, user, method, body }) {
  const viewer = user?.id || '';
  if (method !== 'GET' && !user) fail(401, 'Sign in to join the board.');
  if (method === 'DELETE') {
    await db.run('DELETE FROM challenge_scores WHERE post_id=? AND user_id=?', id, viewer);
    return { ok: true };
  }
  const post = await getPost(id, viewer);
  const picks = JSON.parse(post.items).slice(0, 5).map(item => item.id);
  if (post.kind !== 'ranking' || post.visibility !== 'public' || picks.length !== 5) fail(404, 'This challenge is unavailable.');
  const edition = JSON.stringify(picks);
  if (method === 'POST') {
    if (viewer === post.user_id) fail(400, 'Play a friend’s ranking to join the board.');
    const order = body.order;
    if (body.publish !== true || !Array.isArray(order) || order.length !== 5 || new Set(order).size !== 5 ||
        !order.every(itemId => picks.includes(itemId))) fail(400, 'Confirm your five guesses before publishing.');
    if (body.edition !== edition) fail(409, 'The ranking changed. Play the updated challenge.');
    const score = order.filter((itemId, i) => picks[i] === itemId).length;
    await db.run(`INSERT INTO challenge_scores(post_id,user_id,edition,score,played_at) VALUES(?,?,?,?,?)
      ON CONFLICT(post_id,user_id) DO UPDATE SET edition=excluded.edition,score=excluded.score,played_at=excluded.played_at
      WHERE edition<>excluded.edition OR score<excluded.score`, id,viewer,edition,score,new Date().toISOString());
  }
  const rows = await db.all(`SELECT u.handle,u.name,s.score,s.user_id=? AS mine
    FROM challenge_scores s JOIN users u ON u.id=s.user_id
    WHERE s.post_id=? AND s.edition=? AND u.suspended=0 AND u.is_bot=0
    AND NOT EXISTS(SELECT 1 FROM blocks b WHERE
      (b.user_id IN (?,?) AND b.blocked_id=s.user_id) OR (b.blocked_id IN (?,?) AND b.user_id=s.user_id))
    ORDER BY s.score DESC,s.played_at,s.user_id LIMIT 10`,viewer,id,edition,viewer,post.user_id,viewer,post.user_id);
  const own = user && await db.get('SELECT score FROM challenge_scores WHERE post_id=? AND user_id=? AND edition=?',id,viewer,edition);
  return { rows, mine: own?.score ?? null };
}
