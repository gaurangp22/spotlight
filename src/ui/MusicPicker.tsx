import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, View } from 'react-native';
import { errorMessage } from '../lib/api';
import { activeKinds, categories } from '../lib/categories';
import { searchCatalog, storefront } from '../lib/music';
import { starterAlbums, starterArtists, starterSongs } from '../lib/starter';
import { MusicItem, MusicKind } from '../lib/types';
import { rotation } from '../lib/rotation';
import { useAppActions, useSession, useSyncData } from '../store/AppContext';
import { MusicRow } from './components';
import { haptic } from './haptics';
import { useRemote } from './remote';
import { Button, Chips, Ionicons, SearchField, Segmented, Sheet, T } from './primitives';
import { gutter, space, useTheme } from './theme';

/** Categories shown in the app and searchable on this server. */
export function useAvailableKinds(kinds: MusicKind[]) {
  const { config } = useSession();
  const movieEnabled = !!config?.catalog.movie;
  const sig = kinds.join(',');
  return useMemo(
    () => (sig ? (sig.split(',') as MusicKind[]) : []).filter((kind) => activeKinds.includes(kind) && (kind !== 'movie' || movieEnabled)),
    [sig, movieEnabled],
  );
}

/** A starter pick, with why it was chosen when personalised ("Because you rated Metallica"). */
export type StarterPick = MusicItem & { reason?: string };

/**
 * What to show before someone searches: picks built from their taste when signed in and the server has
 * enough signal, otherwise the stock popular list.
 */
export function useStarterPicks(kind: MusicKind, enabled = true) {
  const { user } = useSession();
  const { ratings } = useSyncData();
  const musical = kind === 'song' || kind === 'album';
  const { data, loading } = useRemote<{ items: StarterPick[]; personalized: boolean; basis: string[] }>(`/recommendations?${new URLSearchParams({ kind, country: storefront() })}`, enabled && !!user && musical);
  const stock = kind === 'song' ? starterSongs : kind === 'album' ? starterAlbums : kind === 'artist' ? starterArtists : [];
  const personalized = !!(user && musical && data?.personalized && data.items.length);
  const pool = personalized ? data.items : stock;
  const items = useMemo(() => user ? rotation(pool, user.favoriteArtists || [], ratings) : pool, [pool, user, ratings]);
  return { items: items as StarterPick[], personalized, basis: personalized ? data.basis : [] as string[], loading };
}

type MusicPickerProps = {
  visible: boolean; onClose: () => void; selected?: MusicItem[]; onToggle?: (item: MusicItem) => void; onPick?: (item: MusicItem) => void;
  spotifyConnected: boolean; songsOnly?: boolean; limit?: number; kinds?: MusicKind[]; title?: string; initialQuery?: string; initialKind?: MusicKind;
};

const DEFAULT_KINDS: MusicKind[] = ['song', 'album'];
const DEFAULT_SELECTED: MusicItem[] = [];
const keyExtractor = (item: MusicItem) => item.id;

/**
 * Full-height catalog search. Tapping a result toggles it in or out of the selection; with `single`,
 * it picks that one item and closes. Thin shell avoids mounting hooks/FlatList when closed.
 */
export function MusicPicker(props: MusicPickerProps) {
  if (!props.visible) return null;
  return <MusicPickerInner {...props} />;
}

