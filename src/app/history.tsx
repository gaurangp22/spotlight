import { router } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { api, errorMessage } from '../lib/api';
import { MusicItem } from '../lib/types';
import { useAppActions, useSession } from '../store/AppContext';
import { ListScreen, MusicRow, Screen } from '../ui/components';
import { haptic } from '../ui/haptics';
import { MusicPicker } from '../ui/MusicPicker';
import { usePages } from '../ui/pages';
import { Button, Card, Dialog, EmptyState, T } from '../ui/primitives';
import { space } from '../ui/theme';

type Play = { id?: string; item: MusicItem; playedAt: string };
const keyExtractor = (play: Play, i: number) => `${play.id ?? play.item.id}:${play.playedAt}:${i}`;

export default function History() {
  const { user, spotifyConnected } = useSession();
  const { rememberItem, setNotice } = useAppActions();
  const pages = usePages<Play>('/history', 'plays', !!user);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);
  const [picking, setPicking] = useState(false), [clearing, setClearing] = useState(false);

  const onEndReached = useCallback(() => {
    if (pages.hasMore && !pages.busy && !pages.error) void pages.loadMore();
  }, [pages]);

  const renderItem = useCallback(({ item: play }: { item: Play }) => (
    <Card padded={false} style={{ paddingHorizontal: space.md, marginBottom: space.md }}>
      <MusicRow item={play.item} onPress={() => { rememberItem(play.item); router.push(`/item/${encodeURIComponent(play.item.id)}`); }} />
      <T v="caption" tone="secondary" style={{ marginBottom: space.md }}>Logged {new Date(play.playedAt).toLocaleString()}</T>
    </Card>
  ), [rememberItem]);

  const header = useMemo(() => <View>
    <T v="subhead" tone="secondary" style={{ marginBottom: space.lg }}>A private record of music you choose to log. Riffs doesn’t track playback in another app.</T>
    <Button label="Log a listen" icon="add" onPress={() => setPicking(true)} style={{ marginBottom: space.lg }} />
    {!!pages.error && <Card style={{ marginBottom: space.md }}><T>{pages.error}</T><Button label="Try again" onPress={pages.reload} /></Card>}
  </View>, [pages.error, pages.reload]);

  const empty = useMemo(() => (
    !pages.loading && !pages.error
      ? <Card><EmptyState icon="headset-outline" title="What did you listen to?" text="Log a song or album to start your diary. Your diary also helps tune For You." /></Card>
      : null
  ), [pages.loading, pages.error]);

  const footer = useMemo(() => <View>
    {pages.hasMore && <Button label="Earlier listens" variant="secondary" loading={pages.busy} onPress={() => void pages.loadMore()} />}
    {!!pages.rows.length && <Button label="Clear diary" variant="plain" onPress={() => setClearing(true)} />}
    <MusicPicker spotifyConnected={spotifyConnected} visible={picking} onClose={() => setPicking(false)} onPick={(item) => void run(async () => { await api('/history', { method: 'POST', body: { item } }); setPicking(false); pages.reload(); })} />
    <Dialog visible={clearing} title="Clear your listening diary?" description="This removes all your logged listens. Ratings and saved music remain." confirmLabel="Clear diary" destructive busy={busy} onCancel={() => setClearing(false)} onConfirm={() => void run(async () => { await api('/history', { method: 'DELETE' }); setClearing(false); pages.reload(); })} />
  </View>, [pages, spotifyConnected, picking, run, clearing, busy]);

  if (!user) return <Screen back title="Listening diary" large>
    <T v="subhead" tone="secondary" style={{ marginBottom: space.lg }}>A private record of music you choose to log. Riffs doesn’t track playback in another app.</T>
    <Button label="Sign in" onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} />
  </Screen>;

  return <ListScreen back title="Listening diary" large data={pages.rows} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={pages.reload} refreshing={pages.loading} onEndReached={onEndReached} onEndReachedThreshold={0.6}
    initialNumToRender={10} maxToRenderPerBatch={10} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={footer} />;
}
