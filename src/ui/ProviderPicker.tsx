import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { apiSessionEpoch } from '../lib/api';
import { appleEnabled, connectApple, disconnectApple, Playlist, playlists, Provider, tracks } from '../lib/providerPlaylists';
import type { MusicItem } from '../lib/types';
import { useApp } from '../store/AppContext';
import { useTask } from './forms';
import { Button, Card, ListRow, T } from './primitives';
import { space } from './theme';

export function ProviderPicker({ limit, choose, disabled }: { limit: number; choose: (name: string, items: MusicItem[]) => void; disabled: boolean }) {
  const { spotifyConnected } = useApp(), { busy, run } = useTask();
  const [page, setPage] = useState<{ provider: Provider; items: Playlist[]; nextOffset: number | null }>();
  useEffect(() => () => { if (page?.provider === 'Apple Music') void disconnectApple().catch(() => {}); }, [page?.provider]);
  const locked = busy || disabled;
  const open = async (provider: Provider, offset = 0) => {
    const epoch = apiSessionEpoch();
    if (provider === 'Apple Music' && !offset) await connectApple();
    try {
      const result = await playlists(provider, offset);
      if (epoch !== apiSessionEpoch()) {
        if (provider === 'Apple Music') await disconnectApple();
        return;
      }
      setPage({ ...result, provider, items: [...(offset ? page?.items || [] : []), ...result.items] });
    } catch (e) {
      if (provider === 'Apple Music' && !offset) await disconnectApple();
      throw e;
    }
  };
  if (!appleEnabled && !spotifyConnected) return null;
  return <View style={{ gap: 8, marginBottom: space.md }}>
    {!page ? <>
      {spotifyConnected && <Button variant="secondary" label="My Spotify playlists" disabled={locked} onPress={() => void run(() => open('Spotify'))} />}
      {appleEnabled && <Button variant="secondary" label="Connect Apple Music" disabled={locked} onPress={() => void run(() => open('Apple Music'))} />}
    </> : <>
      <T v="headline">{page.provider} · Choose a playlist</T>
      <T v="footnote" tone="secondary">Import up to {limit} unique tracks. Review your picks and visibility before publishing. Local files may be skipped.</T>
      <Button size="sm" variant="plain" label={page.provider === 'Apple Music' ? 'Close & disconnect' : 'Close playlists'} disabled={locked} onPress={() => setPage(undefined)} />
      <Card padded={false}>{page.items.map(list => <ListRow key={list.id} title={list.name} disabled={locked} onPress={() => void run(async () => {
        const epoch = apiSessionEpoch();
        const items = await tracks(page.provider, list.id, limit);
        if (apiSessionEpoch() === epoch) { choose(list.name.slice(0, 100), items); setPage(undefined); }
      })} />)}</Card>
      {!page.items.length && <T tone="secondary">No playlists found.</T>}
      {page.nextOffset !== null && <Button label="More playlists" variant="plain" disabled={locked} onPress={() => void run(() => open(page.provider, page.nextOffset!))} />}
    </>}
    {busy && <T tone="secondary">Checking your library…</T>}
  </View>;
}
