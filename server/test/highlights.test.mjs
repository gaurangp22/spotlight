import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db.mjs';
import { createApi } from '../api.mjs';
import { questions } from '../trivia.mjs';

async function fixture(t, fetcher) {
  const db = await openDatabase({ file: ':memory:', url: '' });
  const server = createApi({ db, fetcher });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  const call = async (path, token, body, method = body ? 'POST' : 'GET', expected = 200) => {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    assert.equal(res.status, expected, data.error);
    return data;
  };
  const register = handle => call('/auth/register', null, { handle, name: handle, email: handle + '@example.test', password: 'test-pass-1234' }, 'POST', 201);
  return { call, register, db };
}

test('trivia is deterministic, with five distinct titles and four distinct options per song', () => {
  for (let day = 20700; day < 21065; day++) {
    const round = questions(day);
    assert.equal(new Set(round.map(q => q.title)).size, 5);
    for (const q of round) {
      assert.equal(new Set(q.choices).size, 4);
      assert.ok(q.correct >= 0 && q.correct < 4);
    }
  }
  assert.deepEqual(questions(20000), questions(20000));
});

test('daily trivia hides answers, validates submissions and keeps one signed-in score', async t => {
  const { call, register, db } = await fixture(t);
  const { token } = await register('quizzer');
  const round = await call('/trivia', token);
  const { day } = round;
  assert.equal(round.questions.length, 5);
  assert.equal(round.questions[0].correct, undefined);
  assert.equal(round.questions[0].artwork, undefined);
  const picks = questions(day).map(q => q.correct);
  await call('/trivia', token, { day: day - 1, picks }, 'POST', 409);
  await call('/trivia', token, { day, picks: [3,1,5,2,3] }, 'POST', 400);
  await call('/trivia', null, { day, picks });
  assert.equal((await call('/trivia', token)).picks, null);
  await call('/trivia', token, { day, picks });
  const replay = await call('/trivia', token, { day, picks: picks.map(n => (n + 1) % 4) });
  assert.deepEqual(replay.picks, picks);
  assert.equal((await call('/people/quizzer')).user.perfectRounds, 1);
  await db.run("DELETE FROM users WHERE handle='quizzer'");
  assert.equal((await db.all('SELECT * FROM trivia_scores')).length, 0);
});

test('review edits preserve rank and pins require public ownership and disappear on privacy change', async t => {
  const { call, register } = await fixture(t);
  const { token } = await register('listener');
  const other = (await register('reader')).token;
  const item = { id: 'song-1', title: 'Let Down', artist: 'Radiohead', kind: 'song' };
  const body = { item, visibility: 'public', tier: 2, review: 'A'.repeat(10000) };
  const { rating } = await call('/ratings', token, body, 'POST', 201);
  const { postId } = rating;
  await call('/me/pin', other, { postId }, 'PUT', 400);
  await call('/me/pin', token, { postId }, 'PUT');
  await call('/me/review', other, { postId, review: 'Wrong' }, 'PATCH', 404);
  await call('/me/review', token, { postId, review: 'Y'.repeat(10001) }, 'PATCH', 400);
  await call('/me/review', token, { postId, review: 'Updated' }, 'PATCH');
  const profile = await call('/people/listener');
  assert.equal(profile.user.pinnedId, postId);
  assert.equal(profile.ratings[0].review, 'Updated');
  assert.equal(profile.ratings[0].score, rating.score);
  await call('/ratings', token, { ...body, visibility: 'private' });
  assert.equal((await call('/people/listener')).user.pinnedId, undefined);
  await call('/me/pin', token, { postId }, 'PUT', 400);
  await call('/ratings', token, body);
  assert.equal((await call('/me', token)).user.pinnedId, undefined);
});

const record = { id: 'song-1', title: 'Let Down', kind: 'song', artist: 'Radiohead' };

