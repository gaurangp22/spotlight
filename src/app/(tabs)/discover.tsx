import { Spotlight } from '../../ui/Spotlight';
import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import { errorMessage } from '../../lib/api';
import { activeKinds, categories } from '../../lib/categories';
import { searchCatalog } from '../../lib/music';
import { MusicItem, MusicKind, Profile, Ranking } from '../../lib/types';
import { InviteCard } from '../../ui/invite';
import { usePages } from '../../ui/pages';
import { useAppActions, useAppStatus, useSession, useSyncData } from '../../store/AppContext';
import { ListScreen, MusicRow, RankingCard, ScoreBadge } from '../../ui/components';
import { haptic } from '../../ui/haptics';
import { TasteTwinsRow } from '../../ui/equals';
import { StarterPick, useAvailableKinds, useStarterPicks } from '../../ui/MusicPicker';
import { Avatar, Button, Card, Chips, EmptyState, IconButton, Ionicons, ListRow, SearchField, Sheet, SectionHeader, T, BotBadge } from '../../ui/primitives';
import { gutter, space, useTheme } from '../../ui/theme';

type Scope = 'posts' | 'challenges' | MusicKind;
const EMPTY_POSTS: Ranking[] = [];
const keyExtractor = (ranking: Ranking) => ranking.id;

function parseScope(section: string | undefined, kinds: MusicKind[]): Scope {
  return section === 'challenges' || kinds.some((kind) => kind === section) ? (section as Scope) : 'posts';
}

/** Catalog results for one category, each opening that item's page. */
const CatalogResults = React.memo(function CatalogResults({ kind, query }: { kind: MusicKind; query: string }) {
  const { c } = useTheme();
  const { spotifyConnected, config } = useSession();
  const { ratingsByItemId } = useSyncData();
  const { rememberItem } = useAppActions();
  const term = query.trim();
  const key = `${kind}:${term}`;
  const [result, setResult] = useState<{ key: string; items: MusicItem[]; error: string }>({ key: '', items: [], error: '' });
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchCatalog(term, kind, { spotifyConnected, spotifyCatalog: !!config?.spotifyCatalog }, controller.signal)
        .then((items) => { if (active) setResult({ key, items, error: '' }); })
        .catch((e) => { if (active) setResult({ key, items: [], error: errorMessage(e) }); });
    }, 350);
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [key, term, kind, spotifyConnected, config?.spotifyCatalog]);
  const picks = useStarterPicks(kind), starter = picks.items;
  // Basis names come lowercased from the taste profile ("metal", "metallica").
  const basis = picks.basis.slice(0, 2).map((name) => name.replace(/(^|[\s/-])\S/g, (m) => m.toUpperCase())).join(' · ');
  if (term.length < 2 && !starter.length) return <Card style={{ marginTop: space.lg }}><EmptyState icon={categories[kind].icon} title={`Find ${categories[kind].empty}`} text={`Search for ${categories[kind].empty}, then rate, review, or add them to a pod.`} /></Card>;
  if (term.length >= 2 && result.key !== key) return <ActivityIndicator color={c.secondary} style={{ marginTop: space.xxl }} />;
  if (term.length >= 2 && (result.error || !result.items.length)) return <Card style={{ marginTop: space.lg }}><T v="subhead" tone="secondary">{result.error || 'Nothing found. Try a shorter title or the creator’s name.'}</T></Card>;
  const items = term.length < 2 ? starter : result.items;
  return <>{term.length < 2 && <SectionHeader title={picks.personalized ? 'Picked for you' : 'Popular right now'} detail={picks.personalized && basis ? basis : 'View details'} />}<Card padded={false} style={{ marginTop: term.length < 2 ? 0 : space.lg, paddingLeft: space.md, paddingRight: space.md }}>
    {items.map((item, index) => {
      const mine = ratingsByItemId.get(item.id);
      return <MusicRow key={item.id} item={item} note={term.length < 2 ? (item as StarterPick).reason : undefined} separator={index < items.length - 1}
        onPress={() => { rememberItem(item); router.push(`/item/${encodeURIComponent(item.id)}`); }}
        trailing={mine ? <ScoreBadge score={mine.score} size={32} /> : <Ionicons name="chevron-forward" size={17} color={c.tertiary} />} />;
    })}
  </Card></>;
});

