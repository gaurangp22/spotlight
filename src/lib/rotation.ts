import type { MusicItem, Rating } from './types';

// Small offline neighbourhoods for the first tap, before a profile exists.
const circles = [
  'Taylor Swift|Olivia Rodrigo|Sabrina Carpenter|Lana Del Rey|Billie Eilish',
  'Charli xcx|Dua Lipa|Sabrina Carpenter|Daft Punk|BTS',
  'Kendrick Lamar|SZA|Tyler, The Creator|Frank Ocean|Travis Scott',
  'Drake|The Weeknd|Travis Scott|SZA|Bad Bunny|Frank Ocean',
  'Arijit Singh|A. R. Rahman|Anuv Jain|Prateek Kuhad',
  'Diljit Dosanjh|AP Dhillon|Arijit Singh',
  'Radiohead|Arctic Monkeys|Tame Impala|Coldplay|The Beatles',
  'Metallica|Linkin Park|Arctic Monkeys',
  'Tame Impala|Daft Punk|The Weeknd|Frank Ocean',
].map(group => group.toLowerCase().split('|'));

export const artistName = (item: MusicItem) => (item.kind === 'artist' ? item.title : item.artist).trim().toLowerCase();
export function credits(item: MusicItem, name: string) {
  const artist = artistName(item);
  return artist === name || artist.split(/ & | feat\.? | ft\.? | x |, /).includes(name);
}

export function rotation<T extends MusicItem>(pool: T[], favourites: MusicItem[], ratings: Rating[], strict = false) {
  const seeds = new Set(favourites.map(artistName));
  const scores = new Map<string, number>();
  const seen = new Set<string>();
  const key = (item: MusicItem) => [item.kind, artistName(item), item.title.toLowerCase().trim()].join('|');
  for (const { item, tier } of ratings) {
    seen.add(item.id); seen.add(key(item));
    if (!['song', 'album', 'artist'].includes(item.kind)) continue;
    const name = artistName(item);
    scores.set(name, (scores.get(name) || 0) + (tier === 2 ? 2 : tier === 0 ? -2 : 0));
  }
  for (const [name, score] of scores) if (score > 0 && (!favourites.length || !strict)) seeds.add(name);
  const related = new Map<string, number>();
  for (const group of circles) {
    const overlap = group.filter(name => seeds.has(name)).length;
    if (overlap) for (const name of group) related.set(name, (related.get(name) || 0) + overlap);
  }
  const repeats = new Map<string, number>();
  return pool.flatMap(item => {
    const name = artistName(item);
    if (seen.has(item.id) || seen.has(key(item)) || (scores.get(name) ?? 0) < 0) return [];
    const direct = seeds.has(name) || [...seeds].some(seed => credits(item, seed));
    if (strict && !direct) return [];
    seen.add(item.id); seen.add(key(item));
    const count = repeats.get(name) || 0;
    repeats.set(name, count + 1);
    return [{ item, rank: (favourites.some(a => credits(item, artistName(a))) ? 14 : direct ? 10 : Math.min(5, related.get(name) || 0)) - count * 2 }];
  }).sort((a, b) => b.rank - a.rank).map(row => row.item);
}
