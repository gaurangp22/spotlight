import { SharedReviews } from '../../ui/SharedReviews';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { Identity } from '../../ui/Spotlight';
import { api, errorMessage } from '../../lib/api';
import { activeKinds } from '../../lib/categories';
import { MusicKind, Profile, Ranking, Rating } from '../../lib/types';
import { useAppActions, useSession, useSyncData } from '../../store/AppContext';
import { ListScreen, Loading, RankingCard, Screen, TopFive } from '../../ui/components';
import { CoverWall, FavoriteArtists, MatchCard, TopArtists } from '../../ui/equals';
import { haptic } from '../../ui/haptics';
import { Button, Card, Dialog, EmptyState, ListGroup, ListRow, SectionHeader, T, TextField } from '../../ui/primitives';
import { space } from '../../ui/theme';

const keyExtractor = (post: Ranking) => post.id;

export default function Person() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const { user } = useSession();
  const { followingSet, postsById } = useSyncData();
  const { toggleFollow, blockUser, setNotice } = useAppActions();
  const key = `${handle}:${user?.id ?? 'guest'}`;
  const [snapshot, setSnapshot] = useState<{ key: string; data: { user: Profile; posts: Ranking[]; ratings: Rating[] } } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const data = snapshot?.key === key ? snapshot.data : null;
  const error = failure?.key === key ? failure.message : '';
  const [blocking, setBlocking] = useState(false), [reporting, setReporting] = useState(false), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  useEffect(() => {
    const controller = new AbortController();
    api<{ user: Profile; posts: Ranking[]; ratings: Rating[] }>(`/people/${encodeURIComponent(handle)}`, { signal: controller.signal })
      .then((v) => { if (!controller.signal.aborted) { setSnapshot({ key, data: v }); setFailure(null); } })
      .catch((e) => { if (!controller.signal.aborted) setFailure({ key, message: errorMessage(e) }); });
    return () => controller.abort();
  }, [handle, key]);

  const ratings = useMemo(() => data?.ratings ?? [], [data?.ratings]);
  const posts = useMemo(() => data?.posts ?? [], [data?.posts]);
  const coverWallItems = useMemo(
    () => [...ratings.filter((r) => r.tier === 2).sort((a, b) => b.score - a.score).map((r) => r.item), ...posts.flatMap((post) => post.items)],
    [ratings, posts],
  );
  const ratingsByKind = useMemo(() => {
    const map = new Map<MusicKind, Rating[]>();
    for (const r of ratings) {
      const bucket = map.get(r.category);
      if (bucket) bucket.push(r);
      else map.set(r.category, [r]);
    }
    return map;
  }, [ratings]);

  const person = data?.user;
  const followed = person ? followingSet.has(person.handle) : false;
  const me = !!person && user?.id === person.id;

  const onFollowPress = useCallback(() => {
    if (!person) return;
    if (!user) { router.push('/auth'); return; }
    const delta = followed ? -1 : 1;
    void run(async () => {
      await toggleFollow(person.handle);
      haptic.success();
      setSnapshot((prev) => prev && prev.key === key
        ? { ...prev, data: { ...prev.data, user: { ...prev.data.user, followers: Math.max(0, (prev.data.user.followers ?? 0) + delta) } } }
        : prev);
    });
  }, [followed, key, person, run, toggleFollow, user]);

  const renderItem = useCallback(({ item }: { item: Ranking }) => <RankingCard ranking={postsById.get(item.id) ?? item} />, [postsById]);

  const header = useMemo(() => {
    if (!person) return null;
    return <View>
      <Identity person={person} posts={posts.length} />
      {person.bot && <T v="footnote" tone="secondary" center style={{ marginTop: space.md }}>Riffs bot · Hide automated accounts in Settings.</T>}
      {!me && <Button label={followed ? 'Following' : 'Follow'} icon={followed ? 'checkmark' : 'add'} variant={followed ? 'secondary' : 'primary'} loading={busy} style={{ marginTop: space.xl }}
        onPress={onFollowPress} />}
      {!me && user && <Button label="Message" icon="chatbubble-outline" variant="secondary" loading={busy} style={{ marginTop: space.md }} onPress={() => void run(async () => { const result = await api<{ conversation: { id: string } }>('/conversations', { method: 'POST', body: { handles: [person.handle] } }); router.push(`/messages/${result.conversation.id}`); })} />}
      <Button label="Vinyl wall" icon="albums-outline" variant="secondary" style={{ marginTop: space.md }} onPress={() => router.push({ pathname: '/wall', params: { handle: person.handle.slice(1) } })} />
      {!me && user && <SharedReviews ratings={ratings} handle={person.handle} />}
      <MatchCard handle={person.handle} />
      <FavoriteArtists items={person.favoriteArtists} />
      <TopArtists ratings={ratings} />
      <CoverWall items={coverWallItems} />
      {activeKinds.map((kind) => {
        const list = ratingsByKind.get(kind);
        if (!list?.length) return null;
        return <TopFive key={kind} kind={kind} ratings={list} onShare={() => router.push({ pathname: '/share/top', params: { category: kind, handle: person.handle.slice(1) } })} />;
      })}
      <SectionHeader title="Posts" detail={posts.length ? `${posts.length}` : undefined} />
    </View>;
  }, [person, posts.length, me, followed, busy, onFollowPress, user, run, ratings, coverWallItems, ratingsByKind]);

  const empty = useMemo(() => {
    if (!person) return null;
    return <Card><EmptyState icon="list" title="Nothing to see yet" text={`${person.name} hasn’t posted anything you can view.`} /></Card>;
  }, [person]);

  const footer = useMemo(() => {
    if (!person) return null;
    return <View>
      {!me && user && <ListGroup footer="Blocking stops you following each other and hides each other’s posts and comments. You can unblock in Settings. Reports are private and reviewed by the Riffs team.">
        <ListRow title={`Block ${person.name}`} destructive chevron={false} onPress={() => setBlocking(true)} />
        <ListRow title={`Report ${person.name}`} destructive chevron={false} onPress={() => setReporting(true)} />
      </ListGroup>}
      <Dialog visible={reporting} title={`Report ${person.name}?`} description="Tell us what’s wrong with this profile. They won’t know who reported them." confirmLabel="Send report" busy={busy}
        onCancel={() => setReporting(false)} onConfirm={() => void run(async () => {
          await api(`/people/${person.handle.slice(1)}/report`, { method: 'POST', body: { reason } });
          setReporting(false); setReason(''); setNotice('Thanks. Your report was sent.');
        })}>
        <TextField label="Reason" value={reason} onChangeText={setReason} maxLength={500} multiline placeholder="Impersonation, harassment, spam…" />
      </Dialog>
      <Dialog visible={blocking} title={`Block ${person.name}?`} description="You’ll stop following each other and won’t see each other’s posts or comments. You can unblock them in Settings." confirmLabel="Block" destructive busy={busy}
        onCancel={() => setBlocking(false)} onConfirm={() => void run(async () => { await blockUser(person.handle); setBlocking(false); router.replace('/(tabs)/discover'); })} />
    </View>;
  }, [person, me, user, reporting, busy, run, reason, setNotice, blocking, blockUser]);

  if (error) return <Screen back title="Profile"><Card style={{ marginTop: space.xl }}><EmptyState icon="person-outline" title="Profile unavailable" text={error} /></Card></Screen>;
  if (!data || !person) return <Screen back title="Profile"><Loading label="Loading profile…" /></Screen>;

  return <ListScreen back title={person.name} fadeTitle data={posts} renderItem={renderItem} keyExtractor={keyExtractor}
    initialNumToRender={5} maxToRenderPerBatch={5} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={footer} />;
}
