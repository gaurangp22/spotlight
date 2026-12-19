import { router, useFocusEffect } from 'expo-router';
import { forgetRound, lastRound, Round } from '../lib/lastGame';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSession } from '../store/AppContext';
import { IconButton, Ionicons, T, Tap } from './primitives';
import { useRemote } from './remote';
import { radius, space, useTheme } from './theme';

type TodayState = { challenges?: { id: string; handle: string | null; players: number | null; title: string }[]; day: number; remaining: number; score: number | null; heard: number; voted: number; week: number[] };

const STALE_MS = 60000;

export function Today({ revision }: { revision: number }) {
  const { user } = useSession();
  const { c } = useTheme();
  const { width, height } = useWindowDimensions();
  const narrow = width < 360;
  const { data, reload } = useRemote<TodayState>('/today', !!user);
  // useRemote already fetches on mount; throttle rapid tab-switch focus refetches unless returning from a Today activity.
  const lastFetched = useRef(0);
  const didOpenActivity = useRef(false);
  const lastOwner = useRef(user?.id);
  useEffect(() => {
    if (lastOwner.current !== user?.id) {
      lastOwner.current = user?.id;
      lastFetched.current = 0;
    }
  }, [user?.id]);
  useFocusEffect(useCallback(() => {
    if (!user?.id) return;
    if (!lastFetched.current) { lastFetched.current = Date.now(); return; }
    if (didOpenActivity.current || Date.now() - lastFetched.current > STALE_MS) {
      didOpenActivity.current = false;
      lastFetched.current = Date.now();
      reload();
    }
  }, [user?.id, reload]));
  useEffect(() => {
    if (revision) {
      lastFetched.current = Date.now();
      reload();
    }
  }, [revision, reload]);
  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(() => { lastFetched.current = Date.now(); reload(); }, data.remaining + 500);
    return () => clearTimeout(timer);
  }, [data, reload]);
  const [recent, setRecent] = useState<{ owner?: string; round: Round | null }>();
  const owner = user?.id;
  const lastRoundAt = useRef(0);
  useFocusEffect(useCallback(() => {
    if (!didOpenActivity.current && recent?.owner === owner && Date.now() - lastRoundAt.current < STALE_MS) return;
    let active = true;
    void lastRound(owner).then(round => {
      if (active) {
        lastRoundAt.current = Date.now();
        setRecent({ owner, round });
      }
    });
    return () => { active = false; };
  }, [owner, recent?.owner]));
  const previous = recent?.owner === owner ? recent?.round : null;
  const board = data?.challenges?.find(game => game.players);
  const games = data?.challenges?.filter(game => game.handle && game.id !== previous?.id) || [];
  const next = games.length && data ? games[data.day % games.length] : null;
  const heard = data?.heard || 0;
  const openActivity = (href: Parameters<typeof router.push>[0]) => {
    didOpenActivity.current = true;
    router.push(href);
  };
  const options = [
    { title: 'Daily Drop', icon: 'headset' as const, href: '/drop' as const, detail: !user ? 'Get your picks' : heard === 3 ? 'View picks' : heard ? heard + ' of 3 tracks' : '3 tracks for you', done: heard === 3 },
    { title: 'Trivia', icon: 'flash' as const, href: '/trivia' as const, detail: data?.score != null ? data.score + ' / 5 correct' : 'Guess 5 artists', done: data?.score != null },
  ];
  return <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, marginBottom: space.lg, overflow: 'hidden' }}>
    <View style={{ flexDirection: 'row' }}>
      {options.map((item, i) => <Tap key={item.title} onPress={() => openActivity(item.href)} style={{ flex: 1, paddingVertical: height < 710 ? 10 : 14, paddingHorizontal: narrow ? 8 : 12, flexDirection: 'row', alignItems: 'center', gap: narrow ? 6 : 9, borderLeftWidth: i, borderColor: c.hairline }}>
        <View style={{ width: narrow ? 26 : 32, height: narrow ? 26 : 32, borderRadius: 16, backgroundColor: item.done ? c.accentFill : c.fill, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={item.done ? 'checkmark' : item.icon} size={17} color={item.done ? c.onAccent : c.text} />
        </View>
        <View style={{ flex: 1 }}><T weight="bold" v="subhead">{item.title}</T><T v="caption" tone="secondary">{narrow && !item.done ? (i ? '5 artists' : heard ? heard + '/3 tracks' : '3 tracks') : item.detail}</T></View>
      </Tap>)}
    </View>
    {board && <Tap onPress={() => openActivity(`/ranking/${board.id}`)} style={{ padding: 14, borderTopWidth: 1, borderColor: c.hairline, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Ionicons name="trophy-outline" size={20} color={c.accent} />
      <View style={{ flex: 1 }}><T v="subhead" weight="bold">{board.players} {board.players === 1 ? 'score' : 'scores'} on your Top 5</T><T v="caption" tone="secondary" numberOfLines={1}>{board.title}</T></View>
      <Ionicons name="chevron-forward" size={16} color={c.tertiary} />
    </Tap>}
    {next && <Tap onPress={() => openActivity(`/guess/${next.id}`)} style={{ padding: 14, borderTopWidth: 1, borderColor: c.hairline, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Ionicons name="game-controller-outline" size={20} color={c.accent} />
      <View style={{ flex: 1 }}><T v="subhead" weight="bold">Guess @{next.handle}’s Top 5</T><T v="caption" tone="secondary" numberOfLines={1}>{next.title}</T></View>
      <T weight="bold" v="footnote" tone="accent">Play</T>
    </Tap>}
    {previous && <View style={{ flexDirection: 'row', alignItems: 'center', paddingRight: 10, borderTopWidth: 1, borderColor: c.hairline }}><Tap onPress={() => openActivity(`/guess/${previous.id}`)} style={{ padding: 14, flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Ionicons name="disc-outline" size={20} color={c.accent} />
      <T weight="semibold" v="subhead" numberOfLines={1} style={{ flex: 1 }}>Your last Top 5 result</T>
      <T weight="bold" v="footnote" tone="accent">Open</T>
    </Tap><IconButton icon="close" size={30} label="Forget result on this device" onPress={() => { void forgetRound(owner); setRecent({ owner, round: null }); }} /></View>}
    {data && data.week.some(Boolean) && <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, paddingTop: 0, gap: 5 }}>
      <T v="caption" tone="secondary" style={{ marginRight: 6 }}>Last 7 days · {data.week.filter(Boolean).length} active</T>
      {data.week.map((count, i) => <View key={i} style={{ flex: 1, backgroundColor: c.fill, height: 6, borderRadius: 5, overflow: 'hidden' }}>
        <View style={{ width: count === 3 ? '100%' : count === 2 ? '67%' : count ? '34%' : 0, height: 6, backgroundColor: c.accent }} />
      </View>)}
    </View>}
  </View>;
}