test('playing is opt-in, scoped to followers, replaceable, revocable and time limited', async t => {
  const { call, register, db } = await fixture(t);
  const a = (await register('hosted')).token, b = (await register('friend')).token;
  const path = '/pulse/playing';
  await call(path, null, undefined, 'GET', 401);
  await call(path, a, { item: record }, 'PUT');
  assert.equal((await call(path, b)).listeners.length, 0);
  await call('/people/hosted/follow', b, {}, 'PUT');
  assert.equal((await call(path, b)).listeners[0].item.title, record.title);
  await call(path, a, { item: { ...record, id: 'song-2' } }, 'PUT');
  assert.equal((await call(path, b)).listeners.length, 1);
  await call(path, a, {}, 'DELETE');
  assert.equal((await call(path, b)).listeners.length, 0);
  await call(path, a, { item: record }, 'PUT');
  await db.run('UPDATE playing SET expires=0');
  assert.equal((await call(path, a)).listeners.length, 0);
  assert.equal((await db.all('SELECT * FROM listening_history')).length, 0);
});

test('artist rooms and walls respect blocks, suspension and deletion', async t => {
  const { call, register, db } = await fixture(t);
  const a = (await register('collector')).token, b = (await register('reader')).token;
  const wall = '/pulse/wall', room = '/pulse/room?artist=artist-1';
  const artist = { ...record, kind: 'artist', id: 'artist-1', title: 'Radiohead' };
  await call(wall, a, { items: [record, record] }, 'PUT', 400);
  await call(wall, a, { items: [artist] }, 'PUT', 400);
  await call(wall, a, { items: Array(13).fill(record) }, 'PUT', 400);
  await call(wall, a, { items: [record] }, 'PUT');
  assert.deepEqual((await call(wall + '?handle=collector')).items, [record]);
  for (const visibility of ['public','private','followers']) await call('/posts', a, { kind:'take', title: visibility, items: [artist], visibility }, 'POST', 201);
  assert.deepEqual((await call(room)).messages.map(m => m.title), ['public']);
  await call('/people/collector/block', b, {}, 'PUT');
  assert.equal((await call(room, b)).messages.length, 0);
  await call(wall + '?handle=collector', b, undefined, 'GET', 404);
  await db.run("UPDATE users SET suspended=1 WHERE handle='collector'");
  assert.equal((await call(room)).messages.length, 0);
  await call(wall + '?handle=collector', null, undefined, 'GET', 404);
  await db.run("DELETE FROM users WHERE handle='collector'");
  assert.equal((await db.all('SELECT * FROM vinyl_walls')).length, 0);
});

test('track favourites survive album scoring and games have their own rating ladder', async t => {
  const { call, register } = await fixture(t);
  const a = (await register('player')).token;
  const { post } = await call('/posts', a, { title:'Best songs', visibility:'public', album:{ ...record, id:'album-1', kind:'album' }, items:[{ ...record, score:9, favourite:true },{ ...record, id:'song-2', score:8 }] }, 'POST', 201);
  assert.equal(post.items[0].favourite, true);
  for (const kind of ['game','show','book','movie','podcast']) {
    const { rating } = await call('/ratings', a, { item: { ...record, id:kind+'-1', kind }, tier:2, visibility:'public' }, 'POST', 201);
    assert.equal(rating.category, kind);
  }
});

test('news coalesces lookups and accepts only stories from the publisher', async t => {
  let calls = 0;
  const { call } = await fixture(t, async () => {
    calls++;
    const story = host => '<item><title>Music &amp; film</title><pubDate>Sat, 19 Dec 2026 00:00:00 GMT</pubDate><link>https://' + host + '/story/test/</link></item>';
    return new Response(story('pitchfork.com') + story('pitchfork.com.invalid'));
  });
  const result = await Promise.all([call('/pulse/news'), call('/pulse/news')]);
  assert.equal(calls, 1);
  assert.equal(result[0].stories.length, 1);
  assert.equal(result[1].stories[0].title, 'Music & film');
});

test('fan badges count only public loved music, even on mixed profiles', async t => {
  const { register, call } = await fixture(t);
  const { token } = await register('fanatic');
  const rate = (id, kind, visibility) => call('/ratings', token, { item: { ...record, kind, id }, tier: 2, visibility }, 'POST', 201);
  await rate('song-1', 'song', 'public');
  await rate('song-2', 'song', 'public');
  await rate('song-3', 'song', 'private');
  await rate('movie-4', 'movie', 'public');
  assert.equal((await call('/people/fanatic')).user.fandom, undefined);
  await rate('album-5', 'album', 'public');
  assert.deepEqual((await call('/people/fanatic')).user.fandom, { artist: 'Radiohead', count: 3 });
});

