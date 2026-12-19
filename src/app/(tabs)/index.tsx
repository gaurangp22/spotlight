import { Image } from 'expo-image';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, Platform, Pressable, View } from 'react-native';
import { sizedArtworkUrl } from '../../lib/artwork';
import { useAppActions, useAppStatus, useDrafts, useSession, useSyncData } from '../../store/AppContext';
import { FeedCard, FeedPost } from '../../ui/FeedCard';
import { Today } from '../../ui/Today';
import { DailyDuel } from '../../ui/DailyDuel';
import { FeedSkeleton, ListScreen } from '../../ui/components';
import { StoryRail, UnderlineTabs } from '../../ui/equals';
import { usePages } from '../../ui/pages';
import { Avatar, Button, Card, EmptyState, IconButton, Ionicons, ListGroup, ListRow, T } from '../../ui/primitives';
import { curve, radius, shadow, space, useTheme } from '../../ui/theme';

const EMPTY_FEED: FeedPost[] = [];
const HOME_TABS: { value: 'you' | 'following' | 'hot'; label: string }[] = [
  { value: 'you', label: 'For you' },
  { value: 'following', label: 'Following' },
  { value: 'hot', label: 'Trending' },
];
const keyExtractor = (post: FeedPost) => post.id;

/** One line to start a take, with quick routes to a poll or a rating. */
const Composer = React.memo(function Composer() {
  const { c } = useTheme();
  const { user } = useSession();
  const { takeDraft } = useDrafts();
  const { startTake } = useAppActions();
  const hasTake = takeDraft.items.length > 0 || !!takeDraft.title.trim();
  return <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, marginBottom: space.xl }}>
    <Avatar name={user?.name ?? 'You'} seed={user?.handle ?? 'guest'} uri={user?.avatar} size={40} />
    <Pressable accessibilityRole="button" accessibilityLabel={hasTake ? 'Continue your take' : 'Post a hot take'} onPress={() => { if (!hasTake) startTake(undefined, false); router.push('/take'); }} style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}>
      <T v="callout" tone="secondary" numberOfLines={1}>{hasTake ? 'Continue your take…' : 'What’s on repeat?'}</T>
    </Pressable>
    <IconButton icon="stats-chart" label="Start a poll" size={40} tone="secondary" onPress={() => { startTake(undefined, true); router.push('/take'); }} />
    <Pressable accessibilityRole="button" accessibilityLabel="Rate music" onPress={() => router.push('/rate')} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="star" size={18} color={c.onAccent} />
    </Pressable>
  </Card>;
});

/** Isolated draft resume row so typing in Builder doesn't re-render HomeScreen. */
const HomeDraftRow = React.memo(function HomeDraftRow() {
  const { draft } = useDrafts();
  const hasDraft = draft.items.length > 0 || !!draft.title.trim();
  if (!hasDraft) return null;
  return <ListGroup style={{ marginTop: 0, marginBottom: space.lg }}>
    <ListRow icon="create-outline" title={draft.title.trim() || 'Untitled ranking'} subtitle={`Draft · ${draft.items.length} picks on this device`} onPress={() => router.push('/builder')} />
  </ListGroup>;
});

