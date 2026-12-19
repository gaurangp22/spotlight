import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import { AppState, StyleSheet, View } from 'react-native';
import { AppNotification, Draft, MoodDraft, MusicItem, Profile, Ranking, Rating, ServerConfig, TakeDraft, Tier } from '../lib/types';
import { sampleRankings } from '../lib/sample';
import { api, apiCached, ApiError, clearApiCache, errorMessage, readToken, setApiToken, storeToken } from '../lib/api';
import { forgetRound } from '../lib/lastGame';
import { clearInvite } from '../lib/invite';
import { clearRemoteCaches } from '../ui/remote';
import { useTheme } from '../ui/theme';

const emptyDraft: Draft = { title: '', subtitle: '', items: [], visibility: 'public' };
const emptyMood: MoodDraft = { title: '', subtitle: '', items: [], tiles: [], theme: 'night', visibility: 'public' };
const emptyTake: TakeDraft = { title: '', items: [], poll: false, visibility: 'public' };

const PROFILE_CACHE_KEY = 'riffs-session-profile-v1';
const DRAFT_DEBOUNCE_MS = 500;
const SYNC_INTERVAL_MS = 60000;
const RESUME_MIN_GAP_MS = 5000;

export type ArchivedDrafts = {
  archivedDrafts: { id: string; draft: Draft }[];
  archivedTakes: { id: string; draft: TakeDraft }[];
  archivedMoods: { id: string; draft: MoodDraft }[];
};
type LocalState = ArchivedDrafts & { draft: Draft; moodDraft: MoodDraft; takeDraft: TakeDraft };
type SyncData = { posts: Ranking[]; people: Profile[]; following: string[]; blocks: Profile[]; ratings: Rating[]; savedItems: MusicItem[]; savedPostIds: string[] };
export type PodInput = { title: string; subtitle: string; items: MusicItem[]; visibility: Ranking['visibility']; open: boolean; sourceUrl?: string; editingId?: string };
/** An album rated track by track: `items` are the scored tracks, best first, each carrying its score. */
export type AlbumRatingInput = { album: MusicItem; title: string; subtitle: string; items: MusicItem[]; visibility: Ranking['visibility']; editingId?: string };

export type DraftStorageLike = {
  multiGet: (keys: readonly string[]) => Promise<readonly (readonly [string, string | null])[]>;
  multiSet: (pairs: readonly (readonly [string, string])[]) => Promise<void>;
  multiRemove: (keys: readonly string[]) => Promise<void>;
};

export function draftKeys(scope: string) {
  return {
    ranking: `margin-draft-ranking-v3:${scope}`,
    mood: `margin-draft-mood-v3:${scope}`,
    take: `margin-draft-take-v3:${scope}`,
    archives: `margin-draft-archives-v3:${scope}`,
    legacy: `margin-drafts-v2:${scope}`,
  };
}

function parseSafe<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

/**
 * Loads split v3 draft keys in one batched read, migrating transparently from legacy
 * `margin-drafts-v2:${scope}` when no v3 keys exist yet.
 */
export async function readScopedDrafts(storage: DraftStorageLike, scope: string): Promise<{ state: LocalState; migrated: boolean; failed: boolean }> {
  const keys = draftKeys(scope);
  const pairs = await storage.multiGet([keys.ranking, keys.mood, keys.take, keys.archives, keys.legacy]);
  const map = new Map(pairs);
  const hasV3 = map.get(keys.ranking) != null || map.get(keys.mood) != null || map.get(keys.take) != null || map.get(keys.archives) != null;

  if (hasV3) {
    const r = parseSafe<Draft>(map.get(keys.ranking));
    const m = parseSafe<MoodDraft>(map.get(keys.mood));
    const t = parseSafe<TakeDraft>(map.get(keys.take));
    const a = parseSafe<Partial<ArchivedDrafts>>(map.get(keys.archives));
    return {
      state: {
        draft: r && Array.isArray(r.items) ? r : emptyDraft,
        moodDraft: m && Array.isArray(m.tiles) ? m : emptyMood,
        takeDraft: t && Array.isArray(t.items) ? t : emptyTake,
        archivedDrafts: Array.isArray(a?.archivedDrafts) ? a.archivedDrafts : [],
        archivedTakes: Array.isArray(a?.archivedTakes) ? a.archivedTakes : [],
        archivedMoods: Array.isArray(a?.archivedMoods) ? a.archivedMoods : [],
      },
      migrated: false,
      failed: false,
    };
  }

  const rawLegacy = map.get(keys.legacy);
  if (rawLegacy) {
    const legacy = parseSafe<Partial<LocalState>>(rawLegacy);
    if (!legacy) {
      return {
        state: { draft: emptyDraft, moodDraft: emptyMood, takeDraft: emptyTake, archivedDrafts: [], archivedTakes: [], archivedMoods: [] },
        migrated: false,
        failed: true,
      };
    }
    const state: LocalState = {
      draft: legacy.draft && Array.isArray(legacy.draft.items) ? legacy.draft : emptyDraft,
      moodDraft: legacy.moodDraft && Array.isArray(legacy.moodDraft.tiles) ? legacy.moodDraft : emptyMood,
      takeDraft: legacy.takeDraft && Array.isArray(legacy.takeDraft.items) ? legacy.takeDraft : emptyTake,
      archivedDrafts: Array.isArray(legacy.archivedDrafts) ? legacy.archivedDrafts : [],
      archivedTakes: Array.isArray(legacy.archivedTakes) ? legacy.archivedTakes : [],
      archivedMoods: Array.isArray(legacy.archivedMoods) ? legacy.archivedMoods : [],
    };
    await storage.multiSet([
      [keys.ranking, JSON.stringify(state.draft)],
      [keys.mood, JSON.stringify(state.moodDraft)],
      [keys.take, JSON.stringify(state.takeDraft)],
      [keys.archives, JSON.stringify({ archivedDrafts: state.archivedDrafts, archivedTakes: state.archivedTakes, archivedMoods: state.archivedMoods })],
    ]).catch(() => {});
    await storage.multiRemove([keys.legacy]).catch(() => {});
    return { state, migrated: true, failed: false };
  }

  return {
    state: { draft: emptyDraft, moodDraft: emptyMood, takeDraft: emptyTake, archivedDrafts: [], archivedTakes: [], archivedMoods: [] },
    migrated: false,
    failed: false,
  };
}

