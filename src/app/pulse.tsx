import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { api, errorMessage } from '../lib/api';
import { starterArtists } from '../lib/starter';
import type { MusicItem, Profile } from '../lib/types';
import { useAppActions, useSession } from '../store/AppContext';
import { MusicRow, Screen, Loading } from '../ui/components';
import { haptic } from '../ui/haptics';
import { MusicPicker } from '../ui/MusicPicker';
import { Artwork, Button, Card, Chips, EmptyState, Ionicons, SectionHeader, T, Tap, TextField } from '../ui/primitives';
import { useRemote } from '../ui/remote';
import { radius, space, useTheme } from '../ui/theme';

type Channel = 'rooms' | 'playing' | 'news';
type Message = { id: string; title: string; handle: string; name: string; is_bot: number; created_at: string };
const channels = [{ value: 'rooms', label: 'Artist rooms' }, { value: 'playing', label: 'Now playing' }, { value: 'news', label: 'News' }] as const;

function useActionTask() {
  const { setNotice } = useAppActions();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);
  return { busy, run };
}

function useUpdates(reload: () => void, interval: number) {
  const [paused, pause] = useState(false);
  useFocusEffect(useCallback(() => {
    if (paused) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') reload(); }, interval);
    return () => clearInterval(timer);
  }, [reload, paused, interval]));
  return <Button size="sm" inline variant="secondary" label={paused ? 'Resume updates' : 'Pause updates'} onPress={() => { if (paused) reload(); pause(!paused); }} />;
}

/** Isolated room take composer so typing never re-renders room messages. */
const RoomComposer = React.memo(function RoomComposer({ artist, onPosted }: { artist: MusicItem; onPosted: () => void }) {
  const { busy, run } = useActionTask();
  const [title, setTitle] = useState('');
  const post = useCallback(async () => {
    await api('/posts', { method: 'POST', body: { kind: 'take', visibility: 'public', title: title.trim(), items: [artist] } });
    setTitle('');
    onPosted();
  }, [artist, onPosted, title]);
  return <Card>
    <TextField label="Post to this room and the public feed" multiline value={title} editable={!busy} maxLength={280} placeholder="Which track got you hooked?" onChangeText={setTitle} />
    <Button label="Post take" size="md" loading={busy} disabled={!title.trim()} onPress={() => void run(post)} />
  </Card>;
});

function Room({ artist }: { artist: MusicItem }) {
  const { user } = useSession();
  const { data, loading, error, reload } = useRemote<{ messages: Message[] }>('/pulse/room?artist=' + encodeURIComponent(artist.id), true, false);
  const updates = useUpdates(reload, 5000);
  return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <Artwork item={artist} size={66} rounded={33} />
      <View style={{ flex: 1 }}><T v="title2">{artist.title}</T><T tone="secondary" v="footnote">Public room · Updates every 5s</T></View>
    </View>
    {user ? <RoomComposer artist={artist} onPosted={reload} /> : <Button label="Sign in to post" onPress={() => router.push('/auth')} />}
    {updates}
    {error ? <Button label="Retry room" onPress={reload} /> : !data && loading ? <Loading label="Opening room…" /> :
      !data?.messages.length ? <T tone="secondary">No takes yet. Start the conversation.</T> :
      data.messages.map(m => <Animated.View key={m.id} entering={FadeInDown.duration(200)}>
        <Card><Tap onPress={() => router.push(`/person/${m.handle}`)}><T v="headline">{m.name}{m.is_bot ? ' · Bot' : ''}</T><T v="caption" tone="secondary">@{m.handle} · {new Date(m.created_at).toLocaleString()}</T></Tap>
        <T style={{ marginVertical: 10 }}>{m.title}</T>
        <Button label="Replies & options" inline variant="plain" size="sm" onPress={() => router.push(`/ranking/${m.id}`)} /></Card>
      </Animated.View>)}
  </View>;
}