/** A person to follow: avatar, name, handle, and a follow button. */
const PersonCard = React.memo(function PersonCard({ person, busy, onFollow }: { person: Profile; busy: boolean; onFollow: (person: Profile) => void }) {
  const { followingSet } = useSyncData();
  const followed = followingSet.has(person.handle);
  return <Card style={{ width: 138, alignItems: 'center', gap: space.xs }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`View ${person.name}'s profile`} onPress={() => router.push(`/person/${person.handle.slice(1)}`)} style={{ alignItems: 'center', alignSelf: 'stretch', gap: space.xs }}>
      <Avatar name={person.name} seed={person.handle} uri={person.avatar} size={60} />
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.xs, maxWidth: '100%' }}><T v="headline" numberOfLines={1} center style={{ flexShrink: 1 }}>{person.name}</T>{person.bot && <BotBadge />}</View>
      <T v="footnote" tone="secondary" numberOfLines={1}>{person.handle}</T>
    </Pressable>
    <Button label={followed ? 'Following' : 'Follow'} size="sm" variant={followed ? 'secondary' : 'primary'} icon={followed ? 'checkmark' : 'add'} disabled={busy}
      style={{ marginTop: space.sm, alignSelf: 'stretch' }} onPress={() => onFollow(person)} />
  </Card>;
});

const PeopleRail = React.memo(function PeopleRail({ people, busy, onFollow }: { people: Profile[]; busy: boolean; onFollow: (person: Profile) => void }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter }} contentContainerStyle={{ paddingHorizontal: gutter, gap: space.md, paddingBottom: space.xs }}>
    {people.map((person) => <PersonCard key={person.id} person={person} busy={busy} onFollow={onFollow} />)}
  </ScrollView>;
});

