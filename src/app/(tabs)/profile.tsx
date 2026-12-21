import { router, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { activeKinds, categories, tiers } from '../../lib/categories';
import { MusicKind, Ranking, Rating } from '../../lib/types';
import { useAppActions, useAppStatus, useDrafts, useSession, useSyncData } from '../../store/AppContext';
import { ListScreen, RankingCard, Screen, ScoreBadge, TopFive } from '../../ui/components';
import { CoverWall, FavoriteArtists, TopArtists } from '../../ui/equals';
import { Artwork, Button, Card, Chips, EmptyState, IconButton, ListGroup, ListRow, Segmented, T } from '../../ui/primitives';
import { curve, radius, space, tints, useTheme } from '../../ui/theme';
import { Identity } from '../../ui/Spotlight';

type ProfileTab = 'posts' | 'ratings' | 'wall' | 'drafts';
type ProfileRow =
  | { type: 'post'; id: string; ranking: Ranking }
  | { type: 'tierHeader'; id: string; label: string; count: number }
  | { type: 'rating'; id: string; rating: Rating; first: boolean; last: boolean };

const EMPTY_ROWS: ProfileRow[] = [];
const keyExtractor = (row: ProfileRow) => row.id;

function parseTab(section: string | undefined): ProfileTab {
  return section === 'ratings' || section === 'drafts' || section === 'wall' ? section : 'posts';
}

const GuestDraftGroup = React.memo(function GuestDraftGroup() {
  const { draft } = useDrafts();
  const hasDraft = draft.items.length > 0 || !!draft.title.trim();
  if (!hasDraft) return null;
  return <ListGroup header="On this device"><ListRow icon="create-outline" title={draft.title.trim() || 'Untitled ranking'} subtitle="Draft" onPress={() => router.push('/builder')} /></ListGroup>;
});

const ProfileTabsBar = React.memo(function ProfileTabsBar({ tab, onChange }: { tab: ProfileTab; onChange: (value: ProfileTab) => void }) {
  const { draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods } = useDrafts();
  const hasDraft = draft.items.length > 0 || !!draft.title.trim();
  const hasMood = !!(moodDraft.title || moodDraft.tiles.length || moodDraft.items.length);
  const hasTake = !!(takeDraft.title || takeDraft.items.length);
  const draftCount = (hasDraft ? 1 : 0) + (hasMood ? 1 : 0) + (hasTake ? 1 : 0) + archivedDrafts.length + archivedTakes.length + archivedMoods.length;
  const options = useMemo(
    () => [
      { value: 'posts' as const, label: 'Posts' },
      { value: 'ratings' as const, label: 'Ratings' },
      { value: 'wall' as const, label: 'Library' },
      { value: 'drafts' as const, label: `Drafts${draftCount ? ` · ${draftCount}` : ''}` },
    ],
    [draftCount],
  );
  return <Segmented value={tab} onChange={onChange} style={{ marginTop: space.xxl, marginBottom: space.lg }} options={options} />;
});

const DraftsSection = React.memo(function DraftsSection() {
  const { draft, moodDraft, takeDraft, archivedDrafts, archivedTakes, archivedMoods } = useDrafts();
  const { openDraft, openTakeDraft, openMoodDraft } = useAppActions();
  const hasDraft = draft.items.length > 0 || !!draft.title.trim();
  const hasMood = !!(moodDraft.title || moodDraft.tiles.length || moodDraft.items.length);
  const hasTake = !!(takeDraft.title || takeDraft.items.length);
  const draftCount = (hasDraft ? 1 : 0) + (hasMood ? 1 : 0) + (hasTake ? 1 : 0) + archivedDrafts.length + archivedTakes.length + archivedMoods.length;
  if (!draftCount) return <Card><EmptyState icon="document-text-outline" title="No drafts" text="Anything you start but don’t publish is kept here." /></Card>;
  return <ListGroup style={{ marginTop: 0 }} footer="Drafts save automatically on this device and aren’t visible to anyone else.">
    {archivedTakes.map((entry) => <ListRow key={entry.id} icon="chatbubble-outline" title={entry.draft.title.trim() || 'Untitled take'} subtitle={entry.draft.poll ? 'Saved poll draft' : 'Saved take draft'} onPress={() => { openTakeDraft(entry.id); router.push('/take'); }} />)}
    {archivedMoods.map((entry) => <ListRow key={entry.id} icon="images-outline" title={entry.draft.title.trim() || 'Untitled mood board'} subtitle="Saved mood board draft" onPress={() => { openMoodDraft(entry.id); router.push('/moodboard'); }} />)}
    {hasTake && <ListRow icon="chatbubble-outline" title={takeDraft.title.trim() || 'Untitled take'} subtitle={takeDraft.poll ? 'Poll draft' : 'Take draft'} onPress={() => router.push('/take')} />}
    {hasDraft && <ListRow icon="create-outline" title={draft.title.trim() || 'Untitled ranking'} subtitle={`Current draft · ${draft.items.length} picks`} onPress={() => router.push('/builder')} />}
    {hasMood && <ListRow icon="images-outline" iconColor="#AF52DE" title={moodDraft.title.trim() || 'Untitled mood board'} subtitle="Mood board draft" onPress={() => router.push('/moodboard')} />}
    {archivedDrafts.map((entry) => <ListRow key={entry.id} icon="document-text-outline" iconColor="#8E8E93" title={entry.draft.title.trim() || 'Untitled ranking'} subtitle={`${entry.draft.items.length} picks`} onPress={() => { openDraft(entry.id); router.push('/builder'); }} />)}
  </ListGroup>;
});

export default function ProfileScreen() {
  const { c } = useTheme();
  const { user } = useSession();
  const { rankings, ratings } = useSyncData();
  const { refreshing, unread } = useAppStatus();
  const { refresh, rememberItem } = useAppActions();
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [lastSection, setLastSection] = useState(section);
  const [tab, setTab] = useState<ProfileTab>(() => parseTab(section));
  if (section !== lastSection) {
    setLastSection(section);
    if (section) setTab(parseTab(section));
  }

  const ratingsByKind = useMemo(() => {
    const map = new Map<MusicKind, Rating[]>();
    for (const r of ratings) {
      const bucket = map.get(r.category);
      if (bucket) bucket.push(r);
      else map.set(r.category, [r]);
    }
    return map;
  }, [ratings]);

  const rated = useMemo(() => activeKinds.filter((k) => (ratingsByKind.get(k)?.length ?? 0) > 0), [ratingsByKind]);
  const [chosenKind, setKind] = useState<MusicKind>(rated[0] ?? 'song');
  const kind = rated.includes(chosenKind) ? chosenKind : rated[0] ?? 'song';

  const coverWallItems = useMemo(
    () => [...ratings.filter((r) => r.tier === 2).sort((a, b) => b.score - a.score).map((r) => r.item), ...rankings.flatMap((post) => post.items)],
    [ratings, rankings],
  );

  const rows = useMemo<ProfileRow[]>(() => {
    if (!user) return EMPTY_ROWS;
    if (tab === 'posts') return rankings.map((ranking) => ({ type: 'post', id: ranking.id, ranking }));
    if (tab === 'ratings') {
      const listForKind = ratingsByKind.get(kind) ?? [];
      const out: ProfileRow[] = [];
      for (const t of tiers) {
        const list = listForKind.filter((r) => r.tier === t.value).sort((a, b) => a.position - b.position);
        if (!list.length) continue;
        out.push({ type: 'tierHeader', id: `tier:${kind}:${t.value}`, label: t.label, count: list.length });
        list.forEach((rating, i) => out.push({ type: 'rating', id: `rating:${rating.item.id}`, rating, first: i === 0, last: i === list.length - 1 }));
      }
      return out;
    }
    return EMPTY_ROWS;
  }, [user, tab, rankings, ratingsByKind, kind]);

  const kindOptions = useMemo(() => rated.map((k) => ({ value: k, label: categories[k].plural, icon: categories[k].icon })), [rated]);
  const onRefresh = useCallback(() => { void refresh(); }, [refresh]);

  const renderItem = useCallback(({ item }: { item: ProfileRow }) => {
    if (item.type === 'post') return <RankingCard ranking={item.ranking} />;
    if (item.type === 'tierHeader') return <T v="overline" tone="secondary" style={{ marginBottom: space.sm, marginLeft: 4 }}>{item.label} · {item.count}</T>;
    const { rating: r, first, last } = item;
    return <Pressable accessibilityRole="button" accessibilityLabel={`${r.item.title}, ${r.score}`}
      onPress={() => { rememberItem(r.item); router.push(`/item/${encodeURIComponent(r.item.id)}`); }}
      style={({ pressed }) => [
        {
          flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md,
          backgroundColor: pressed ? c.fill : c.surface,
          borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.border,
        },
        first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, ...curve },
        !first && { borderTopWidth: 0.5, borderTopColor: c.hairline },
        last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, marginBottom: space.lg, ...curve },
      ]}>
      <Artwork item={r.item} size={44} />
      <View style={{ flex: 1 }}><T v="callout" weight="semibold" numberOfLines={1}>{r.item.title}</T><T v="footnote" tone="secondary" numberOfLines={1}>{r.review ? `“${r.review}”` : r.item.artist}</T></View>
      <ScoreBadge score={r.score} size={36} />
    </Pressable>;
  }, [c.border, c.fill, c.hairline, c.surface, rememberItem]);

  const header = useMemo(() => {
    if (!user) return null;
    return <View>
      <Identity person={user} posts={rankings.length} actions={
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button label="Edit profile" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => router.push('/settings')} />
          <Button label="Rate a pick" variant="primary" size="md" style={{ flex: 1, paddingHorizontal: 6 }} onPress={() => router.push('/rate')} />
        </View>} />
      <Button label="Invite friends" icon="person-add-outline" variant="secondary" size="md" style={{ marginTop: space.md }} onPress={() => router.push('/friends')} />
      <ProfileTabsBar tab={tab} onChange={setTab} />
      {tab === 'ratings' && rated.length > 1 && <Chips value={kind} onChange={setKind} options={kindOptions} style={{ marginBottom: space.md }} />}
    </View>;
  }, [user, rankings.length, tab, rated.length, kind, kindOptions]);

  const empty = useMemo(() => {
    if (!user) return null;
    if (tab === 'wall') return <View>
      <ListGroup header="Your library" style={{ marginTop: 0 }}><ListRow icon="albums-outline" title="Vinyl wall" subtitle="Collect and display 12 favourite records" onPress={() => router.push('/wall')} /><ListRow icon="time-outline" title="Listening diary" onPress={() => router.push('/history')} /><ListRow icon="bookmark" iconColor={tints.amber} title="Saved picks & posts" onPress={() => router.push('/library')} /><ListRow icon="disc" iconColor={tints.violet} title="Listening clubs" onPress={() => router.push('/clubs')} /></ListGroup>
      <FavoriteArtists items={user.favoriteArtists} />
      <TopArtists ratings={ratings} />
      <CoverWall items={coverWallItems} />
      {rated.length > 0 && rated.map((k) => <TopFive key={k} kind={k} ratings={ratingsByKind.get(k) ?? []} onShare={() => router.push({ pathname: '/share/top', params: { category: k } })} />)}
    </View>;
    if (tab === 'drafts') return <DraftsSection />;
    if (tab === 'posts') return <Card><EmptyState icon="star-outline" title="Your shelf starts here" text="Rank five songs and see if friends can guess your order."
      action={<Button label="Create a post" inline onPress={() => router.push('/(tabs)/create')} />} /></Card>;
    return <Card><EmptyState icon="star-outline" title="No ratings yet" text="Rate a song, album, or artist. A few head-to-heads turn your gut feeling into a score."
      action={<Button label="Rate something" inline onPress={() => router.push('/rate')} />} /></Card>;
  }, [user, tab, ratings, coverWallItems, rated, ratingsByKind]);

  if (!user) return <Screen tab title="Profile" large right={<IconButton icon="settings-outline" label="Settings" onPress={() => router.push('/settings')} />}>
    <Card><EmptyState icon="person-circle-outline" title="Your taste, on record" text="Create an account to rate and review music, build your top fives, follow friends, and film video reviews."
      action={<View style={{ gap: space.sm, alignSelf: 'stretch' }}><Button label="Create account" onPress={() => router.push('/auth')} /><Button label="Sign in" variant="plain" onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} /></View>} /></Card>
    <GuestDraftGroup />
  </Screen>;

  return <ListScreen tab title="Profile" large data={rows} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={onRefresh} refreshing={refreshing}
    initialNumToRender={8} maxToRenderPerBatch={8} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty}
    right={<>
      <IconButton size={38} icon="notifications-outline" label="Activity" badge={unread > 0} onPress={() => router.push('/notifications')} />
      <IconButton size={38} icon="settings-outline" label="Settings" onPress={() => router.push('/settings')} />
    </>} />;
}
