import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { api, ApiError } from '../lib/api';
import { MusicItem } from '../lib/types';
import { useAppActions, useSession } from '../store/AppContext';
import { Artwork, Ionicons, T, Tap } from './primitives';
import { curve, font, radius, space, useTheme } from './theme';

type Duel = {
  day: number;
  items: MusicItem[];
  counts: [number, number];
  pick: string | null;
  streak: number;
  remaining: number;
};

const volt = '#C6FF3D';
const ink = '#141416';
const STALE_MS = 60000;

function Countdown({ deadline }: { deadline: number }) {
  const focused = useIsFocused();
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!focused || !appActive) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      return time >= deadline;
    };
    if (tick()) return;
    const timer = setInterval(() => {
      if (tick()) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline, focused, appActive]);

  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  return <View style={s.row}>
    <Ionicons name="stopwatch-outline" color="white" size={16} />
    <T tone="white" v="footnote" weight="bold" tabular accessibilityLabel={`Time left ${clock}`}>{clock}</T>
  </View>;
}

export function DailyDuel({ ref, onVote }: { onVote: () => void; ref: Ref<{ reload: () => void }> }) {
  const { c } = useTheme();
  const { width, height } = useWindowDimensions();
  const wide = width >= 560;
  const short = height < 710;
  const cover = wide ? Math.min(116, Math.max(82, Math.round(height * 0.14))) : Math.min(168, Math.round(height * 0.19));
  const { user } = useSession();
  const { rememberItem } = useAppActions();
  const [data, setData] = useState<(Duel & { deadline: number })>();
  const [preview, setPreview] = useState<{ day: number; albumId: string }>();
  const [expandedDay, setExpandedDay] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sequence = useRef(0);
  const lastFetched = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);

  const request = useCallback(async (vote?: { day: number; albumId: string }) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const id = ++sequence.current;
    const previous = dataRef.current;
    setError('');
    if (vote) {
      setBusy(true);
      if (previous && previous.day === vote.day) {
        const nextIdx = previous.items.findIndex((item) => item.id === vote.albumId);
        const prevIdx = previous.pick ? previous.items.findIndex((item) => item.id === previous.pick) : -1;
        if (nextIdx === 0 || nextIdx === 1) {
          const nextCounts: [number, number] = [previous.counts[0], previous.counts[1]];
          if (prevIdx === 0 || prevIdx === 1) nextCounts[prevIdx] = Math.max(0, nextCounts[prevIdx] - 1);
          nextCounts[nextIdx] += 1;
          setData({
            ...previous,
            pick: vote.albumId,
            counts: nextCounts,
            streak: previous.pick ? previous.streak : previous.streak + 1,
          });
        }
      }
    }
    try {
      const result = await api<Duel>('/duel', { ...(vote ? { method: 'POST', body: vote } : {}), signal: controller.signal });
      if (sequence.current !== id) return;
      lastFetched.current = Date.now();
      if (vote) onVote();
      setData({ ...result, deadline: Date.now() + result.remaining });
    } catch (e) {
      if (controller.signal.aborted || sequence.current !== id) return;
      if (vote && previous) setData(previous);
      setError(e instanceof ApiError && e.status === 409 ? e.message :
        vote ? 'Couldn’t confirm your vote.' : 'Couldn’t load the duel.');
    } finally {
      if (sequence.current === id) setBusy(false);
    }
  }, [onVote]);

  const reload = useCallback(() => { lastFetched.current = 0; void request(); }, [request]);

  useEffect(() => {
    if (!data) return;
    const timer = setTimeout(reload, Math.max(0, data.deadline - Date.now()) + 100);
    return () => clearTimeout(timer);
  }, [data, reload]);

  useImperativeHandle(ref, () => ({ reload }), [reload]);

  useFocusEffect(useCallback(() => {
    const stale = !dataRef.current || Date.now() - lastFetched.current > STALE_MS || (dataRef.current && Date.now() >= dataRef.current.deadline);
    if (stale) void request();
    return () => { sequence.current++; controllerRef.current?.abort(); };
  }, [request]));

  const picked = data?.items.find(item => item.id === (user ? data.pick : preview?.day === data.day ? preview.albumId : null));
  const total = data ? data.counts[0] + data.counts[1] : 0;
  const left = data && total ? Math.round(data.counts[0] * 100 / total) : 0;
  const ratePick = (item: MusicItem) => {
    rememberItem(item);
    router.push({ pathname: '/rate', params: { itemId: item.id } });
  };

  const compact = user && data && picked && expandedDay !== data.day;
  return <>
    {!data && !error && <View style={[s.panel, { height: wide ? 215 : cover + 176, justifyContent: 'center' }]}>
      <ActivityIndicator color={volt} accessibilityLabel="Loading daily duel" />
    </View>}
    {compact ? <Tap onPress={() => setExpandedDay(data.day)} style={[s.panel, s.row, { gap: 12 }]}>
      <Artwork item={picked} size={46} />
      <View style={{ flex: 1 }}>
        <T tone="white" weight="bold" numberOfLines={1}>{picked.title} · {data.items[0].id === picked.id ? left : 100 - left}%</T>
        <T v="footnote" style={{ color: volt }}>Daily Duel · {data.streak}-day streak</T>
      </View>
      <Ionicons name="chevron-down" size={20} color="white" />
    </Tap> : data && <View style={[s.panel, short && { padding: 12 }]}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={s.row}>
          <Ionicons name="flash" size={18} color={volt} />
          <T tone="white" v="footnote" weight="heavy">DAILY DUEL</T>
        </View>
        <Countdown deadline={data.deadline} />
      </View>
      <T accessibilityRole="header" tone="white" style={s.title}>Which album wins?</T>
      <View style={{ flexDirection: 'row', gap: wide ? 36 : space.md, alignItems: 'stretch' }}>
        {data.items.map((item, i) => {
          const selected = picked?.id === item.id;
          const percent = i ? 100 - left : left;
          return <Tap key={item.id} style={[{ flex: 1 }, wide && { flexDirection: i ? 'row-reverse' : 'row', gap: 12, alignItems: 'center' }]} disabled={busy}
            accessibilityLabel={`${selected ? 'Picked' : 'Pick'} ${item.title} by ${item.artist}${picked && total ? ', ' + percent + '%' : ''}`}
            accessibilityState={{ selected, disabled: busy || selected }}
            onPress={() => {
              if (selected) return;
              const vote = { day: data.day, albumId: item.id };
              setExpandedDay(data.day);
              if (user) void request(vote);
              else setPreview(vote);
            }}>
            <View style={{ width: wide ? cover : '100%', maxWidth: cover, alignSelf: 'center' }}>
              <Artwork item={item} fill size={cover} rounded={radius.sm} style={{ backgroundColor: i ? '#574182' : '#365965' }} />
            </View>
            <View style={wide ? { flex: 1 } : undefined}>
              <T center numberOfLines={2} adjustsFontSizeToFit tone="white" weight="heavy" style={{ marginTop: wide ? 0 : 6, fontSize: item.title.length > 15 ? 14 : 15, lineHeight: 17, minHeight: data.items.some(t => t.title.length > 15) ? 34 : 17 }}>{item.title}</T>
              <T center numberOfLines={1} v="footnote" style={{ color: '#C2C2C8' }}>{item.artist}</T>
              <View style={[s.choice, selected && { backgroundColor: volt }]}>
                {selected && <Ionicons name="checkmark" size={18} color={ink} />}
                <T weight="heavy" v="callout" style={{ color: ink }}>{picked && total ? percent + '%' : selected ? 'Picked' : 'Pick'}</T>
              </View>
            </View>
          </Tap>;
        })}
        <Animated.View entering={ZoomIn.duration(250)} pointerEvents="none" style={[s.vs, !wide && { top: Math.min(cover, (width - 76) / 2) / 2 }]}>
          <T v="footnote" weight="heavy" style={{ color: ink }}>VS</T>
        </Animated.View>
      </View>
      {picked && <Animated.View entering={FadeInDown.duration(260)} accessibilityLiveRegion="polite" style={s.results}>
        <T v="footnote" tone="white" style={{ flex: 1 }}>
          {total ? `${total} ${total === 1 ? 'vote' : 'votes'}` : 'No votes yet'}
          {user ? ` · ${data.streak}-day streak` : ' · Preview only'}
        </T>
        {user && <Tap onPress={() => setExpandedDay(undefined)} accessibilityLabel="Collapse duel" hitSlop={8}>
          <Ionicons name="chevron-up" size={20} color="white" />
        </Tap>}
        {user && <Tap style={s.row} onPress={() => ratePick(picked)}>
          <T v="footnote" weight="bold" style={{ color: volt }}>Rate your pick</T>
          <Ionicons name="arrow-forward" color={volt} size={16} />
        </Tap>}
      </Animated.View>}
    </View>}
    {!!error && <Tap onPress={reload} style={s.retry}><T v="footnote">{error} Tap to refresh.</T></Tap>}
    {!user && <Tap onPress={() => router.push('/auth')} style={[s.join, { backgroundColor: c.surface }]}>
      <View style={{ flex: 1 }}>
        <T weight="heavy">Join Riffs</T>
        <T tone="secondary" v="footnote">{picked ? 'Sign up to cast your vote and start a streak' : 'Rate music and find your people'}</T>
      </View>
      <Ionicons name="arrow-forward" color={c.text} size={22} />
    </Tap>}
  </>;
}

const s = StyleSheet.create({
  panel: { backgroundColor: ink, borderRadius: radius.xl, padding: space.lg, marginBottom: space.md, ...curve },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { fontFamily: font.heavy, fontSize: 23, letterSpacing: -0.8, lineHeight: 28, marginTop: 4, marginBottom: 10 },
  vs: { position: 'absolute', left: '50%', marginLeft: -16, top: '50%', marginTop: -16, width: 32, height: 32, borderRadius: 16, backgroundColor: volt, alignItems: 'center', justifyContent: 'center' },
  choice: { flexDirection: 'row', gap: 4, borderRadius: 12, backgroundColor: 'white', alignItems: 'center', justifyContent: 'center', minHeight: 36, marginTop: 7 },
  results: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, minHeight: 32 },
  join: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.lg, marginBottom: 12, ...curve },
  retry: { paddingVertical: 14 },
});