function MusicPickerInner({ visible, onClose, selected = DEFAULT_SELECTED, onToggle, onPick, spotifyConnected, songsOnly = false, limit = 100, kinds: wanted = DEFAULT_KINDS, title = 'Add music', initialQuery = '', initialKind }: MusicPickerProps) {
  const { c } = useTheme();
  const { config } = useSession();
  const { rememberItem } = useAppActions();
  const kinds = useAvailableKinds(songsOnly ? ['song'] : wanted);
  const [query, setQuery] = useState(initialQuery);
  const [chosenKind, setKind] = useState<MusicKind>(initialKind ?? kinds[0] ?? 'song');
  const kind = kinds.includes(chosenKind) ? chosenKind : kinds[0] ?? 'song';
  const term = query.trim();
  const spotifyCatalog = !!config?.spotifyCatalog;
  const key = `${spotifyConnected ? 'spotify' : spotifyCatalog ? 'server' : 'catalog'}:${kind}:${term}`;
  // The last completed search; anything that doesn't match the current key is stale.
  const [search, setSearch] = useState<{ key: string; items: MusicItem[]; error: string }>({ key: '', items: [], error: '' });

  useEffect(() => {
    if (!visible || term.length < 2) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchCatalog(term, kind, { spotifyConnected, spotifyCatalog }, controller.signal)
        .then((items) => { if (active) setSearch({ key, items, error: '' }); })
        .catch((e) => { if (active) setSearch({ key, items: [], error: errorMessage(e) }); });
    }, 350);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [key, term, kind, visible, spotifyConnected, spotifyCatalog]);
  const fresh = search.key === key;
  const loading = term.length >= 2 && !fresh;
  const results = fresh ? search.items : [];
  const error = fresh ? search.error : '';

  const ids = useMemo(() => new Set(selected.map((item) => item.id)), [selected]);
  const full = !onPick && selected.length >= limit;
  const starter = useStarterPicks(kind, visible);
  const data = term.length < 2 ? starter.items : results;
  const choose = useCallback((item: MusicItem) => {
    rememberItem(item);
    if (onPick) { haptic.select(); onPick(item); setQuery(''); return; }
    const chosen = ids.has(item.id);
    if (!chosen && full) { haptic.warn(); return; }
    haptic.select(); onToggle?.(item);
  }, [full, ids, onPick, onToggle, rememberItem]);
  const options = useMemo(() => kinds.map((value) => ({ value, label: categories[value].plural, icon: categories[value].icon })), [kinds]);

  const renderItem = useCallback(({ item }: { item: MusicItem }) => {
    const chosen = ids.has(item.id);
    return <MusicRow item={item} note={term.length < 2 ? (item as StarterPick).reason : undefined} onPress={() => choose(item)}
      trailing={<Ionicons name={onPick ? 'chevron-forward' : chosen ? 'checkmark-circle' : 'add-circle-outline'} size={onPick ? 18 : 26} color={chosen ? c.accent : full || onPick ? c.tertiary : c.secondary} accessibilityLabel={onPick ? 'Choose' : chosen ? 'Selected' : 'Add'} />} />;
  }, [c.accent, c.secondary, c.tertiary, choose, full, ids, onPick, term.length]);

  return <Sheet visible={visible} onClose={onClose} title={title}
    action={onPick ? undefined : <Button label={selected.length ? `Done · ${selected.length} selected` : 'Done'} onPress={onClose} />}>
    <View style={{ paddingHorizontal: gutter, gap: space.md, paddingBottom: space.sm }}>
      <SearchField value={query} onChangeText={setQuery} placeholder={categories[kind].placeholder} autoFocus />
      {kinds.length > 1 && (kinds.length > 3
        ? <Chips value={kind} onChange={setKind} options={options} />
        : <Segmented value={kind} onChange={setKind} options={options} />)}
      <T v="overline" tone="secondary">{term.length < 2 ? (data.length ? (starter.personalized ? 'Picked for you' : 'Popular picks') : `Search ${categories[kind].empty}`) : loading ? 'Searching…' : `${results.length} results`}</T>
    </View>
    <FlatList data={data} keyExtractor={keyExtractor} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      initialNumToRender={10} maxToRenderPerBatch={10} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
      contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: space.xxl }}
      ListEmptyComponent={loading ? <ActivityIndicator color={c.secondary} style={{ marginTop: space.xxl }} />
        : <View style={{ paddingVertical: space.xxxl, alignItems: 'center', gap: space.sm }}>
          <Ionicons name={error ? 'cloud-offline-outline' : categories[kind].icon} size={28} color={c.tertiary} />
          <T v="subhead" tone="secondary" center>{error || (term.length < 2 ? `Type at least two letters to find ${categories[kind].empty}.` : 'Nothing found. Try a shorter title or the creator’s name.')}</T>
        </View>}
      renderItem={renderItem} />
    {full && <T v="footnote" tone="secondary" center style={{ paddingBottom: space.sm }}>You’ve reached the limit of {limit} picks.</T>}
  </Sheet>;
}
