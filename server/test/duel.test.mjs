import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, duel, pair } from '../duel.mjs';
import { albums } from '../duel-albums.mjs';
import { openDatabase } from '../db.mjs';
import { validateItem } from '../api.mjs';

test('duels cycle through distinct pairs of valid albums', () => {
  for (const album of albums) assert.equal(validateItem(album).id, album.id);
  const all = new Set();
  const length = albums.length * (albums.length - 1) / 2;
  for (let i = 0; i < length; i++) {
    const [a, b] = pair(i);
    assert.notEqual(a.id, b.id);
    all.add([a.id, b.id].sort().join('/'));
  }
  assert.equal(all.size, length);
  assert.deepEqual(pair(0), pair(length));
});

test('streak carries across midnight, resets after a missed day and deletes with account', async t => {
  const db = await openDatabase({ url: '', file: ':memory:' });
  t.after(() => db.close());
  await db.run("INSERT INTO users(id,email,handle,name,password,created_at) VALUES('a','a','a','a','a','a')");
  const vote = day => duel(db, { id: 'a' }, { day, albumId: pair(day)[0].id }, day * DAY);
  await vote(100);
  assert.equal((await duel(db, { id: 'a' }, undefined, 101 * DAY)).streak, 1);
  assert.equal((await vote(101)).streak, 2);
  assert.equal((await vote(103)).streak, 1);
  await db.run("DELETE FROM users WHERE id='a'");
  assert.deepEqual(await db.all('SELECT * FROM duel_votes'), []);
});
