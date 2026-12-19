import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import Animated, { FadeInDown, FadeInRight, ZoomIn } from 'react-native-reanimated';
import { api, ApiError } from '../lib/api';
import { storefront } from '../lib/music';
import type { MusicItem } from '../lib/types';
import { useApp } from '../store/AppContext';
import { Loading, MusicRow, Screen, SignInGate } from '../ui/components';
import { useTask } from '../ui/forms';
import { haptic } from '../ui/haptics';
import { Artwork, Button, Card, Ionicons, T, Tap } from '../ui/primitives';
import { useRemote } from '../ui/remote';
import { radius, space, useTheme } from '../ui/theme';

type Drop = { day: number; picks: (MusicItem & { reason: string })[]; choices: Record<string, 'pass' | 'save'> };

function Deck({ initial, reload }: { initial: Drop; reload: () => void }) {
  const [drop, setDrop] = useState(initial);
  const { busy, run } = useTask();
  const { rememberItem, refresh } = useApp();
  const { c } = useTheme();
  const track = drop.picks.find(t => !drop.choices[t.id]);
  const saved = drop.picks.filter(t => drop.choices[t.id] === 'save');
  const open = (item: MusicItem) => { rememberItem(item); router.push({ pathname: '/item/[id]', params: { id: item.id } }); };
  const decide = async (choice: 'pass' | 'save') => {
    if (!track) return;
    try {
      const next = await api<Drop>('/drops', { method: 'POST', body: { id: track.id, day: drop.day, choice } });
      setDrop(next);
      if (next.choices[track.id] === 'save') { haptic.success(); void refresh(); }
      else haptic.select();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) reload();
      throw error;
    }
  };
  if (!track) return <Animated.View entering={FadeInDown.duration(300)} style={{ gap: 14 }}>
    <Card style={{ gap: 10 }}>
      <Ionicons name="checkmark-circle" size={36} color={c.accent} />
      <T v="title1">That’s today’s three.</T>
      <T tone="secondary">{saved.length ? 'You saved ' + saved.length + ' of 3 to your library.' : 'No saves today. You can revisit any track below.'} Fresh picks arrive at midnight UTC.</T>
      {drop.picks.map(item => <MusicRow key={item.id} item={item} onPress={() => open(item)}
        trailing={<Ionicons name={drop.choices[item.id] === 'save' ? 'bookmark' : 'chevron-forward'} color={c.accent} size={20} />} />)}
    </Card>
    <Button label="Play daily trivia" icon="flash" onPress={() => router.push('/trivia')} />
    <Button label="Open library" variant="secondary" onPress={() => router.push('/library')} />
  </Animated.View>;
  return <View style={{ gap: 14 }}>
    <View style={{ flexDirection: 'row', gap: 5 }}>
      {drop.picks.map(t => <View key={t.id} style={{ height: 5, flex: 1, backgroundColor: drop.choices[t.id] ? c.accentFill : t === track ? c.text : c.fillStrong, borderRadius: 5 }} />)}
    </View>
    <View style={{ backgroundColor: '#141416', borderRadius: radius.lg, padding: space.xl, overflow: 'hidden' }}>
      <Animated.View key={track.id} entering={FadeInRight.duration(240)} style={{ gap: 10 }}>
        <T style={{ color: '#C6FF3D' }} v="overline">TRACK {Object.keys(drop.choices).length + 1} / 3</T>
        <Tap onPress={() => open(track)} accessibilityLabel={'Details for ' + track.title} style={{ width: '78%', maxWidth: 270, aspectRatio: 1, alignSelf: 'center', marginVertical: 10 }}>
          <Artwork item={track} fill rounded={12} />
        </Tap>
        <T tone="white" v="title1" center>{track.title}</T>
        <T tone="white" v="headline" center>{track.artist}</T>
        <T style={{ color: '#CACACF' }} v="footnote" center>{track.reason}</T>
        {track.externalUrl && <Button label="Open in player" size="md" icon="open-outline" variant="secondary" onPress={() => void run(() => Linking.openURL(track.externalUrl!))} />}
      </Animated.View>
    </View>
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Button label="Pass" icon="play-skip-forward" style={{ flex: 1 }} disabled={busy} variant="secondary" onPress={() => void run(() => decide('pass'))} />
      <Button label="Save" icon="bookmark" style={{ flex: 1 }} disabled={busy} onPress={() => void run(() => decide('save'))} />
    </View>
    <Animated.View entering={ZoomIn.duration(210)}><T center v="footnote" tone="secondary">Saves are private and help shape future picks.</T></Animated.View>
  </View>;
}

export default function DropScreen() {
  const { user } = useApp();
  const { data, error, reload } = useRemote<Drop>('/drops?country=' + storefront(), !!user, false);
  if (!user) return <SignInGate title="Daily Drop" text="Sign in for three tracks each day and save the ones you like." />;
  return <Screen back title="Daily Drop" large>
    {error ? <Card><T>{error}</T><Button label="Try again" onPress={reload} /></Card> : data ?
      <Deck key={user.id + data.day} initial={data} reload={reload} /> : <Loading label="Picking three tracks…" />}
  </Screen>;
}
