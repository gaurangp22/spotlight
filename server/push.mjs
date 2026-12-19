import { randomUUID } from 'node:crypto';

// Durable jobs survive restarts; delivery never blocks a social write. Payloads omit private text.
export function pushService({ db, fetcher, getPost }) {
  const configured = () => process.env.PUSH_ENABLED === '1';
  let working = false, closed = false, timer = null, delay = 5000;
  function schedule(ms) {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      flush().then((processed) => {
        delay = processed ? 5000 : Math.min(60000, delay * 2);
        schedule(delay);
      }, () => {
        delay = Math.min(60000, delay * 2);
        schedule(delay);
      });
    }, ms);
    timer.unref?.();
  }
  async function enqueue(userId, actorId, kind, postId = null, conversationId = null, { skipBlockCheck = false } = {}) {
    if (!configured() || userId === actorId) return;
    if (!skipBlockCheck && await db.get('SELECT 1 FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', userId, actorId, actorId, userId)) return;
    const now = Date.now();
    const tokens = await db.all('SELECT t.token FROM push_tokens t JOIN users u ON u.id=t.user_id JOIN sessions s ON s.token_hash=t.session_hash WHERE t.user_id=? AND u.push_enabled=1 AND u.suspended=0 AND s.expires_at>?', userId, now);
    if (tokens.length) {
      await db.batch(tokens.map((t) => ({ sql: 'INSERT INTO push_jobs (id,user_id,actor_id,post_id,conversation_id,token,kind,due_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)', args: [randomUUID(), userId, actorId, postId, conversationId, t.token, kind, now, now] })));
      delay = 5000;
      schedule(1000);
    }
  }
  async function enqueueMany(userIds, actorId, kind, postId = null, conversationId = null) {
    if (!configured()) return;
    const targets = [...new Set(userIds.filter((id) => id && id !== actorId))];
    if (!targets.length) return;
    const now = Date.now();
    const tokens = await db.all(`SELECT t.user_id, t.token FROM push_tokens t JOIN users u ON u.id=t.user_id JOIN sessions s ON s.token_hash=t.session_hash
      WHERE t.user_id IN (SELECT value FROM json_each(?)) AND u.push_enabled=1 AND u.suspended=0 AND s.expires_at>?
      AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=t.user_id AND b.blocked_id=?) OR (b.blocked_id=t.user_id AND b.user_id=?))`,
      JSON.stringify(targets), now, actorId, actorId);
    if (tokens.length) {
      await db.batch(tokens.map((t) => ({ sql: 'INSERT INTO push_jobs (id,user_id,actor_id,post_id,conversation_id,token,kind,due_at,created_at) VALUES (?,?,?,?,?,?,?,?,?)', args: [randomUUID(), t.user_id, actorId, postId, conversationId, t.token, kind, now, now] })));
      delay = 5000;
      schedule(1000);
    }
  }
  async function eligible(job) {
    const valid = await db.get(`SELECT 1 FROM push_tokens t JOIN users u ON u.id=t.user_id JOIN sessions s ON s.token_hash=t.session_hash WHERE t.token=? AND t.user_id=? AND u.push_enabled=1 AND u.suspended=0 AND s.expires_at>? AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.user_id=? AND b.blocked_id=?) OR (b.user_id=? AND b.blocked_id=?))`, job.token, job.user_id, Date.now(), job.user_id, job.actor_id, job.actor_id, job.user_id);
    if (!valid) return false;
    if (job.post_id) { try { await getPost(job.post_id, job.user_id); } catch { return false; } }
    if (job.conversation_id && !await db.get(`SELECT 1 FROM conversation_members m WHERE m.conversation_id=? AND m.user_id=? AND NOT EXISTS(SELECT 1 FROM conversation_members x JOIN blocks b ON ((b.user_id=? AND b.blocked_id=x.user_id) OR (b.blocked_id=? AND b.user_id=x.user_id)) WHERE x.conversation_id=m.conversation_id)`, job.conversation_id, job.user_id, job.user_id, job.user_id)) return false;
    return true;
  }
  async function call(path, body) {
    const res = await fetcher(`https://exp.host/--/api/v2/push/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${process.env.EXPO_ACCESS_TOKEN}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('Push unavailable'); return res.json();
  }
  const retryStmt = (job) => ({ sql: 'UPDATE push_jobs SET attempts=attempts+1,due_at=? WHERE id=?', args: [Date.now() + Math.min(3600000, 30000 * 2 ** job.attempts), job.id] });
  async function flush() {
    if (working || !configured()) return 0; working = true;
    try {
      const now = Date.now();
      const jobs = await db.all('SELECT * FROM push_jobs WHERE due_at<=? ORDER BY due_at LIMIT 100', now);
      if (!jobs.length) return 0;
      const dropIds = [], toSend = [], toCheck = [];
      for (const job of jobs) {
        if (job.attempts >= 5 || now - job.created_at > 86400000 || !await eligible(job)) dropIds.push(job.id);
        else if (job.ticket) toCheck.push(job);
        else toSend.push(job);
      }
      const writes = dropIds.map((id) => ({ sql: 'DELETE FROM push_jobs WHERE id=?', args: [id] }));
      if (toSend.length) {
        try {
          const payload = toSend.map((job) => ({ to: job.token, sound: 'default', title: 'Riffs', body: job.kind === 'message' ? 'You have a new message.' : 'There’s new activity on Riffs.', data: job.conversation_id ? { conversationId: job.conversation_id } : { postId: job.post_id }, ttl: 3600 }));
          const results = (await call('send', payload)).data || [];
          const badTokens = new Set();
          toSend.forEach((job, index) => {
            const result = results[index];
            if (result?.details?.error === 'DeviceNotRegistered') { badTokens.add(job.token); return; }
            if (result?.status === 'ok' && result.id) writes.push({ sql: 'UPDATE push_jobs SET ticket=?,due_at=?,attempts=0 WHERE id=?', args: [result.id, Date.now() + 900000, job.id] });
            else writes.push(retryStmt(job));
          });
          for (const token of badTokens) writes.push({ sql: 'DELETE FROM push_tokens WHERE token=?', args: [token] });
        } catch {
          for (const job of toSend) writes.push(retryStmt(job));
        }
      }
      if (toCheck.length) {
        try {
          const receipts = (await call('getReceipts', { ids: toCheck.map((j) => j.ticket) })).data || {};
          const badTokens = new Set();
          for (const job of toCheck) {
            const result = receipts[job.ticket];
            if (result?.details?.error === 'DeviceNotRegistered') { badTokens.add(job.token); continue; }
            if (result?.status === 'ok') writes.push({ sql: 'DELETE FROM push_jobs WHERE id=?', args: [job.id] });
            else writes.push(retryStmt(job));
          }
          for (const token of badTokens) writes.push({ sql: 'DELETE FROM push_tokens WHERE token=?', args: [token] });
        } catch {
          for (const job of toCheck) writes.push(retryStmt(job));
        }
      }
      if (writes.length) await db.batch(writes);
      return jobs.length;
    } finally { working = false; }
  }
  schedule(5000);
  return { configured, enqueue, enqueueMany, flush, close: () => { closed = true; clearTimeout(timer); } };
}
