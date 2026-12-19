import Constants from 'expo-constants';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

function apiBase() {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, '');
  if (!__DEV__) return '';
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `http://${window.location.hostname}:8787`;
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host || '10.0.2.2'}:8787`;
}
export const API_URL = apiBase();
const TOKEN_KEY = 'margin-session-v1';
const DEFAULT_TIMEOUT_MS = 20000;
const MAX_ETAG_CACHE = 64;

let token: string | null = null;
let sessionEpoch = 0;
let cacheEpoch = 0;

type ETagEntry = { etag: string; data: unknown };
const etagCache = new Map<string, ETagEntry>();

type InFlightEntry = {
  promise: Promise<{ data: unknown; notModified: boolean }>;
  controller: AbortController;
  waiters: number;
};
const inFlightGets = new Map<string, InFlightEntry>();

export function apiSessionEpoch() { return sessionEpoch; }
export function clearApiCache() { cacheEpoch++; etagCache.clear(); }
export function setApiToken(value: string | null) {
  if (token !== value) {
    sessionEpoch++;
    cacheEpoch++;
    etagCache.clear();
  }
  token = value;
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export type ApiOptions = {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
};

function getEtagEntry(key: string): ETagEntry | undefined {
  const entry = etagCache.get(key);
  if (!entry) return undefined;
  etagCache.delete(key);
  etagCache.set(key, entry);
  return entry;
}

function setEtagEntry(key: string, entry: ETagEntry) {
  if (etagCache.has(key)) etagCache.delete(key);
  etagCache.set(key, entry);
  while (etagCache.size > MAX_ETAG_CACHE) {
    const oldest = etagCache.keys().next().value;
    if (oldest !== undefined) etagCache.delete(oldest);
    else break;
  }
}

function createAbortError(signal: AbortSignal): unknown {
  if ('reason' in signal && signal.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

async function executeRequest<T>(
  path: string,
  options: ApiOptions,
  useEtag: boolean,
  sharedController?: AbortController,
): Promise<{ data: T; notModified: boolean }> {
  if (!API_URL) throw new ApiError('The app server has not been configured. Set EXPO_PUBLIC_API_URL before building.', 503);
  const method = (options.method || 'GET').toUpperCase();
  const epoch = sessionEpoch;
  const reqCacheEpoch = cacheEpoch;
  const authToken = token;
  const cacheKey = `${epoch}:${path}`;
  const cached = useEtag && method === 'GET' ? getEtagEntry(cacheKey) : undefined;
  const externalSignal = sharedController ? undefined : options.signal;
  if (externalSignal?.aborted) throw createAbortError(externalSignal);

  const controller = sharedController ?? new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  let response: Response;
  let data: unknown;
  try {
    const headers: Record<string, string> = {};
    if (options.body) headers['Content-Type'] = 'application/json';
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    if (cached?.etag) headers['If-None-Match'] = cached.etag;

    response = await fetch(`${API_URL}/api${path}`, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    if (response.status === 304 && cached) {
      return { data: cached.data as T, notModified: true };
    }
    data = await response.json().catch(() => ({}));
  } catch (error) {
    if (externalSignal?.aborted && !timedOut) throw error;
    if (controller.signal.aborted && !timedOut) throw error;
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }

  if (!response.ok) {
    const message = (data && typeof data === 'object' && 'error' in data && typeof (data as { error?: unknown }).error === 'string')
      ? (data as { error: string }).error
      : 'The request failed. Try again.';
    throw new ApiError(message, response.status);
  }

  if (useEtag && method === 'GET' && epoch === sessionEpoch && reqCacheEpoch === cacheEpoch) {
    const etag = response.headers?.get?.('etag');
    if (etag) setEtagEntry(cacheKey, { etag, data });
  }
  return { data: data as T, notModified: false };
}

function runGet<T>(path: string, options: ApiOptions, useEtag: boolean): Promise<{ data: T; notModified: boolean }> {
  const signal = options.signal;
  if (signal?.aborted) return Promise.reject(createAbortError(signal));

  // Long-poll endpoints must never be deduplicated against a previous wait.
  const canDedupe = !path.includes('/updates');
  if (!canDedupe) return executeRequest<T>(path, options, useEtag);

  const dedupeKey = `${sessionEpoch}:${token ?? ''}:${useEtag ? 'etag' : 'raw'}:${path}`;
  let entry = inFlightGets.get(dedupeKey);
  if (!entry) {
    const controller = new AbortController();
    const promise = executeRequest<unknown>(path, options, useEtag, controller).finally(() => {
      if (inFlightGets.get(dedupeKey) === entry) inFlightGets.delete(dedupeKey);
    });
    entry = { promise, controller, waiters: 0 };
    inFlightGets.set(dedupeKey, entry);
  }

  const current = entry;
  current.waiters++;
  if (!signal) {
    return current.promise.finally(() => { current.waiters--; }) as Promise<{ data: T; notModified: boolean }>;
  }

  return new Promise<{ data: T; notModified: boolean }>((resolve, reject) => {
    let settled = false;
    const cleanup = () => { signal.removeEventListener('abort', onAbort); };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      current.waiters--;
      if (current.waiters <= 0) {
        if (inFlightGets.get(dedupeKey) === current) inFlightGets.delete(dedupeKey);
        current.controller.abort();
      }
      reject(createAbortError(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    current.promise.then(
      (result) => {
        if (settled) return;
        settled = true;
        cleanup();
        current.waiters--;
        resolve(result as { data: T; notModified: boolean });
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        current.waiters--;
        reject(error);
      },
    );
  });
}

export async function apiCached<T>(path: string, options: ApiOptions = {}): Promise<{ data: T; notModified: boolean }> {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' && !options.body) return runGet<T>(path, options, true);
  return executeRequest<T>(path, options, false);
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  if (method === 'GET' && !options.body) return (await runGet<T>(path, options, false)).data;
  return (await executeRequest<T>(path, options, false)).data;
}

export async function readToken(): Promise<string | null> {
  if (Platform.OS === 'web') return typeof window === 'undefined' ? null : window.localStorage.getItem(TOKEN_KEY);
  return SecureStore.getItemAsync(TOKEN_KEY);
}
export async function storeToken(value: string | null) {
  if (Platform.OS === 'web') { if (value) window.localStorage.setItem(TOKEN_KEY, value); else window.localStorage.removeItem(TOKEN_KEY); }
  else if (value) await SecureStore.setItemAsync(TOKEN_KEY, value);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
  setApiToken(value);
}
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong. Try again.';
