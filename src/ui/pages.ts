import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useSession } from '../store/AppContext';

const MAX_PAGES_CACHE = 50;
type CachedPage = { rows: unknown[]; next: string | null };

// Bounded LRU cache of first pages per viewer and path, shown immediately on revisit while refreshing.
const firstPages = new Map<string, CachedPage>();

export function readPageCache(key: string): CachedPage | undefined {
  const entry = firstPages.get(key);
  if (!entry) return undefined;
  firstPages.delete(key);
  firstPages.set(key, entry);
  return entry;
}

export function writePageCache(key: string, entry: CachedPage) {
  if (firstPages.has(key)) firstPages.delete(key);
  firstPages.set(key, entry);
  while (firstPages.size > MAX_PAGES_CACHE) {
    const oldest = firstPages.keys().next().value;
    if (oldest !== undefined) firstPages.delete(oldest);
    else break;
  }
}

export function clearPagesCache() {
  firstPages.clear();
}

export function pagesCacheSize() {
  return firstPages.size;
}

/** Cursor pages stay scoped to the viewer and query; stale account requests cannot append. */
export function usePages<T extends { id?: string }>(path: string, field: string, enabled = true) {
  const { user } = useSession();
  const key = `${user?.id || 'guest'}:${path}`;
  const live = useRef('');
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string; request: string; rows: T[]; next: string | null; error: string; busy: boolean }>({
    key: '', request: '', rows: [], next: null, error: '', busy: false,
  });
  const stateRef = useRef(state);
  const request = `${key}:${version}`;
  const lock = useRef(false);
  const moreController = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    stateRef.current = state;
    live.current = request;
  });

  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const controller = new AbortController();
    moreController.current?.abort();
    moreController.current = null;
    lock.current = false;
    api<Record<string, unknown>>(path, { signal: controller.signal })
      .then((data) => {
        if (!active) return;
        const rows = (data[field] as T[]) ?? [];
        const next = (data.nextCursor as string | null) ?? null;
        setState({ key, request, rows, next, error: '', busy: false });
        writePageCache(key, { rows, next });
      })
      .catch((e) => {
        if (!active || controller.signal.aborted) return;
        // Preserve already-loaded or cached rows on network hiccups instead of wiping the feed.
        setState((prev) => {
          const cached = readPageCache(key);
          const keptRows = prev.key === key && prev.rows.length ? prev.rows : ((cached?.rows as T[] | undefined) ?? []);
          const keptNext = prev.key === key && prev.rows.length ? prev.next : (cached?.next ?? null);
          return { key, request, rows: keptRows, next: keptNext, error: errorMessage(e), busy: false };
        });
      });
    return () => {
      active = false;
      controller.abort();
      moreController.current?.abort();
      moreController.current = null;
    };
  }, [key, path, field, request, enabled]);

  const loadMore = useCallback(async () => {
    const current = stateRef.current;
    if (lock.current || current.request !== request || !current.next) return;
    lock.current = true;
    const controller = new AbortController();
    moreController.current?.abort();
    moreController.current = controller;
    setState((s) => ({ ...s, busy: true, error: '' }));
    try {
      const data = await api<Record<string, unknown>>(
        `${path}${path.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(current.next)}`,
        { signal: controller.signal },
      );
      if (live.current === request && !controller.signal.aborted) {
        setState((s) => {
          const rows = [...s.rows, ...((data[field] as T[]) ?? [])];
          const seen = new Set<string>();
          const deduped = rows.filter((r) => {
            if (!r.id) return true;
            if (seen.has(r.id)) return false;
            seen.add(r.id);
            return true;
          });
          return { ...s, rows: deduped, next: (data.nextCursor as string | null) ?? null, busy: false };
        });
      }
    } catch (e) {
      if (live.current === request && !controller.signal.aborted) {
        setState((s) => ({ ...s, error: errorMessage(e), busy: false }));
      }
    } finally {
      if (moreController.current === controller) moreController.current = null;
      if (live.current === request) lock.current = false;
    }
  }, [request, path, field]);

  const cached = state.key === key ? undefined : readPageCache(key);
  return {
    revision: version,
    rows: state.key === key ? state.rows : ((cached?.rows as T[] | undefined) ?? []),
    error: state.key === key ? state.error : '',
    loading: enabled && state.request !== request,
    busy: state.key === key && state.busy,
    hasMore: state.key === key && !!state.next,
    loadMore,
    reload,
  };
}