export default function DiscoverScreen() {
  const { user } = useSession();
  const { postsById } = useSyncData();
  const { refreshing } = useAppStatus();
  const { toggleFollow, refresh, setNotice } = useAppActions();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (error) { haptic.warn(); setNotice(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  const kinds = useAvailableKinds(activeKinds);
  const [browse, setBrowse] = useState(false);
  const [query, setQuery] = useState('');
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [lastSection, setLastSection] = useState(section);
  const [chosenScope, setScope] = useState<Scope>(() => parseScope(section, kinds));
  if (section !== lastSection) {
    setLastSection(section);
    if (section) setScope(parseScope(section, kinds));
  }
  const scope: Scope = chosenScope === 'posts' || chosenScope === 'challenges' || kinds.includes(chosenScope) ? chosenScope : 'posts';
  const isCatalog = scope !== 'posts' && scope !== 'challenges';
  const challenges = scope === 'challenges';

  // People and post search waits for a pause in typing instead of firing on every keystroke.
  const [q, setQ] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQ(query.trim().toLowerCase()), 300); return () => clearTimeout(timer); }, [query]);
  const peoplePages = usePages<Profile>(`/people?q=${encodeURIComponent(q)}`, 'people', scope === 'posts');
  const postPages = usePages<Ranking>(`/feed?mode=${challenges ? 'challenges' : 'recent'}&q=${encodeURIComponent(q)}`, 'posts', !isCatalog);
  const matches = useMemo(() => peoplePages.rows.filter((p) => p.id !== user?.id), [peoplePages.rows, user?.id]);
  const follow = useCallback((person: Profile) => {
    if (user) void run(() => toggleFollow(person.handle));
    else router.push('/auth');
  }, [run, toggleFollow, user]);
  const options = useMemo(
    () => [{ value: 'posts' as Scope, label: 'Social' }, { value: 'challenges' as Scope, label: 'Challenges' }, ...kinds.map((kind) => ({ value: kind as Scope, label: categories[kind].plural, icon: categories[kind].icon }))],
    [kinds],
  );

  const onRefresh = useCallback(() => {
    peoplePages.reload();
    postPages.reload();
    void refresh();
  }, [peoplePages, postPages, refresh]);

  const onEndReached = useCallback(() => {
    if (!isCatalog && postPages.hasMore && !postPages.busy && !postPages.error) void postPages.loadMore();
  }, [isCatalog, postPages]);

  const renderItem = useCallback(({ item: ranking }: { item: Ranking }) => (
    <RankingCard ranking={postsById.get(ranking.id) || ranking} />
  ), [postsById]);

  const listData = isCatalog ? EMPTY_POSTS : postPages.rows;

  const header = useMemo(() => <View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}><SearchField value={query} onChangeText={setQuery} placeholder={challenges ? 'Search top fives' : scope === 'posts' ? 'People, posts, artists' : `Search ${categories[scope].empty}`} /></View>
      <IconButton icon="grid-outline" label="All categories" size={44} onPress={() => setBrowse(true)} />
    </View>
    <Chips value={scope} onChange={setScope} options={options} style={{ marginTop: space.md }} />

    {!isCatalog && <>
      {!challenges && <>
        {!q && <View style={{ marginTop: space.lg }}><Spotlight title="Listening clubs" subtitle="One album a week. Compare notes with other fans." action="Explore" onPress={() => router.push('/clubs')} /></View>}
        {!q && <View style={{ flexDirection: 'row', gap: 6, marginTop: space.md }}>
          <Button label="Rooms" size="sm" variant="secondary" style={{ flex: 1 }} onPress={() => router.push('/pulse')} />
          <Button label="Now playing" size="sm" variant="secondary" style={{ flex: 1.55, paddingHorizontal: 6 }} onPress={() => router.push('/pulse?channel=playing')} />
          <Button label="News" size="sm" variant="secondary" style={{ flex: 1 }} onPress={() => router.push('/pulse?channel=news')} />
        </View>}
        {!q && <TasteTwinsRow />}
        <SectionHeader title={q ? 'People' : 'People to discover'} />
        {matches.length ? <PeopleRail people={matches} busy={busy} onFollow={follow} /> : q ? <Card><T v="subhead" tone="secondary">No people match that search.</T></Card> : <InviteCard />}
        {peoplePages.hasMore && <Button label="More people" variant="secondary" loading={peoplePages.busy} onPress={() => void peoplePages.loadMore()} />}
        {!!peoplePages.error && <Button label="Retry people" variant="secondary" onPress={peoplePages.reload} />}
      </>}
      {challenges && !q && <View style={{ marginTop: space.lg }}><Spotlight title="Daily trivia" subtitle="Match five songs to their artists. Earn a badge for a perfect round." action="Play trivia" onPress={() => router.push('/trivia')} /></View>}
      <SectionHeader title={challenges ? 'Guess the top 5' : 'The conversation'} />
    </>}
  </View>, [query, challenges, scope, options, isCatalog, q, matches, busy, follow, peoplePages]);

  const empty = useMemo(() => {
    if (isCatalog) return <CatalogResults kind={scope} query={query} />;
    if (postPages.loading) return <ActivityIndicator />;
    if (postPages.error) return null;
    return <Card><EmptyState icon="search" title={challenges ? 'No challenges found' : 'Nothing matches'}
      text={challenges ? 'Try another search or make a top five for your friends.' : 'Try a shorter search or choose a category.'}
      action={<Button label={challenges ? 'Create a challenge' : 'Rate something'} variant="tinted" inline onPress={() => router.push(challenges ? '/(tabs)/create' : '/rate')} />} /></Card>;
  }, [isCatalog, scope, query, postPages.loading, postPages.error, challenges]);

  const footer = useMemo(() => <View>
    {!isCatalog && !!postPages.error && <Card><T>{postPages.error}</T><Button label="Retry posts" onPress={postPages.reload} /></Card>}
    {!isCatalog && postPages.hasMore && <Button label="More posts" variant="secondary" loading={postPages.busy} onPress={() => void postPages.loadMore()} />}
    <View style={{ height: space.md }} />
    {browse && <Sheet title="Browse by category" visible onClose={() => setBrowse(false)}>
      <ScrollView contentContainerStyle={{ padding: space.lg }}>
        <Card padded={false}>{kinds.map(kind => <ListRow key={kind} icon={categories[kind].icon} iconColor={categories[kind].tint} title={categories[kind].plural} onPress={() => { setScope(kind); setBrowse(false); }} />)}</Card>
      </ScrollView>
    </Sheet>}
  </View>, [isCatalog, postPages, browse, kinds]);

  return <ListScreen tab title="Discover" large data={listData} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={onRefresh} refreshing={refreshing} onEndReached={onEndReached} onEndReachedThreshold={0.6}
    initialNumToRender={5} maxToRenderPerBatch={5} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={footer} />;
}
