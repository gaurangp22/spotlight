import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import Animated, { FadeInDown, LinearTransition } from 'react-native-reanimated';
import { api } from '../lib/api';
import { shareLink } from '../lib/links';
import type { MusicItem } from '../lib/types';
import { useApp } from '../store/AppContext';
import { Loading, Screen } from '../ui/components';
import { useTask } from '../ui/forms';
import { MusicPicker } from '../ui/MusicPicker';
import { Artwork, Button, Card, IconButton, T, Tap } from '../ui/primitives';
import { useRemote } from '../ui/remote';
import { radius } from '../ui/theme';

function Collection({ handle, items, mine, reload }: { handle: string; items: MusicItem[]; mine: boolean; reload: () => void }) {
  const { rememberItem, spotifyConnected, setNotice } = useApp();
  const [draft, setDraft] = useState<MusicItem[] | null>(null);
  const [pick, setPick] = useState(false);
  const [selected, select] = useState('');
  const { busy, run } = useTask();
  const records = draft ?? items;
  const index = records.findIndex(i => i.id === selected);
  const active = records[index] ?? records[0];
  const move = (offset: number) => {
    const next = [...records];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    setDraft(next);
  };
  const save = async () => {
    await api('/pulse/wall', { method: 'PUT', body: { items: records } });
    setDraft(null); reload(); setNotice('Vinyl wall updated.');
  };
  const share = async () => {
    const base = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/$/, '') || (Platform.OS === 'web' ? window.location.origin : 'riffs:/');
    if (await shareLink('@' + handle + ' on Riffs', base + '/wall?handle=' + handle) === 'copied') setNotice('Wall link copied.');
  };
  return <View style={{ gap: 14 }}>
    <View style={{ backgroundColor: '#141415', padding: 18, gap: 18, borderRadius: radius.lg }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T tone="white" weight="bold">@{handle}</T><T style={{ color: '#C6FF3D' }} weight="bold">{records.length} / 12</T>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 }}>
        {records.map((item, i) => <Animated.View layout={LinearTransition.duration(220)} entering={FadeInDown.duration(240).delay(i * 25)} key={item.id} style={{ width: '31%' }}>
          <Tap accessibilityLabel={item.title} onPress={() => select(item.id)} style={{ aspectRatio: 1, width: '100%', justifyContent: 'center' }}>
            <View style={{ position: 'absolute', right: 0, width: '84%', aspectRatio: 1, backgroundColor: '#060606', borderRadius: 999, borderWidth: 1, borderColor: '#48484B' }} />
            <View style={{ width: '86%', aspectRatio: 1, borderWidth: 2, borderColor: active === item ? '#C6FF3D' : 'transparent' }}><Artwork item={item} fill rounded={2} /></View>
          </Tap>
        </Animated.View>)}
        {mine && draft && records.length < 12 && <Tap onPress={() => setPick(true)} style={{ width: '31%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderColor: '#888', borderStyle: 'dashed', borderWidth: 1 }}><T tone="white" v="title1">+</T><T tone="white" v="caption">Add record</T></Tap>}
      </View>
      {active ? <View><T tone="white" v="title2">{active.title}</T><T style={{ color: '#BEBEC2' }}>{active.artist}</T></View> : <T tone="white">{mine ? 'Pick 12 records that tell your story.' : 'No records on display yet.'}</T>}
    </View>
    {draft && mine ? <>
      <T tone="secondary" v="footnote">Your wall is public. Tap a record to move or remove it.</T>
      {active && <Card style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        <IconButton icon="arrow-back" label="Move earlier" disabled={busy || index <= 0} onPress={() => move(-1)} />
        <IconButton icon="trash-outline" label="Remove record" disabled={busy} onPress={() => { const next = records.filter(i => i !== active); setDraft(next); select(next[0]?.id || ''); }} />
        <IconButton icon="arrow-forward" label="Move later" disabled={busy || index < 0 || index === records.length - 1} onPress={() => move(1)} />
      </Card>}
      <Button label="Save public wall" loading={busy} onPress={() => void run(save)} />
      <Button label="Cancel" disabled={busy} variant="plain" onPress={() => setDraft(null)} />
      <MusicPicker visible={pick} selected={records} limit={12} onClose={() => setPick(false)} title="Collect records" spotifyConnected={spotifyConnected}
        onToggle={item => { const next = records.some(i => i.id === item.id) ? records.filter(i => i.id !== item.id) : [...records, item]; setDraft(next); select(next.find(i => i.id === item.id)?.id || next[0]?.id || ''); }} />
    </> : <>
      {active && <Button label="Open record" onPress={() => { rememberItem(active); router.push(`/item/${encodeURIComponent(active.id)}`); }} />}
      {mine && <Button label={items.length ? 'Edit wall' : 'Start collecting'} icon="disc-outline" variant={active ? 'secondary' : 'primary'} onPress={() => { select(active?.id || ''); setDraft(items); if (!items.length) setPick(true); }} />}
      {active && <Button label="Share wall" variant="plain" icon="share-outline" onPress={() => void run(share)} />}
    </>}
  </View>;
}

export default function Wall() {
  const { user } = useApp();
  const { handle: param } = useLocalSearchParams<{ handle?: string }>();
  const handle = (param || user?.handle || '').replace(/^@/, '');
  const { data, error, reload } = useRemote<{ items: MusicItem[] }>('/pulse/wall?handle=' + encodeURIComponent(handle), !!handle, false);
  return <Screen back title="Vinyl wall" large>
    {!handle ? <Button label="Sign in" onPress={() => router.push('/auth')} /> : error ? <Card><T>{error}</T><Button label="Retry" onPress={reload} /></Card> :
      data ? <Collection key={handle + user?.id} handle={handle} mine={user?.handle === '@' + handle} items={data.items} reload={reload} /> : <Loading label="Loading records…" />}
  </Screen>;
}
