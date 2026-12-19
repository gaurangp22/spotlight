import { Platform } from 'react-native';
import { API_URL } from './api';
import { Ranking } from './types';

export function playable(post: Ranking) {
  return post.kind === 'ranking' && !post.isSample && post.visibility === 'public' && post.items.length >= 5;
}

export function guessLink(id: string) {
  const base = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/$/, '') ||
    (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : API_URL);
  return base ? `${base}/guess/${encodeURIComponent(id)}` : `riffs://guess/${encodeURIComponent(id)}`;
}
