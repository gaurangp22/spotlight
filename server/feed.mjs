// The cursor belongs to the retrieval query. Reorder only within a retrieved page,
// so new interactions never move posts across the active pagination boundary.
export async function mixFeed(db, rows, viewer, weights, trending, time) {
  if (!rows.length) return [];
  const ids = JSON.stringify(rows.map(row => row.id));
  const since = days => new Date(time - days * 86400000).toISOString();
  const week = since(7), recent = since(2);
  const [discussion, history] = await Promise.all([
    db.all(`WITH candidates AS (SELECT value AS id FROM json_each(?)),
      activity AS (
        SELECT post_id,user_id,1 AS points FROM reactions WHERE post_id IN (SELECT id FROM candidates)
        UNION ALL SELECT post_id,user_id,2 FROM comments WHERE post_id IN (SELECT id FROM candidates)
      ), people AS (
        SELECT a.post_id,a.user_id,max(points) AS strength FROM activity a
        JOIN users u ON u.id=a.user_id JOIN posts p ON p.id=a.post_id
        WHERE u.suspended=0 AND u.is_bot=0 AND a.user_id<>p.user_id AND NOT EXISTS(
          SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=a.user_id) OR (b.blocked_id=? AND b.user_id=a.user_id))
        GROUP BY a.post_id,a.user_id)
      SELECT post_id,sum(strength) AS points FROM people GROUP BY post_id`, ids, viewer, viewer),
    viewer && !trending ? db.all(`WITH actions AS (
        SELECT post_id,1 AS w,created_at AS at FROM post_engagements WHERE user_id=? AND kind='open'
        UNION ALL SELECT post_id,2,created_at FROM post_engagements WHERE user_id=? AND kind='like'
        UNION ALL SELECT post_id,3,created_at FROM saved_posts WHERE user_id=?
        UNION ALL SELECT post_id,2,created_at FROM comments WHERE user_id=?
        UNION ALL SELECT post_id,1,created_at FROM poll_votes WHERE user_id=?
        UNION ALL SELECT post_id,CASE WHEN choice='more' THEN 6 ELSE -6 END,created_at FROM feed_feedback WHERE user_id=?)
      SELECT p.user_id,p.id,(SELECT json_group_array(json(value)) FROM json_each(p.items) WHERE key<5) AS picks,min(w) AS low,max(w) AS high,max(at) AS at
      FROM actions JOIN posts p ON p.id=post_id
      WHERE at>=? AND p.user_id<>? AND EXISTS(SELECT 1 FROM users u WHERE u.id=p.user_id AND u.suspended=0) AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=p.user_id) OR (b.blocked_id=? AND b.user_id=p.user_id)) AND (p.visibility='public' OR (p.visibility='followers' AND EXISTS(
        SELECT 1 FROM follows WHERE follower_id=? AND followed_id=p.user_id)))
      GROUP BY p.id ORDER BY max(at) DESC LIMIT 250`, viewer,viewer,viewer,viewer,viewer,viewer,since(30),viewer,viewer,viewer,viewer) : [],
  ]);
  const points = new Map(discussion.map(r => [r.post_id, r.points]));
  const creators = new Map(), topics = new Map(), seen = new Set(), boosted = new Set();
  const topic = i => ['song','artist','album'].includes(i.kind)
    ? 'music:' + (i.kind === 'artist' ? i.title : i.artist).toLowerCase() : i.kind + ':' + i.id;
  for (const row of history) {
    const w = (row.low < 0 ? row.low : row.high) * (row.at >= week ? 1 : 0.4);
    creators.set(row.user_id, (creators.get(row.user_id) || 0) + w);
    if (row.high === 6) boosted.add(row.id);
    if (row.at >= recent) seen.add(row.id);
    let picks;
    try { picks = JSON.parse(row.picks); } catch { continue; }
    for (const key of new Set(picks.slice(0,5).map(topic))) topics.set(key, (topics.get(key) || 0) + w);
  }
  const candidates = rows.map(row => {
    const picks = JSON.parse(row.items), first = picks[0];
    const artist = picks.find(i => weights.artists[(i.kind === 'artist' ? i.title : i.artist).toLowerCase()] > 0);
    const genre = picks.find(i => weights.genres[i.genre?.toLowerCase()] > 0);
    const related = picks.find(i => topics.get(topic(i)) > 0);
    const exact = picks.find(i => weights.items[i.id] > 0);
    const creator = creators.get(row.user_id) || 0;
    const popular = points.get(row.id) || 0;
    const hours = Math.max(0, (time - Date.parse(row.created_at)) / 3600000);
    const feedback = first ? topics.get(topic(first)) || 0 : 0;
    const interest = Math.max(-6, Math.min(3, creator * 0.55)) + Math.max(-6, Math.min(4, feedback * 0.8));
    const fresh = seen.has(row.id) && !boosted.has(row.id) ? -7 : 0;
    const momentum = Math.log2(1 + popular) / (1 + hours / 48);
    const score = trending ? momentum : row.rank_score + interest + fresh + Math.min(3, momentum) - (row.is_bot ? 2 : 0);
    const reason = trending ? 'Popular this week' : row.user_id === viewer ? 'Your post' :
      boosted.has(row.id) ? 'You asked for more like this' :
      weights.follows.includes(row.user_id) ? 'You follow @' + row.handle :
      exact ? 'More about ' + exact.title :
      artist ? 'From your artist mix' :
      genre ? 'More ' + genre.genre :
      creator > 0 ? 'You’ve interacted with @' + row.handle :
      related ? 'Similar to your recent picks' : popular ? 'Getting attention' : 'New to explore';
    return { row, reason, score, first };
  }).filter(c => !trending || c.score > 0);
  const result = [];
  while (candidates.length && result.length < 30) {
    const last = result.at(-1), previous = result.at(-2);
    let best = 0, max = -Infinity;
    candidates.forEach((candidate, i) => {
      const { row, score, first } = candidate;
      const penalty = (last?.user_id === row.user_id ? 5 : previous?.user_id === row.user_id ? 1.5 : 0)
        + (first && last?.lead === first.id ? 4 : first && last?.topic === topic(first) ? 2 : 0)
        + (row.kind === last?.kind && row.kind === previous?.kind ? 1 : 0);
      if (score - penalty > max) { best = i; max = score - penalty; }
    });
    const [chosen] = candidates.splice(best, 1);
    result.push({ ...chosen.row, reason: chosen.reason, feedback: boosted.has(chosen.row.id) ? 'more' : undefined, lead: chosen.first?.id, topic: chosen.first && topic(chosen.first) });
  }
  return result;
}