/**
 * Debounces per-key draft writes so typing never synchronously JSON.stringifies on every keystroke,
 * and allows immediate flush on backgrounding, sign-in, or publish.
 */
export function createDraftPersister(storage: Pick<DraftStorageLike, 'multiSet'>, delayMs = DRAFT_DEBOUNCE_MS, onError?: () => void) {
  const dirty = new Map<string, () => string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: Promise<void> = Promise.resolve();

  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!dirty.size) return queue;
    const batch: [string, string][] = [];
    for (const [k, serialize] of dirty.entries()) {
      batch.push([k, serialize()]);
    }
    dirty.clear();
    queue = queue
      .then(() => storage.multiSet(batch))
      .catch(() => { onError?.(); });
    return queue;
  };

  const schedule = (key: string, serialize: () => string) => {
    dirty.set(key, serialize);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void flush(); }, delayMs);
  };

  const pending = () => queue;
  const clearPending = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    dirty.clear();
  };

  return { schedule, flush, pending, clearPending };
}

export type SessionValue = {
  hydrated: boolean;
  user: Profile | null;
  spotifyConnected: boolean;
  config: ServerConfig | null;
};

export type SyncDataValue = SyncData & {
  allRankings: Ranking[];
  rankings: Ranking[];
  reactions: string[];
  postsById: Map<string, Ranking>;
  ratingsByItemId: Map<string, Rating>;
  followingSet: Set<string>;
  savedPostSet: Set<string>;
  savedItemSet: Set<string>;
  ratingsVersion: number;
};

export type DraftsValue = LocalState & {
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  setMoodDraft: React.Dispatch<React.SetStateAction<MoodDraft>>;
  setTakeDraft: React.Dispatch<React.SetStateAction<TakeDraft>>;
};

export type AppStatusValue = {
  refreshing: boolean;
  connected: boolean;
  notice: string;
  unread: number;
};

export type AppActionsValue = {
  setUnread: (value: number) => void;
  setNotice: (value: string) => void;
  setDraft: React.Dispatch<React.SetStateAction<Draft>>;
  setMoodDraft: React.Dispatch<React.SetStateAction<MoodDraft>>;
  setTakeDraft: React.Dispatch<React.SetStateAction<TakeDraft>>;
  startTake: (post?: Ranking, poll?: boolean) => void;
  publishTake: () => Promise<Ranking>;
  openTakeDraft: (id: string) => void;
  openMoodDraft: (id: string) => void;
  vote: (id: string, choice: 0 | 1 | null, seedPost?: Ranking) => Promise<void>;
  startDraft: (origin?: Ranking) => void;
  editRanking: (ranking: Ranking) => void;
  openDraft: (id: string) => void;
  startMood: (post?: Ranking) => void;
  addMusic: (item: MusicItem) => void;
  removeMusic: (id: string) => void;
  moveMusic: (index: number, direction: -1 | 1) => void;
  publish: () => Promise<Ranking>;
  publishMood: (override?: MoodDraft) => Promise<Ranking>;
  refresh: (opts?: { silent?: boolean }) => Promise<void>;
  loadPost: (id: string) => Promise<void>;
  deletePost: (id: string) => Promise<void>;
  toggleReaction: (id: string, currentReacted?: boolean, seedPost?: Ranking) => Promise<void>;
  addComment: (id: string, text: string, itemId?: string, parentId?: string) => Promise<void>;
  deleteComment: (id: string) => Promise<void>;
  commentsFor: (id: string) => Ranking['comments'];
  toggleFollow: (handle: string) => Promise<void>;
  blockUser: (handle: string, unblock?: boolean) => Promise<void>;
  login: (email: string, password: string) => Promise<string>;
  loginOtp: (challenge: string, code: string) => Promise<string>;
  register: (input: { email: string; password: string; name: string; handle: string; challenge?: string; code?: string; invite?: string }) => Promise<string>;
  logout: () => Promise<void>;
  updateProfile: (name: string, bio: string, status?: string, avatar?: string) => Promise<void>;
  completeOnboarding: (artists: MusicItem[], complete?: boolean) => Promise<void>;
  toggleSavedItem: (item: MusicItem) => Promise<void>;
  toggleSavedPost: (id: string) => Promise<void>;
  deleteAccount: (password: string) => Promise<void>;
  /** Remembers an item so its page can render instantly before the server responds. */
  rememberItem: (item: MusicItem) => void;
  itemFor: (id: string) => MusicItem | undefined;
  ratingFor: (itemId: string) => Rating | undefined;
  rate: (input: { item: MusicItem; tier: Tier; position: number; review: string; visibility: Ranking['visibility'] }) => Promise<Ranking>;
  savePod: (input: PodInput) => Promise<Ranking>;
  saveAlbumRating: (input: AlbumRatingInput) => Promise<Ranking>;
  contribute: (postId: string, item: MusicItem) => Promise<void>;
  removeFromPod: (postId: string, itemId: string) => Promise<void>;
};

export type AppValue = SessionValue & SyncDataValue & DraftsValue & AppStatusValue & AppActionsValue;

const SessionContext = createContext<SessionValue | null>(null);
const SyncDataContext = createContext<SyncDataValue | null>(null);
const DraftsContext = createContext<DraftsValue | null>(null);
const AppStatusContext = createContext<AppStatusValue | null>(null);
const AppActionsContext = createContext<AppActionsValue | null>(null);

function cacheProfile(user: Profile | null, spotifyConnected: boolean) {
  if (!user) {
    void AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => {});
    return;
  }
  void AsyncStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({ user, spotifyConnected })).catch(() => {});
}