export default function HomeScreen() {
  const { c } = useTheme();
  const { user } = useSession();
  const { allRankings, followingSet, people, postsById } = useSyncData();
  const { refreshing, unread, connected } = useAppStatus();
  const { refresh } = useAppActions();
  const duel = useRef<{ reload: () => void }>(null);
  const [revision, setRevision] = useState(0);
  const updateToday = useCallback(() => setRevision(n => n + 1), []);
  const [tab, setTab] = useState<'you' | 'following' | 'hot'>('you');
  const visible = useMemo(() => allRankings.filter((post) => post.visibility !== 'private'), [allRankings]);
  const pages = usePages<FeedPost>(`/feed?mode=${tab}`, 'posts', tab !== 'following' || !!user);
  const feed = tab === 'following' && !user ? EMPTY_FEED : pages.rows;
  const circle = useMemo(() => people.filter((person) => followingSet.has(person.handle)), [people, followingSet]);

  // Prefetch visible feed covers and tiny blurred GlassTile backdrops so scrolling stays crisp.
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    if (!feed.length) return;
    const scale = PixelRatio.get();
    const urls: string[] = [];
    for (const post of feed.slice(0, 12)) {
      const covers = post.kind === 'review' || post.kind === 'take' ? post.items.slice(0, 1) : post.kind === 'pod' ? post.items.slice(0, 4) : post.items.slice(0, 3);
      for (const item of covers) {
        if (!item.artwork) continue;
        const size = post.kind === 'review' ? 76 : post.kind === 'pod' ? 55 : 120;
        const coverUrl = sizedArtworkUrl(item.artwork, size * scale);
        if (coverUrl && !prefetched.current.has(coverUrl)) { prefetched.current.add(coverUrl); urls.push(coverUrl); }
        if (post.kind === 'review' || post.kind === 'take') {
          const blurUrl = sizedArtworkUrl(item.artwork, 100);
          if (blurUrl && !prefetched.current.has(blurUrl)) { prefetched.current.add(blurUrl); urls.push(blurUrl); }
        }
      }
    }
    if (prefetched.current.size > 200) prefetched.current.clear();
    if (urls.length) void Image.prefetch(urls).catch(() => {});
  }, [feed]);

  const onRefresh = useCallback(() => {
    duel.current?.reload();
    updateToday();
    pages.reload();
    void refresh();
  }, [pages, refresh, updateToday]);

  const onEndReached = useCallback(() => {
    if (pages.hasMore && !pages.busy && !pages.error) void pages.loadMore();
  }, [pages]);

  const renderItem = useCallback(({ item: post }: { item: FeedPost }) => (
    <FeedCard post={postsById.get(post.id) || post} reason={post.reason} feedback={post.feedback} tune={tab === 'you'} revision={pages.revision} />
  ), [postsById, tab, pages.revision]);

  const header = useMemo(() => <View>
    <View style={{ height: space.sm }} />
    <DailyDuel key={user?.id ?? 'guest'} ref={duel} onVote={updateToday} />
    <Today revision={revision} />
    {user && <StoryRail people={circle} posts={visible} />}
    {user && <Composer />}
    {user && !user.onboardingComplete && <Pressable accessibilityRole="button" accessibilityLabel="Set up your music profile" onPress={() => router.push('/onboarding')}
      style={[{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.lg, backgroundColor: c.surface, marginBottom: space.xl, ...curve }, shadow(c, 1)]}>
      <View style={{ width: 36, height: 36, borderRadius: 9, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', ...curve }}><Ionicons name="sparkles" size={19} color="#FFFFFF" /></View>
      <View style={{ flex: 1, gap: 2 }}><T v="headline">Make Riffs sound like you</T><T v="footnote" tone="secondary">Pick your favourite artists and rate a few tracks.</T></View>
      <Ionicons name="chevron-forward" size={18} color={c.tertiary} />
    </Pressable>}
    <UnderlineTabs value={tab} onChange={setTab} options={HOME_TABS} />
    <HomeDraftRow />
    {!connected && !refreshing && <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.lg, alignItems: 'center' }}><Ionicons name="cloud-offline-outline" size={18} color={c.secondary} /><T v="footnote" tone="secondary" style={{ flex: 1 }}>You’re offline. Pull to refresh when you’re connected.</T></View>}
  </View>, [user, updateToday, revision, circle, visible, c, tab, connected, refreshing]);

  const empty = useMemo(() => {
    if (tab === 'following' && !user) return <Card><EmptyState icon="people-outline" title="Find your circle" text="Sign in and follow people to see their latest music opinions here." action={<Button label="Sign in" inline onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} />} /></Card>;
    if (pages.loading) return <FeedSkeleton />;
    if (pages.error) return null;
    return <Card><EmptyState icon="musical-notes" title={tab === 'hot' ? 'No trends yet' : tab === 'following' ? 'Your circle is quiet' : 'Start the conversation'} text={tab === 'hot' ? 'Public posts with recent likes and conversations will appear here.' : tab === 'following' ? 'Follow people in Discover to bring their music into your feed.' : 'Be the first to share a take, rate an album, or build a pod.'}
      action={<Button label={tab === 'following' ? 'Find people' : 'Post a take'} inline onPress={() => router.push(tab === 'following' ? '/(tabs)/discover' : '/take')} />} /></Card>;
  }, [tab, user, pages.loading, pages.error]);

  const footer = useMemo(() => <View>
    {!!pages.error && <Card style={{ gap: space.md }}><T>{pages.error}</T><Button label="Try again" variant="secondary" onPress={pages.reload} /></Card>}
    {!pages.hasMore && feed.length > 0 && !pages.error && <View style={{ alignItems: 'center', paddingVertical: space.lg, gap: 8 }}>
      <Ionicons name="checkmark-circle-outline" size={26} color={c.accent} />
      <T weight="bold">{tab === 'hot' ? 'This week’s highlights' : 'You’re caught up'}</T>
      <Button label="Explore artist rooms" size="sm" variant="secondary" onPress={() => router.push('/pulse')} />
    </View>}
    {pages.hasMore && <Button label="More posts" variant="secondary" loading={pages.busy} onPress={() => void pages.loadMore()} />}
  </View>, [pages, feed.length, c.accent, tab]);

  return <ListScreen tab data={feed} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={onRefresh} refreshing={refreshing} onEndReached={onEndReached} onEndReachedThreshold={0.6}
    initialNumToRender={5} maxToRenderPerBatch={5} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={footer}
    right={user ? <IconButton icon="notifications-outline" label={unread ? `Activity, ${unread} unread` : 'Activity'} badge={unread > 0} onPress={() => router.push('/notifications')} />
      : <Button label="Sign in" size="sm" variant="inverse" inline onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} />} />;
}