test('Daily Drop stays stable across devices, saves once, and contributes to the daily three', async t => {
  const { call, db, register } = await fixture(t, async () => Response.json({}));
  const { token } = await register('dropfan');
  await call('/drops', null, null, 'GET', 401);
  const [a,b] = await Promise.all([call('/drops', token),call('/drops', token)]);
  assert.deepEqual(a.picks, b.picks);
  assert.equal(new Set(a.picks.map(i => i.artist)).size, 3);
  const save = { id: a.picks[0].id, day: a.day, choice: 'save' };
  await call('/drops', token, { ...save, day: a.day - 1 }, 'POST', 409);
  await call('/drops', token, { ...save, id: 'wrong' }, 'POST', 400);
  await Promise.all([call('/drops', token, save), call('/drops', token, save)]);
  for (const track of a.picks.slice(1)) await call('/drops', token, { ...save, id: track.id, choice: 'pass' });
  await call('/drops', token, { ...save, id: a.picks[1].id });
  assert.deepEqual((await db.all('SELECT item_id FROM saved_items')).map(i => i.item_id), [save.id]);
  const duel = await call('/duel', token);
  await call('/duel', token, { day: duel.day, albumId: duel.items[0].id });
  await call('/trivia', token, { day: a.day, picks: [0,0,0,0,0] });
  const status = await call('/today', token);
  assert.equal(status.heard, 3);
  assert.equal(status.week.at(-1), 3);
  assert.equal((await call('/today')).week.at(-1), 0);
  await db.run("DELETE FROM users WHERE handle='dropfan'");
  assert.equal((await db.all('SELECT * FROM drop_choices')).length, 0);
});

test('feedback is private, reversible and only filters For you', async t => {
  const { call, register } = await fixture(t, async () => Response.json({}));
  const a = (await register('readera')).token, b = (await register('posterb')).token;
  const publish = async visibility => (await call('/posts', b, { visibility, title:'Take', kind:'take', items:[record] }, 'POST', 201)).post.id;
  const postId = await publish('public'), hidden = await publish('private');
  const tune = (token, id, choice, status=200) => call('/feed/feedback', token, { postId:id, choice }, 'PUT', status);
  await tune(a, hidden, 'more', 404);
  await tune(b, postId, 'less', 400);
  await tune(a, postId, 'unknown', 400);
  await call('/people/posterb/follow', a, {}, 'PUT');
  await tune(a, postId, 'less');
  assert.equal((await call('/feed',a)).posts.length, 0);
  assert.equal((await call('/feed?mode=following',a)).posts.length, 1);
  assert.equal((await call('/feed')).posts.length, 1);
  await tune(a, postId, 'more');
  assert.equal((await call('/feed', a)).posts[0].feedback,'more');
  assert.equal((await call('/feed', b)).posts[0].feedback,undefined);
  await call('/feed/feedback', a, { all:true }, 'DELETE');
  assert.equal((await call('/feed', a)).posts[0].feedback,undefined);
});

test('fresh feed rotates creators, downranks recently opened posts and excludes blocked trends', async t => {
  const { call, register, db } = await fixture(t, async () => Response.json({}));
  const a = await register('reader'), b = await register('poster'), c = await register('writer');
  const publish = async (token, title) => (await call('/posts', token, { title, kind:'take', visibility:'public' }, 'POST', 201)).post.id;
  const old = await publish(c.token,'Other voice');
  await db.run("UPDATE posts SET created_at=? WHERE id=?",new Date(Date.now()-3600000).toISOString(),old);
  await publish(b.token,'One');
  await publish(b.token,'Two');
  const mix = (await call('/feed',a.token)).posts;
  assert.equal(mix[1].id,old);
  await call('/posts/'+mix[0].id+'/open',a.token,{});
  assert.notEqual((await call('/feed',a.token)).posts[0].id,mix[0].id);
  await db.run('INSERT INTO reactions VALUES(?,?)',b.user.id,old);
  assert.deepEqual((await call('/feed?mode=hot',a.token)).posts.map(p=>p.id),[old]);
  await call('/people/writer/block', a.token, {}, 'PUT');
  assert.equal((await call('/feed?mode=hot',a.token)).posts.length,0);
});

