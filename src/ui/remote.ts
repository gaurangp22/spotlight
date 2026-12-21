import type { MusicItem } from '../lib/types';
import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useSession } from '../store/AppContext';
import { clearPagesCache } from './pages';

// In-memory only. Never persist a private draft in shared device storage.
export const chatDrafts = new Map<string, { text: string; item: MusicItem | null }>();
const MAX_REMOTE_CACHE = 50;

// Bounded LRU cache of last responses per viewer and path, shown immediately on revisit while refreshing.
const cache = new Map<string, unknown>();

export function readRemoteCache<T>(key: string): T | undefined {
  if (!cache.has(key)) return undefined;
  const value = cache.get(key) as T;
  cache.delete(key);
  cache.set(key, value);
  return value;
}

export function writeRemoteCache(key: string, value: unknown) {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > MAX_REMOTE_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
    else break;
  }
}

export function remoteCacheSize() {
  return cache.size;
}

/** Clears both `useRemote` and `usePages` module-level caches (e.g. on logout or account switch). */
export function clearRemoteCaches() {
  cache.clear();
  chatDrafts.clear();
  clearPagesCache();
}

/** Account-keyed snapshots never expose the previous viewer's response during navigation or sign-out. */
export function useRemote<T>(path: string, enabled = true, cacheable = true) {
  const { user } = useSession();
  const key = `${user?.id || 'guest'}:${path}`;
  const [version, setVersion] = useState(0);
  const [snapshot, setSnapshot] = useState<{ key: string; data: T } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [settled, setSettled] = useState('');
  const requestKey = `${key}:${version}`;
  const reload = useCallback(() => setVersion((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        setSnapshot({ key, data });
        setFailure(null);
        if (cacheable) writeRemoteCache(key, data);
      })
      .catch((error) => {
        if (active && !controller.signal.aborted) setFailure({ key, message: errorMessage(error) });
      })
      .finally(() => {
        if (active) setSettled(requestKey);
      });
    return () => { active = false; controller.abort(); };
  }, [key, path, version, enabled, requestKey, cacheable]);

  return {
    data: snapshot?.key === key ? snapshot.data : cacheable ? readRemoteCache<T>(key) ?? null : null,
    error: failure?.key === key ? failure.message : '',
    loading: enabled && settled !== requestKey,
    reload,
  };
}
