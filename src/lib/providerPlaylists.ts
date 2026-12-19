import { Platform } from 'react-native';
import { api } from './api';
import type { MusicItem } from './types';

export type Provider = 'Spotify' | 'Apple Music';
export type Playlist = { id: string; name: string };
type AppleResource = {
  id: string; type: string;
  attributes?: { name?: string; artistName?: string; albumName?: string; artwork?: { url: string }; playParams?: { catalogId?: string } };
};
type MusicKit = {
  configure: (config: object) => Promise<{
    authorize(): Promise<string>;
    unauthorize(): Promise<void>;
    api: { music(path: string, params: object): Promise<{ data: { data: AppleResource[]; next?: string } }> };
  }>;
};

// Public, origin-restricted MusicKit developer token only. The signing key stays off the client.
const developerToken = process.env.EXPO_PUBLIC_MUSICKIT_TOKEN;
export const appleEnabled = Platform.OS === 'web' && !!developerToken;
let kit: Awaited<ReturnType<MusicKit['configure']>> | undefined;

export async function connectApple() {
  if (!appleEnabled) throw new Error('Apple Music is unavailable on this device.');
  const page = window as Window & { MusicKit?: MusicKit };
  if (!page.MusicKit) await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const clean = () => { clearTimeout(timeout); document.removeEventListener('musickitloaded', ready); };
    const ready = () => { clean(); resolve(); };
    const failure = () => { clean(); script.remove(); reject(new Error('Apple Music could not load. Try a public link instead.')); };
    const timeout = setTimeout(failure, 12000);
    document.addEventListener('musickitloaded', ready);
    script.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js';
    script.onerror = failure;
    document.head.appendChild(script);
  });
  if (!page.MusicKit) throw new Error('Apple Music is unavailable.');
  kit ??= await page.MusicKit.configure({ developerToken, app: { name: 'Riffs', build: '2.0.0' } });
  await kit.authorize();
}

export async function disconnectApple() {
  if (kit) await kit.unauthorize();
}

async function apple(path: string, offset: number) {
  if (!kit) throw new Error('Reconnect Apple Music.');
  const { data } = await kit.api.music('/v1/me/library/playlists' + path, { limit: 50, offset });
  return { rows: data.data, nextOffset: data.next && data.data.length ? offset + data.data.length : null };
}

export async function playlists(provider: Provider, offset: number) {
  if (provider === 'Spotify') return api<{ items: Playlist[]; nextOffset: number | null }>('/spotify/playlists?offset=' + offset);
  const { rows, nextOffset } = await apple('', offset);
  return { items: rows.map(row => ({ id: row.id, name: row.attributes?.name || 'Untitled playlist' })), nextOffset };
}

async function page(provider: Provider, id: string, offset: number) {
  if (provider === 'Spotify') return api<{ items: MusicItem[]; nextOffset: number | null }>('/spotify/playlists/' + encodeURIComponent(id) + '?offset=' + offset);
  const { rows, nextOffset } = await apple('/' + encodeURIComponent(id) + '/tracks', offset);
  const items = rows.flatMap((row): MusicItem[] => {
    const info = row.attributes;
    const catalogId = row.type === 'songs' ? row.id : info?.playParams?.catalogId;
    // Never publish a private Apple library ID or a local file reference.
    if (!catalogId || !/^\d+$/.test(catalogId) || !info?.artistName || !info.name) return [];
    const image = info.artwork?.url.replace('{w}', '600').replace('{h}', '600');
    return [{ kind: 'song', id: 'song-' + catalogId, title: info.name, artist: info.artistName, album: info.albumName,
      artwork: image?.startsWith('https://') ? image : undefined }];
  });
  return { items, nextOffset };
}

export async function tracks(provider: Provider, id: string, limit: number) {
  const result = new Map<string, MusicItem>();
  let offset = 0;
  for (let i = 0; i < 10; i++) {
    const batch = await page(provider, id, offset);
    for (const item of batch.items) result.set(item.id, item);
    if (result.size >= limit || batch.nextOffset === null || batch.nextOffset <= offset) break;
    offset = batch.nextOffset;
  }
  if (!result.size) throw new Error('No matching catalogue tracks. Try pasting a track list.');
  return [...result.values()].slice(0, limit);
}