function Playing() {
  const { user, spotifyConnected } = useSession();
  const { rememberItem } = useAppActions();
  const { run, busy } = useActionTask();
  const [current, setCurrent] = useState<MusicItem>();
  const [pick, setPick] = useState(false);
  const { data, error, reload } = useRemote<{ listeners: { user: Profile; item: MusicItem; expires: number }[] }>('/pulse/playing', !!user, false);
  const updates = useUpdates(reload, 10000);
  const [now, setNow] = useState(Date.now);
  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    const timer = setInterval(() => { if (AppState.currentState === 'active') setNow(Date.now()); }, 30000);
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') setNow(Date.now()); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []));
  const listeners = data?.listeners.filter(row => row.expires > now) || [];
  async function change(item?: MusicItem) {
    await api('/pulse/playing', item ? { method: 'PUT', body: { item } } : { method: 'DELETE' });
    setPick(false); setCurrent(undefined); reload();
  }
  return <View style={{ gap: 14 }}>
    <View style={{ padding: 20, backgroundColor: '#141415', borderRadius: radius.lg, gap: 14 }}>
      <Ionicons name="pulse" size={36} color="#C6FF3D" />
      <T tone="white" v="title1">On repeat right now</T>
      <T style={{ color: '#DDD' }}>Share one record with your followers for 15 minutes. You choose every update.</T>
      <Button label={user ? 'Choose what to share' : 'Sign in to share'} disabled={busy} onPress={() => user ? setPick(true) : router.push('/auth')} />
    </View>
    {spotifyConnected && user && <Card style={{ gap: 10 }}>
      <Button label="Check Spotify playback" disabled={busy} variant="secondary" onPress={() => void run(async () => {
        setCurrent(undefined);
        const result = await api<{ item: MusicItem | null }>('/spotify/current');
        if (!result.item) throw new Error('Play a song in Spotify and try again.');
        setCurrent(result.item);
      })} />
      {current && <><MusicRow item={current} /><Button label="Share for 15 minutes" disabled={busy} onPress={() => void run(() => change(current))} /></>}
    </Card>}
    {user && <>{updates}{error ? <Button label="Retry activity" onPress={reload} /> : !data ? <Loading label="Checking activity…" /> :
      listeners.length ? listeners.map(row => <Card key={row.user.id}>
        <T v="headline">{row.user.id === user.id ? 'You' : row.user.handle}{row.user.bot ? ' · Bot' : ''} · {Math.ceil((row.expires - now) / 60000)} min left</T>
        <MusicRow item={row.item} onPress={() => { rememberItem(row.item); router.push(`/item/${encodeURIComponent(row.item.id)}`); }} />
        {row.user.id === user.id && <Button label="Stop sharing" size="sm" variant="secondary" disabled={busy} onPress={() => void run(() => change())} />}
      </Card>) : <EmptyState icon="headset-outline" title="Quiet for now" text="When people you follow share a record, it’ll appear here." />}
      <MusicPicker title="Share for 15 minutes" visible={pick} onClose={() => setPick(false)} spotifyConnected={spotifyConnected} onPick={item => void run(() => change(item))} /></>}
  </View>;
}

function News() {
  const { data, error, reload } = useRemote<{ stories: { url: string; title: string; date: number }[] }>('/pulse/news');
  const { c } = useTheme();
  const { run } = useActionTask();
  return <><SectionHeader title="Pitchfork" action={{ label: 'Refresh', onPress: reload }} />
    {error ? <T>{error}</T> : !data ? <Loading label="Checking headlines…" /> : data.stories.map((s, i) =>
      <Tap key={s.url} onPress={() => void run(() => Linking.openURL(s.url))} style={{ paddingVertical: 18, borderBottomColor: c.hairline, borderBottomWidth: 1, gap: 6 }}>
        <T tone="secondary" v="footnote">{new Date(s.date).toLocaleDateString()}  ↗</T>
        <T v={i ? 'headline' : 'title2'}>{s.title}</T>
      </Tap>)}</>;
}

export default function Pulse() {
  const { artistId, channel } = useLocalSearchParams<{ artistId?: string; channel?: string }>();
  const { user, spotifyConnected } = useSession();
  const { itemFor, rememberItem } = useAppActions();
  const [tab, setTab] = useState<Channel>(channel === 'playing' || channel === 'news' ? channel : 'rooms');
  const [manualArtist, setManualArtist] = useState<MusicItem | null | undefined>(undefined);
  const [fetchedArtist, setFetchedArtist] = useState<{ id: string; item: MusicItem | null } | null>(null);
  const [pick, setPick] = useState(false);
  const cachedArtist = artistId ? itemFor(artistId) : undefined;

  // Fallback fetch when deep-linked directly to /pulse?artistId=... and the item isn't cached in memory.
  useEffect(() => {
    if (!artistId || cachedArtist) return;
    const controller = new AbortController();
    api<{ item: MusicItem | null }>(`/items/${encodeURIComponent(artistId)}`, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          if (res.item) rememberItem(res.item);
          setFetchedArtist({ id: artistId, item: res.item });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFetchedArtist({ id: artistId, item: null });
      });
    return () => controller.abort();
  }, [artistId, cachedArtist, rememberItem]);

  const artist = manualArtist !== undefined
    ? (manualArtist ?? undefined)
    : cachedArtist ?? (artistId && fetchedArtist?.id === artistId ? fetchedArtist.item ?? undefined : undefined);
  const loadingArtist = !artist && manualArtist === undefined && !!artistId && fetchedArtist?.id !== artistId;

  const artists = useMemo(
    () => [...new Map([...(user?.favoriteArtists || []), ...starterArtists].map(a => [a.id, a])).values()],
    [user?.favoriteArtists],
  );
  return <Screen back title="Pulse" large>
    <Chips options={[...channels]} value={tab} onChange={setTab} style={{ marginBottom: space.lg }} />
    <Animated.View key={tab} entering={FadeInDown.duration(230)}>
      {tab === 'news' ? <News /> : tab === 'playing' ? <Playing key={user?.id} /> : <>
        <Button label={artist ? 'All artist rooms' : 'Find an artist'} icon={artist ? 'arrow-back' : 'search'} variant={artist ? 'secondary' : 'primary'} onPress={() => artist ? setManualArtist(null) : setPick(true)} style={{ marginBottom: 18 }} />
        {artist ? <Room key={artist.id + user?.id} artist={artist} /> : loadingArtist ? <Loading label="Opening room…" /> : <Card padded={false}>{artists.map(a => <MusicRow key={a.id} item={a} onPress={() => setManualArtist(a)} trailing={<Ionicons name="chatbubbles-outline" size={22} color="#89898F" />} />)}</Card>}
        <MusicPicker visible={pick} onClose={() => setPick(false)} onPick={a => { setManualArtist(a); setPick(false); }} kinds={['artist']} title="Find a room" spotifyConnected={spotifyConnected} />
      </>}
    </Animated.View>
  </Screen>;
}
