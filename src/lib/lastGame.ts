import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Ranking } from './types';

// Keep one completed round per account on this device. No guesses in URLs or analytics.
export type Round = { id: string; edition: string; order: string[]; handle: string; time: number };
const key = (owner?: string) => 'riffs:round:1:' + (owner || 'guest');
let memory: { owner: string; round: Round } | undefined;

export function matches(round: Round, post: Ranking) {
  const picks = post.items.slice(0, 5).map(item => item.id);
  return round.id === post.id && round.edition === JSON.stringify(picks) && round.handle === post.handle &&
    round.order.length === 5 && new Set(round.order).size === 5 && round.order.every(id => picks.includes(id));
}

export async function saveRound(round: Round, owner?: string) {
  memory = { owner: key(owner), round };
  await AsyncStorage.setItem(key(owner), JSON.stringify(round)).catch(() => {});
}

export async function lastRound(owner?: string): Promise<Round | null> {
  try {
    const round = memory?.owner === key(owner) ? memory.round : JSON.parse(await AsyncStorage.getItem(key(owner)) || 'null');
    if (round && typeof round.id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(round.id) &&
        typeof round.handle === 'string' && /^@[a-z0-9_]{3,24}$/.test(round.handle) &&
        Array.isArray(round.order) && round.order.length === 5 && typeof round.edition === 'string' &&
        Date.now() - round.time < (owner ? 30 : 1) * 86400000) return round;
    if (round) await forgetRound(owner);
  } catch { /* A damaged or inaccessible cache should never prevent play. */ }
  return null;
}

export async function forgetRound(owner?: string) {
  if (memory?.owner === key(owner)) memory = undefined;
  await AsyncStorage.removeItem(key(owner)).catch(() => {});
}
