import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fail } from './security.mjs';
import { DAY } from './duel.mjs';

// Fixed catalog snapshot so a provider outage cannot change an in-progress round.
const { artists } = JSON.parse(readFileSync(new URL('./demo/catalog.json', import.meta.url)));
const names = Object.keys(artists);
const normalize = s => s.toLowerCase().replace(/[ .]/g, '');
const tracks = Object.entries(artists).flatMap(([artist, songs]) =>
  songs.filter(song => normalize(song.artist).includes(normalize(artist)) && !normalize(song.title).includes(normalize(artist)))
    .map(song => ({ ...song, answer: artist })));
const unique = tracks.filter(t => tracks.every(other => other.title !== t.title || other.answer === t.answer));

function shuffle(values, seed) {
  return values.map(value => ({ value, sort: createHash('sha256').update(seed + (value.id ?? value)).digest('hex') }))
    .sort((a, b) => a.sort.localeCompare(b.sort)).map(row => row.value);
}

let cachedDay = null, cachedRound = null;
export function questions(day) {
  if (cachedDay !== day || !cachedRound) {
    const seen = new Set();
    cachedRound = shuffle(unique, 'tracks:' + day).filter(song => {
      if (seen.has(song.answer)) return false;
      seen.add(song.answer);
      return true;
    }).slice(0, 5).map(song => {
      const seed = day + ':' + song.id;
      const distractors = names.filter(name => !normalize(song.artist).includes(normalize(name)));
      const choices = shuffle([song.answer, ...shuffle(distractors, seed).slice(0, 3)], 'choices:' + seed);
      return { title: song.title, choices, correct: choices.indexOf(song.answer), artwork: song.artwork };
    });
    cachedDay = day;
  }
  return cachedRound.map(q => ({ ...q, choices: [...q.choices] }));
}

export async function trivia(db, user, submission, now = Date.now()) {
  const day = Math.floor(now / DAY);
  const round = questions(day);
  let picks = null;
  if (submission !== undefined) {
    if (submission?.day !== day) fail(409, 'A new round has started. Refresh to play.');
    picks = submission.picks;
    if (!Array.isArray(picks) || picks.length !== 5 || picks.some(n => !Number.isInteger(n) || n < 0 || n > 3)) fail(400, 'Choose one answer per song.');
    if (user) {
      const score = round.filter((q, i) => q.correct === picks[i]).length;
      await db.run('INSERT INTO trivia_scores(user_id,day,picks,score) VALUES(?,?,?,?) ON CONFLICT(user_id,day) DO NOTHING',
        user.id, day, JSON.stringify(picks), score);
    }
  }
  if (user) {
    const record = await db.get('SELECT picks FROM trivia_scores WHERE user_id=? AND day=?', user.id, day);
    picks = record ? JSON.parse(record.picks) : null;
  }
  return { day, picks, questions: picks ? round : round.map(({ title, choices }) => ({ title, choices })) };
}

// Only public reviews are eligible. Recheck visibility on every profile read.
export function highlights(db, id) {
  return db.get(`SELECT
    (SELECT json_object('artist',MIN(json_extract(r.item,'$.artist')),'count',COUNT(*))
      FROM ratings r JOIN posts p ON p.id=r.post_id WHERE r.user_id=? AND p.visibility='public'
      AND r.category IN ('song','album') AND r.tier=2
      GROUP BY lower(trim(json_extract(r.item,'$.artist'))) HAVING COUNT(*)>=3
      ORDER BY COUNT(*) DESC, MIN(r.item_id) LIMIT 1) AS fandom,
    (SELECT COUNT(*) FROM trivia_scores WHERE user_id=? AND score=5) AS perfect_rounds,
    (SELECT p.id FROM profile_pins f JOIN posts p ON p.id=f.post_id
      WHERE f.user_id=? AND p.user_id=f.user_id AND p.kind='review' AND p.visibility='public') AS pinned_id`, id, id, id);
}