function ratingsSignature(list: Rating[]) {
  let sig = `${list.length}:`;
  for (let i = 0; i < list.length; i++) sig += `${list[i].item.id}=${list[i].score},`;
  return sig;
}

export function AppProvider({ children, fontsReady = true }: { children: React.ReactNode; fontsReady?: boolean }) {
  const [user, setUser] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Ranking[]>([]);
  const [people, setPeople] = useState<Profile[]>([]);
  const [following, setFollowing] = useState<string[]>([]);
  const [blocks, setBlocks] = useState<Profile[]>([]);
  const [ratings, setRatings] = useState<Rating[]>([]);
  const [ratingsVersion, setRatingsVersion] = useState(0);
  const [savedItems, setSavedItems] = useState<MusicItem[]>([]);
  const [savedPostIds, setSavedPostIds] = useState<string[]>([]);
  const [config, setConfig] = useState<ServerConfig | null>(null);
  const items = useRef(new Map<string, MusicItem>());
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [moodDraft, setMoodDraft] = useState<MoodDraft>(emptyMood);
  const [takeDraft, setTakeDraft] = useState<TakeDraft>(emptyTake);
  const [archivedDrafts, setArchivedDrafts] = useState<LocalState['archivedDrafts']>([]);
  const [archivedTakes, setArchivedTakes] = useState<LocalState['archivedTakes']>([]);
  const [archivedMoods, setArchivedMoods] = useState<LocalState['archivedMoods']>([]);
  const [hydrated, setHydrated] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [spotifyConnected, setSpotifyConnected] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState('');
  const [unread, setUnread] = useState(0);

  const generation = useRef(0);
  const hasToken = useRef(false);
  const refreshPromise = useRef<Promise<void> | null>(null);
  const lastSyncAt = useRef(0);
  const guestDraft = useRef<LocalState | null>(null);
  const loadedSnapshotRef = useRef<{ scope: string; state: LocalState } | null>(null);
  const ratingsSigRef = useRef(ratingsSignature([]));

  const [persister] = useState(() => createDraftPersister(
    AsyncStorage,
    DRAFT_DEBOUNCE_MS,
    () => setNotice('Draft could not be saved on this device. Keep the app open and try again.'),
  ));

  // Derived normalized collections for O(1) lookups in cards and lists.
  const allRankings = useMemo(() => (user ? posts : [...posts, ...sampleRankings]), [posts, user]);
  const rankings = useMemo(() => posts.filter((p) => p.userId === user?.id), [posts, user?.id]);
  const reactions = useMemo(() => posts.filter((p) => p.reacted).map((p) => p.id), [posts]);
  const postsById = useMemo(() => new Map(allRankings.map((p) => [p.id, p])), [allRankings]);
  const ratingsByItemId = useMemo(() => new Map(ratings.map((r) => [r.item.id, r])), [ratings]);
  const followingSet = useMemo(() => new Set(following), [following]);
  const savedPostSet = useMemo(() => new Set(savedPostIds), [savedPostIds]);
  const savedItemSet = useMemo(() => new Set(savedItems.map((i) => i.id)), [savedItems]);

  // Keep latest state in refs so action callbacks stay referentially stable forever.
  const stateRef = useRef({
    user, spotifyConnected, config, posts, people, following, ratings, savedItems, savedPostIds,
    allRankings, postsById, ratingsByItemId, followingSet, savedPostSet, savedItemSet,
    draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods,
  });
  useLayoutEffect(() => {
    stateRef.current = {
      user, spotifyConnected, config, posts, people, following, ratings, savedItems, savedPostIds,
      allRankings, postsById, ratingsByItemId, followingSet, savedPostSet, savedItemSet,
      draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods,
    };
  });

  const applyRatings = useCallback((next: Rating[]) => {
    const sig = ratingsSignature(next);
    if (sig === ratingsSigRef.current) return;
    ratingsSigRef.current = sig;
    setRatings(next);
    setRatingsVersion((v) => v + 1);
  }, []);

  const resetRemote = useCallback(() => {
    setPosts([]);
    setPeople([]);
    setFollowing([]);
    setBlocks([]);
    ratingsSigRef.current = ratingsSignature([]);
    setRatings([]);
    setRatingsVersion((v) => v + 1);
    setSavedItems([]);
    setSavedPostIds([]);
    setSpotifyConnected(false);
    setUnread(0);
  }, []);

  const clearSession = useCallback(async () => {
    generation.current++;
    refreshPromise.current = null;
    hasToken.current = false;
    clearApiCache();
    clearRemoteCaches();
    await Promise.all([
      storeToken(null),
      AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => {}),
    ]);
    setUser(null);
    resetRemote();
    setRefreshing(false);
    setNotice('');
  }, [resetRemote]);

  const reloadRatings = useCallback(async () => {
    const current = generation.current;
    try {
      const result = await api<{ ratings: Rating[] }>('/me/ratings');
      if (current === generation.current) applyRatings(result.ratings || []);
      return;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) return;
    }
    const data = await api<SyncData>('/sync').catch(() => null);
    if (data && current === generation.current) applyRatings(data.ratings || []);
  }, [applyRatings]);

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = !!opts?.silent;
    if (refreshPromise.current) {
      if (!silent) {
        setRefreshing(true);
        try { await refreshPromise.current; } finally { setRefreshing(false); }
      }
      return refreshPromise.current;
    }
    const current = generation.current;
    if (!silent) setRefreshing(true);
    const promise = (async () => {
      try {
        const authed = hasToken.current || !!stateRef.current.user?.id;
        // Run sync, profile, notifications, and server config together in one parallel round-trip.
        const [syncRes, meRes, activityRes, configRes] = await Promise.all([
          apiCached<SyncData>('/sync'),
          authed ? apiCached<{ user: Profile; spotifyConnected: boolean }>('/me') : null,
          authed ? apiCached<{ notifications: AppNotification[] }>('/notifications').catch(() => null) : null,
          !stateRef.current.config ? api<ServerConfig>('/config').catch(() => null) : null,
        ]);
        if (current !== generation.current) return;
        lastSyncAt.current = Date.now();
        setConnected(true);
        if (!syncRes.notModified) {
          const data = syncRes.data;
          setPosts(data.posts);
          setPeople(data.people);
          setFollowing(data.following);
          setBlocks(data.blocks);
          applyRatings(data.ratings || []);
          setSavedItems(data.savedItems || []);
          setSavedPostIds(data.savedPostIds || []);
        }
        if (meRes && !meRes.notModified) {
          setUser(meRes.data.user);
          setSpotifyConnected(meRes.data.spotifyConnected);
          cacheProfile(meRes.data.user, meRes.data.spotifyConnected);
        }
        if (activityRes && !activityRes.notModified) {
          setUnread(activityRes.data.notifications.filter((n) => !n.seen).length);
        }
        if (configRes) setConfig(configRes);
      } catch (error) {
        if (current !== generation.current) return;
        setConnected(false);
        if (error instanceof ApiError && error.status === 401) {
          await clearSession();
          setNotice('Your session expired. Sign in again.');
        } else if (!silent) {
          setNotice(errorMessage(error));
        }
      } finally {
        if (current === generation.current) {
          refreshPromise.current = null;
          if (!silent) setRefreshing(false);
        }
      }
    })();
    refreshPromise.current = promise;
    return promise;
  }, [applyRatings, clearSession]);

  // Cold-start local hydration: read token + cached profile in parallel so Splash never blocks on network.
  useEffect(() => {
    let active = true;
    const startGen = generation.current;
    (async () => {
      try {
        const [saved, rawProfile] = await Promise.all([
          readToken(),
          AsyncStorage.getItem(PROFILE_CACHE_KEY).catch(() => null),
        ]);
        if (!active || generation.current !== startGen) return;
        setApiToken(saved);
        hasToken.current = !!saved;
        if (saved) {
          const cached = parseSafe<{ user?: Profile; spotifyConnected?: boolean }>(rawProfile);
          if (cached?.user?.id) {
            setUser(cached.user);
            setSpotifyConnected(!!cached.spotifyConnected);
          } else {
            // First launch after upgrade (no cached profile yet): briefly race `/me` without holding Splash past 1.5s.
            const mePromise = apiCached<{ user: Profile; spotifyConnected: boolean }>('/me')
              .then((res) => {
                if (!active || generation.current !== startGen) return;
                setUser(res.data.user);
                setSpotifyConnected(res.data.spotifyConnected);
                cacheProfile(res.data.user, res.data.spotifyConnected);
              })
              .catch(async (error) => {
                if (!active || generation.current !== startGen) return;
                if (error instanceof ApiError && error.status === 401) {
                  hasToken.current = false;
                  await storeToken(null);
                  await AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => {});
                }
              });
            await Promise.race([mePromise, new Promise<void>((resolve) => setTimeout(resolve, 1500))]);
          }
        } else if (rawProfile) {
          void AsyncStorage.removeItem(PROFILE_CACHE_KEY).catch(() => {});
        }
      } catch (error) {
        if (active && generation.current === startGen) setNotice(errorMessage(error));
      } finally {
        if (active) setHydrated(true);
      }
    })();
    return () => { active = false; };
  }, []);

  // Load split v3 drafts (migrating from legacy v2 if needed) as soon as local session scope is known.
  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    const scope = user?.id || 'guest';
    void persister.flush().then(() => readScopedDrafts(AsyncStorage, scope)).then(({ state: saved, failed }) => {
      if (!active) return;
      if (failed) setNotice('Your saved drafts could not be read.');
      if (guestDraft.current && scope !== 'guest') {
        const carried = guestDraft.current;
        guestDraft.current = null;
        loadedSnapshotRef.current = null;
        const carryRanking = !!(carried.draft.title || carried.draft.items.length);
        const carryMood = !!(carried.moodDraft.title || carried.moodDraft.items.length || carried.moodDraft.tiles.length);
        const carryTake = !!(carried.takeDraft.title || carried.takeDraft.items.length);
        setDraft(carryRanking ? carried.draft : saved.draft);
        setMoodDraft(carryMood ? carried.moodDraft : saved.moodDraft);
        setTakeDraft(carryTake ? carried.takeDraft : saved.takeDraft);
        setArchivedDrafts([
          ...(carryRanking && (saved.draft.title || saved.draft.items.length) ? [{ id: `draft-${Date.now()}`, draft: saved.draft }] : []),
          ...saved.archivedDrafts,
          ...carried.archivedDrafts,
        ]);
        setArchivedTakes([
          ...(carryTake && (saved.takeDraft.title || saved.takeDraft.items.length) ? [{ id: `take-${Date.now()}`, draft: saved.takeDraft }] : []),
          ...saved.archivedTakes,
          ...carried.archivedTakes,
        ]);
        setArchivedMoods([
          ...(carryMood && (saved.moodDraft.title || saved.moodDraft.items.length || saved.moodDraft.tiles.length) ? [{ id: `mood-${Date.now()}`, draft: saved.moodDraft }] : []),
          ...saved.archivedMoods,
          ...carried.archivedMoods,
        ]);
        return;
      }
      loadedSnapshotRef.current = { scope, state: saved };
      setDraft(saved.draft);
      setMoodDraft(saved.moodDraft);
      setTakeDraft(saved.takeDraft);
      setArchivedDrafts(saved.archivedDrafts);
      setArchivedTakes(saved.archivedTakes);
      setArchivedMoods(saved.archivedMoods);
    }).catch(() => {
      if (active) {
        loadedSnapshotRef.current = null;
        setDraft(emptyDraft);
        setMoodDraft(emptyMood);
        setTakeDraft(emptyTake);
        setArchivedDrafts([]);
        setArchivedTakes([]);
        setArchivedMoods([]);
        setNotice('Your saved drafts could not be read.');
      }
    }).finally(() => {
      if (active) setLoadedScope(scope);
    });
    return () => { active = false; };
  }, [user?.id, hydrated, persister]);

  // Per-slice debounced draft persistence (each key serializes lazily when the debounce timer fires).
  const activeScope = user?.id || 'guest';
  const scopeLoaded = loadedScope === activeScope;

  useEffect(() => {
    if (!scopeLoaded) return;
    if (loadedSnapshotRef.current?.scope === activeScope && loadedSnapshotRef.current.state.draft === draft) return;
    const keys = draftKeys(activeScope);
    persister.schedule(keys.ranking, () => JSON.stringify(stateRef.current.draft));
  }, [draft, scopeLoaded, activeScope, persister]);

  useEffect(() => {
    if (!scopeLoaded) return;
    if (loadedSnapshotRef.current?.scope === activeScope && loadedSnapshotRef.current.state.moodDraft === moodDraft) return;
    const keys = draftKeys(activeScope);
    persister.schedule(keys.mood, () => JSON.stringify(stateRef.current.moodDraft));
  }, [moodDraft, scopeLoaded, activeScope, persister]);

  useEffect(() => {
    if (!scopeLoaded) return;
    if (loadedSnapshotRef.current?.scope === activeScope && loadedSnapshotRef.current.state.takeDraft === takeDraft) return;
    const keys = draftKeys(activeScope);
    persister.schedule(keys.take, () => JSON.stringify(stateRef.current.takeDraft));
  }, [takeDraft, scopeLoaded, activeScope, persister]);

  useEffect(() => {
    if (!scopeLoaded) return;
    const snap = loadedSnapshotRef.current;
    if (snap?.scope === activeScope && snap.state.archivedDrafts === archivedDrafts && snap.state.archivedTakes === archivedTakes && snap.state.archivedMoods === archivedMoods) return;
    const keys = draftKeys(activeScope);
    persister.schedule(keys.archives, () => JSON.stringify({
      archivedDrafts: stateRef.current.archivedDrafts,
      archivedTakes: stateRef.current.archivedTakes,
      archivedMoods: stateRef.current.archivedMoods,
    }));
  }, [archivedDrafts, archivedTakes, archivedMoods, scopeLoaded, activeScope, persister]);

  // Background sync (silent — never flashes RefreshControl) + immediate draft flush on backgrounding.
  useEffect(() => {
    if (!hydrated) return;
    let active = true;
    void Promise.resolve().then(() => { if (active) void refresh({ silent: true }); });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refresh({ silent: true });
    }, SYNC_INTERVAL_MS);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (Date.now() - lastSyncAt.current > RESUME_MIN_GAP_MS) void refresh({ silent: true });
      } else {
        void persister.flush();
      }
    });
    return () => { active = false; clearInterval(timer); listener.remove(); };
  }, [user?.id, hydrated, refresh, persister]);

  // Retry server config once connected if the parallel initial fetch missed it.
  useEffect(() => {
    if (connected && !config) api<ServerConfig>('/config').then(setConfig).catch(() => {});
  }, [connected, config]);

  const replacePost = useCallback((post: Ranking) => {
    setPosts((v) => (v.some((p) => p.id === post.id) ? v.map((p) => (p.id === post.id ? post : p)) : [post, ...v]));
  }, []);

  const acceptSession = useCallback(async (result: { token: string; user: Profile }) => {
    const s = stateRef.current;
    await persister.flush();
    if (!s.user && (s.draft.title || s.draft.items.length || s.moodDraft.title || s.moodDraft.tiles.length || s.moodDraft.items.length || s.takeDraft.title || s.takeDraft.items.length)) {
      guestDraft.current = {
        draft: s.draft, moodDraft: s.moodDraft, takeDraft: s.takeDraft,
        archivedDrafts: s.archivedDrafts, archivedTakes: s.archivedTakes, archivedMoods: s.archivedMoods,
      };
    }
    generation.current++;
    refreshPromise.current = null;
    hasToken.current = true;
    clearApiCache();
    clearRemoteCaches();
    resetRemote();
    await storeToken(result.token);
    cacheProfile(result.user, false);
    setUser(result.user);
    setNotice('');
    await clearInvite();
    return result.user.id;
  }, [resetRemote, persister]);

  // Stable ref-backed actions object so consumers calling `useAppActions()` never re-render on state changes.
  const actions = useMemo<AppActionsValue>(() => {
    const savePost = async (body: Draft | MoodDraft, kind: 'ranking' | 'moodboard') => {
      if (!stateRef.current.user) throw new ApiError('Sign in before publishing. Your draft is saved.', 401);
      const data = await api<{ post: Ranking }>(body.editingId ? `/posts/${body.editingId}` : '/posts', {
        method: body.editingId ? 'PUT' : 'POST',
        body: { ...body, kind },
      });
      replacePost(data.post);
      return data.post;
    };

    const actionsObj: AppActionsValue = {
      setUnread,
      setNotice,
      setDraft,
      setMoodDraft,
      setTakeDraft,
      refresh,
      rememberItem: (item: MusicItem) => { items.current.set(item.id, item); },
      ratingFor: (itemId: string) => stateRef.current.ratingsByItemId.get(itemId),
      itemFor: (id: string) => items.current.get(id) ?? stateRef.current.ratingsByItemId.get(id)?.item,
      commentsFor: (id: string) => stateRef.current.postsById.get(id)?.comments || [],

      login: async (email: string, password: string) => acceptSession(await api('/auth/login', { method: 'POST', body: { email, password } })),
      loginOtp: async (challenge: string, code: string) => acceptSession(await api('/auth/otp/verify', { method: 'POST', body: { challenge, code } })),
      register: async (input) => acceptSession(await api('/auth/register', { method: 'POST', body: input })),
      logout: async () => { try { await api('/auth/logout', { method: 'POST' }); } finally { await clearSession(); } },

      updateProfile: async (name: string, bio: string, status?: string, avatar?: string) => {
        const result = await api<{ user: Profile }>('/me', { method: 'PATCH', body: { name, bio, status, avatar } });
        setUser(result.user);
        cacheProfile(result.user, stateRef.current.spotifyConnected);
        await refresh({ silent: true });
      },
      completeOnboarding: async (artists: MusicItem[], complete = true) => {
        const result = await api<{ user: Profile }>('/me/onboarding', { method: 'PUT', body: { artists, complete } });
        setUser(result.user);
        cacheProfile(result.user, stateRef.current.spotifyConnected);
      },

      toggleSavedItem: async (item: MusicItem) => {
        const current = generation.current;
        const saved = stateRef.current.savedItemSet.has(item.id);
        const prev = stateRef.current.savedItems;
        setSavedItems((list) => (saved ? list.filter((pick) => pick.id !== item.id) : [item, ...list.filter((pick) => pick.id !== item.id)]));
        try {
          await api(`/library/items/${encodeURIComponent(item.id)}`, { method: saved ? 'DELETE' : 'PUT', body: saved ? undefined : { item } });
        } catch (error) {
          if (current === generation.current) setSavedItems(prev);
          throw error;
        }
      },

      toggleSavedPost: async (id: string) => {
        const current = generation.current;
        const saved = stateRef.current.savedPostSet.has(id);
        const prev = stateRef.current.savedPostIds;
        setSavedPostIds((list) => (saved ? list.filter((postId) => postId !== id) : [id, ...list.filter((postId) => postId !== id)]));
        try {
          await api(`/library/posts/${id}`, { method: saved ? 'DELETE' : 'PUT' });
        } catch (error) {
          if (current === generation.current) setSavedPostIds(prev);
          throw error;
        }
      },

      deleteAccount: async (password: string) => {
        const currentUser = stateRef.current.user;
        await api('/me', { method: 'DELETE', body: { password } });
        persister.clearPending();
        if (currentUser) {
          await forgetRound(currentUser.id);
          const keys = draftKeys(currentUser.id);
          await AsyncStorage.multiRemove([keys.ranking, keys.mood, keys.take, keys.archives, keys.legacy]).catch(() => {});
        }
        await clearSession();
      },

      startDraft: (origin?: Ranking) => {
        const cur = stateRef.current.draft;
        if (cur.items.length || cur.title.trim()) setArchivedDrafts((v) => [{ id: `draft-${Date.now()}`, draft: cur }, ...v].slice(0, 30));
        setDraft(origin ? { title: origin.title, subtitle: origin.subtitle || '', items: [...origin.items].sort((a, b) => a.title.localeCompare(b.title)), visibility: 'public', originId: origin.isSample ? undefined : origin.id } : emptyDraft);
      },
      editRanking: (ranking: Ranking) => {
        const cur = stateRef.current.draft;
        if (cur.items.length || cur.title.trim()) setArchivedDrafts((v) => [{ id: `draft-${Date.now()}`, draft: cur }, ...v].slice(0, 30));
        setDraft({ title: ranking.title, subtitle: ranking.subtitle || '', items: ranking.items, visibility: ranking.visibility, originId: ranking.originId, editingId: ranking.id });
      },
      openDraft: (id: string) => {
        const cur = stateRef.current.draft;
        const chosen = stateRef.current.archivedDrafts.find((v) => v.id === id);
        if (!chosen) return;
        setArchivedDrafts((v) => [...(cur.items.length || cur.title.trim() ? [{ id: `draft-${Date.now()}`, draft: cur }] : []), ...v.filter((entry) => entry.id !== id)]);
        setDraft(chosen.draft);
      },
      startMood: (post?: Ranking) => {
        if (post) setMoodDraft({ title: post.title, subtitle: post.subtitle || '', items: post.items, tiles: post.tiles || [], theme: post.theme || 'night', visibility: post.visibility, editingId: post.id });
      },
      openTakeDraft: (id: string) => {
        const cur = stateRef.current.takeDraft;
        const entry = stateRef.current.archivedTakes.find((v) => v.id === id);
        if (!entry) return;
        setArchivedTakes((v) => [...(cur.title || cur.items.length ? [{ id: `take-${Date.now()}`, draft: cur }] : []), ...v.filter((t) => t.id !== id)]);
        setTakeDraft(entry.draft);
      },
      openMoodDraft: (id: string) => {
        const cur = stateRef.current.moodDraft;
        const entry = stateRef.current.archivedMoods.find((v) => v.id === id);
        if (!entry) return;
        setArchivedMoods((v) => [...(cur.title || cur.items.length || cur.tiles.length ? [{ id: `mood-${Date.now()}`, draft: cur }] : []), ...v.filter((t) => t.id !== id)]);
        setMoodDraft(entry.draft);
      },
      addMusic: (item: MusicItem) => setDraft((v) => (v.items.some((i) => i.id === item.id) || v.items.length >= 100 ? v : { ...v, items: [...v.items, item] })),
      removeMusic: (id: string) => setDraft((v) => ({ ...v, items: v.items.filter((i) => i.id !== id) })),
      moveMusic: (index: number, direction: -1 | 1) => setDraft((v) => {
        const dest = index + direction;
        if (dest < 0 || dest >= v.items.length) return v;
        const nextItems = [...v.items];
        [nextItems[index], nextItems[dest]] = [nextItems[dest], nextItems[index]];
        return { ...v, items: nextItems };
      }),
      startTake: (post?: Ranking, poll?: boolean) => {
        if (post) setTakeDraft({ title: post.title, items: post.items, poll: !!post.poll, visibility: post.visibility, editingId: post.id });
        else if (poll !== undefined) setTakeDraft((v) => (v.editingId ? { ...emptyTake, poll } : { ...v, poll, items: v.items.slice(0, poll ? 2 : 1) }));
      },

      publishTake: async () => {
        if (!stateRef.current.user) throw new ApiError('Sign in to publish. Your draft is saved.', 401);
        await persister.flush();
        const { editingId, ...body } = stateRef.current.takeDraft;
        const result = await api<{ post: Ranking }>(editingId ? `/posts/${editingId}` : '/posts', { method: editingId ? 'PUT' : 'POST', body: { ...body, kind: 'take' } });
        replacePost(result.post);
        setTakeDraft(emptyTake);
        return result.post;
      },

      vote: async (id: string, choice: 0 | 1 | null, seedPost?: Ranking) => {
        const current = generation.current;
        const existing = stateRef.current.postsById.get(id);
        const base = existing ?? seedPost;
        let optimisticallyApplied = false;
        if (base?.poll && base.poll.mine !== choice) {
          const prevMine = base.poll.mine;
          const nextTotal = Math.max(0, base.poll.total + (prevMine === null && choice !== null ? 1 : prevMine !== null && choice === null ? -1 : 0));
          let nextCounts = base.poll.counts;
          if (base.poll.counts) {
            const copy: [number, number] = [base.poll.counts[0], base.poll.counts[1]];
            if (prevMine !== null) copy[prevMine] = Math.max(0, copy[prevMine] - 1);
            if (choice !== null) copy[choice] += 1;
            nextCounts = copy;
          }
          replacePost({ ...base, poll: { ...base.poll, mine: choice, total: nextTotal, counts: nextCounts } });
          optimisticallyApplied = true;
        }
        try {
          const result = await api<{ post: Ranking }>(`/posts/${id}/vote`, { method: choice === null ? 'DELETE' : 'PUT', body: choice === null ? undefined : { choice } });
          if (current === generation.current) replacePost(result.post);
        } catch (error) {
          if (optimisticallyApplied && current === generation.current) {
            if (existing) replacePost(existing);
            else setPosts((v) => v.filter((p) => p.id !== id));
          }
          throw error;
        }
      },

      publish: async () => {
        await persister.flush();
        const post = await savePost(stateRef.current.draft, 'ranking');
        setDraft(emptyDraft);
        return post;
      },

      publishMood: async (override?: MoodDraft) => {
        await persister.flush();
        const post = await savePost(override ?? stateRef.current.moodDraft, 'moodboard');
        setMoodDraft(emptyMood);
        return post;
      },

      // Changing the viewer also revalidates any mounted detail/share screens. Ignore late replies
      // from the previous session, so an account change cannot restore its private posts.
      loadPost: async (id: string) => {
        if (sampleRankings.some((p) => p.id === id)) return;
        const current = generation.current;
        const data = await api<{ post: Ranking }>(`/posts/${id}`);
        if (current !== generation.current) return;
        if (!stateRef.current.user?.id && data.post.visibility !== 'public') throw new ApiError('This post isn’t available.', 404);
        replacePost(data.post);
      },

      deletePost: async (id: string) => {
        const hadRating = stateRef.current.ratings.some((r) => r.postId === id);
        await api(`/posts/${id}`, { method: 'DELETE' });
        setPosts((v) => v.filter((p) => p.id !== id));
        if (hadRating) await reloadRatings();
      },

      toggleReaction: async (id: string, currentReacted?: boolean, seedPost?: Ranking) => {
        const current = generation.current;
        const existing = stateRef.current.postsById.get(id);
        let base: Ranking | undefined = existing ?? seedPost;
        let reacted = currentReacted ?? base?.reacted;
        if (reacted === undefined) {
          base = (await api<{ post: Ranking }>(`/posts/${id}`)).post;
          if (current !== generation.current) return;
          reacted = !!base.reacted;
        }
        let optimisticallyApplied = false;
        if (base) {
          replacePost({
            ...base,
            reacted: !reacted,
            reactionCount: Math.max(0, base.reactionCount + (reacted ? -1 : 1)),
          });
          optimisticallyApplied = true;
        }
        try {
          const result = await api<{ post: Ranking }>(`/posts/${id}/reaction`, { method: reacted ? 'DELETE' : 'PUT' });
          if (current === generation.current) replacePost(result.post);
        } catch (error) {
          if (optimisticallyApplied && current === generation.current) {
            if (existing) replacePost(existing);
            else setPosts((v) => v.filter((p) => p.id !== id));
          }
          throw error;
        }
      },

      addComment: async (id: string, text: string, itemId?: string, parentId?: string) => {
        const r = await api<{ post: Ranking }>(`/posts/${id}/comments`, { method: 'POST', body: { text, itemId, parentId } });
        replacePost(r.post);
      },

      deleteComment: async (id: string) => {
        const current = generation.current;
        const prevPosts = stateRef.current.posts;
        setPosts((list) => list.map((p) => (
          p.comments.some((c) => c.id === id) ? { ...p, comments: p.comments.filter((c) => c.id !== id) } : p
        )));
        try {
          await api(`/comments/${id}`, { method: 'DELETE' });
        } catch (error) {
          if (current === generation.current) setPosts(prevPosts);
          throw error;
        }
      },

      toggleFollow: async (handle: string) => {
        const current = generation.current;
        const followed = stateRef.current.followingSet.has(handle);
        const prevFollowing = stateRef.current.following;
        const prevUser = stateRef.current.user;
        const prevPeople = stateRef.current.people;
        const delta = followed ? -1 : 1;
        setFollowing((list) => (followed ? list.filter((h) => h !== handle) : [...list, handle]));
        if (prevUser) {
          const nextUser = { ...prevUser, following: Math.max(0, (prevUser.following ?? 0) + delta) };
          setUser(nextUser);
          cacheProfile(nextUser, stateRef.current.spotifyConnected);
        }
        setPeople((list) => list.map((p) => (
          p.handle === handle ? { ...p, followers: Math.max(0, (p.followers ?? 0) + delta) } : p
        )));
        try {
          await api(`/people/${handle.replace('@', '')}/follow`, { method: followed ? 'DELETE' : 'PUT' });
        } catch (error) {
          if (current === generation.current) {
            setFollowing(prevFollowing);
            setUser(prevUser);
            cacheProfile(prevUser, stateRef.current.spotifyConnected);
            setPeople(prevPeople);
          }
          throw error;
        }
      },

      blockUser: async (handle: string, unblock = false) => {
        await api(`/people/${handle.replace('@', '')}/block`, { method: unblock ? 'DELETE' : 'PUT' });
        await refresh({ silent: true });
      },

      rate: async (input) => {
        if (!stateRef.current.user) throw new ApiError('Sign in to save your rating.', 401);
        const { color: _color, addedBy: _addedBy, ...item } = input.item;
        const result = await api<{ rating: Rating; post: Ranking }>('/ratings', { method: 'POST', body: { ...input, item } });
        replacePost(result.post);
        items.current.set(result.rating.item.id, result.rating.item);
        // Other scores in the same category shift when an item is inserted, so reload lightweight ratings.
        await reloadRatings();
        return result.post;
      },

      savePod: async ({ editingId, ...body }: PodInput) => {
        if (!stateRef.current.user) throw new ApiError('Sign in before publishing a pod.', 401);
        const data = await api<{ post: Ranking }>(editingId ? `/posts/${editingId}` : '/posts', { method: editingId ? 'PUT' : 'POST', body: { ...body, kind: 'pod' } });
        replacePost(data.post);
        return data.post;
      },

      saveAlbumRating: async ({ editingId, ...body }: AlbumRatingInput) => {
        if (!stateRef.current.user) throw new ApiError('Sign in to post your album rating.', 401);
        const data = await api<{ post: Ranking }>(editingId ? `/posts/${editingId}` : '/posts', { method: editingId ? 'PUT' : 'POST', body: { ...body, kind: 'ranking' } });
        replacePost(data.post);
        return data.post;
      },

      contribute: async (postId: string, item: MusicItem) => {
        const { color: _color, addedBy: _addedBy, ...clean } = item;
        replacePost((await api<{ post: Ranking }>(`/posts/${postId}/items`, { method: 'POST', body: { item: clean } })).post);
      },

      removeFromPod: async (postId: string, itemId: string) => {
        replacePost((await api<{ post: Ranking }>(`/posts/${postId}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' })).post);
      },
    };
    return actionsObj;
  }, [acceptSession, clearSession, persister, refresh, reloadRatings, replacePost]);

  const sessionValue = useMemo<SessionValue>(() => ({
    hydrated, user, spotifyConnected, config,
  }), [hydrated, user, spotifyConnected, config]);

  const syncDataValue = useMemo<SyncDataValue>(() => ({
    posts, people, following, blocks, ratings, savedItems, savedPostIds,
    allRankings, rankings, reactions,
    postsById, ratingsByItemId, followingSet, savedPostSet, savedItemSet, ratingsVersion,
  }), [posts, people, following, blocks, ratings, savedItems, savedPostIds, allRankings, rankings, reactions, postsById, ratingsByItemId, followingSet, savedPostSet, savedItemSet, ratingsVersion]);

  const draftsValue = useMemo<DraftsValue>(() => ({
    draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods,
    setDraft, setMoodDraft, setTakeDraft,
  }), [draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods]);

  const statusValue = useMemo<AppStatusValue>(() => ({
    refreshing, connected, notice, unread,
  }), [refreshing, connected, notice, unread]);

  const ready = fontsReady && hydrated && loadedScope === (user?.id || 'guest');
  const { c } = useTheme();
  // Hold the native splash until fonts, local session, and drafts are ready, without blocking on network.
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);

  return (
    <AppActionsContext.Provider value={actions}>
      <SessionContext.Provider value={sessionValue}>
        <SyncDataContext.Provider value={syncDataValue}>
          <DraftsContext.Provider value={draftsValue}>
            <AppStatusContext.Provider value={statusValue}>
              {hydrated && fontsReady ? (
                <View style={{ flex: 1 }}>
                  <View style={{ flex: 1 }} pointerEvents={ready ? 'auto' : 'none'} accessibilityElementsHidden={!ready} importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}>
                    {children}
                  </View>
                  {!ready && <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]} />}
                </View>
              ) : (
                <View style={{ flex: 1, backgroundColor: c.bg }} />
              )}
            </AppStatusContext.Provider>
          </DraftsContext.Provider>
        </SyncDataContext.Provider>
      </SessionContext.Provider>
    </AppActionsContext.Provider>
  );
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('AppProvider is missing');
  return value;
}

export function useSyncData(): SyncDataValue {
  const value = useContext(SyncDataContext);
  if (!value) throw new Error('AppProvider is missing');
  return value;
}

export function useDrafts(): DraftsValue {
  const value = useContext(DraftsContext);
  if (!value) throw new Error('AppProvider is missing');
  return value;
}

export function useAppStatus(): AppStatusValue {
  const value = useContext(AppStatusContext);
  if (!value) throw new Error('AppProvider is missing');
  return value;
}

export function useAppActions(): AppActionsValue {
  const value = useContext(AppActionsContext);
  if (!value) throw new Error('AppProvider is missing');
  return value;
}

/** Backwards-compatible composite hook; prefer `useSession`, `useSyncData`, `useDrafts`, `useAppStatus`, or `useAppActions` to minimize re-renders. */
export function useApp(): AppValue {
  const session = useSession();
  const sync = useSyncData();
  const drafts = useDrafts();
  const status = useAppStatus();
  const actions = useAppActions();
  const userId = session.user?.id;
  // Preserve legacy `useApp()` identity revalidation on viewer change for unmigrated detail/share screens.
  const loadPost = useCallback((id: string) => {
    void userId;
    return actions.loadPost(id);
  }, [actions, userId]);
  return useMemo<AppValue>(() => ({
    ...session, ...sync, ...drafts, ...status, ...actions, loadPost,
  }), [session, sync, drafts, status, actions, loadPost]);
}