test('rating imports are private, ordered, atomic and safe to repeat', async t => {
  const { register, call } = await fixture(t);
  const { token } = await register('mover');
  const row = (id,score) => ({ item: { ...record, id }, score, review:'Private notes' });
  const rows = [row('s1',8), row('s2',9), row('s1',8), row('s3',3)];
  await call('/ratings/import',token,{rows:[...rows,row('bad',11)]},'POST',400);
  assert.deepEqual(await call('/ratings/import',token,{rows}),{ imported:3, skipped:1 });
  assert.equal((await call('/ratings/import',token,{rows})).imported,0);
  assert.equal((await call('/people/mover')).ratings.length,0);
  const mine = (await call('/people/mover',token)).ratings;
  assert.deepEqual(mine.map(r=>r.item.id),['s2','s1','s3']);
  assert.ok(mine.every(r => r.visibility === 'private' && r.review === 'Private notes'));
});

test('invite challenges grade opt-in guesses, honor blocks and reset after edits', async t => {
  const {call, db, register} = await fixture(t, async () => Response.json({}));
  const a = await register('hosted'), b = await register('player');
  const items = Array.from({length:5}, (_,i) => ({...record,id:'song-'+i,title:'Song '+i}));
  const payload = {title:'Top Five', kind:'ranking', items, visibility:'public'};
  const {post} = await call('/posts',a.token,payload,'POST',201);
  assert.equal((await call('/invites/hosted')).challenge.id, post.id);
  await db.run("INSERT INTO follows SELECT b.id,a.id FROM users a,users b WHERE a.handle='hosted' AND b.handle='player'");
  assert.deepEqual((await call('/today')).challenges,[]);
  assert.equal((await call('/today',b.token)).challenges[0].id,post.id);
  const path = '/challenges/'+post.id;
  const order = items.map(item => item.id), body = {order,edition:JSON.stringify(order),publish:true};
  await call(path,null,body,'POST',401);
  await call(path,a.token,body,'POST',400);
  await call(path,b.token,{...body,publish:false},'POST',400);
  await call(path,b.token,{...body,order:Array(5).fill(order[0])},'POST',400);
  await call(path,b.token,{...body,edition:'old'},'POST',409);
  assert.deepEqual((await call(path)).rows,[]);
  assert.equal((await call(path,b.token,{...body,order:[...order].reverse()})).mine,1);
  assert.equal((await call(path,b.token,body)).mine,5);
  assert.equal((await call(path,b.token,{...body,order:[...order].reverse()})).mine,5);
  assert.equal((await call(path)).rows[0].score,5);
  assert.equal((await call('/today',a.token)).challenges[0].players,1);
  assert.deepEqual((await call('/today',b.token)).challenges,[]);
  await db.run("INSERT INTO blocks SELECT a.id,b.id FROM users a,users b WHERE a.handle='hosted' AND b.handle='player'");
  assert.deepEqual((await call(path)).rows,[]);
  assert.deepEqual((await call('/today',a.token)).challenges,[]);
  await call('/invites/hosted',b.token,null,'GET',404);
  await db.run('DELETE FROM blocks');
  await db.run("UPDATE users SET suspended=1 WHERE handle='player'");
  assert.deepEqual((await call(path)).rows,[]);
  await db.run("UPDATE users SET suspended=0 WHERE handle='player'");
  await call(path,b.token,null,'DELETE');
  assert.deepEqual((await call(path)).rows,[]);
  await call(path,b.token,body);
  await call('/posts/'+post.id,a.token,{...payload,items:[...items].reverse()},'PUT');
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM challenge_scores')).n,0);
  await call(path,b.token,{...body,edition:JSON.stringify([...order].reverse())});
  await call('/posts/'+post.id,a.token,{...payload,visibility:'private'},'PUT');
  assert.equal((await call('/invites/hosted')).challenge,null);
  assert.deepEqual((await call('/today',b.token)).challenges,[]);
  assert.deepEqual((await call('/today',a.token)).challenges,[]);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM challenge_scores')).n,0);
});
