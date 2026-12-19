import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { api } from '../lib/api';
import { activeKinds, categories } from '../lib/categories';
import { searchCatalog } from '../lib/music';
import { parseRatings } from '../lib/playlist';
import type { MusicItem, MusicKind } from '../lib/types';
import { useApp } from '../store/AppContext';
import { Screen, SignInGate } from '../ui/components';
import { useTask } from '../ui/forms';
import { MusicPicker } from '../ui/MusicPicker';
import { Artwork, Button, Card, Chips, IconButton, Segmented, T, TextField } from '../ui/primitives';
import { space } from '../ui/theme';

type Row = ReturnType<typeof parseRatings>[number] & { item?: MusicItem; matches?: MusicItem[]; skip?: boolean };
const clean = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function ImportForm() {
  const { ratings, refresh, spotifyConnected } = useApp();
  const [raw, setRaw] = useState(''), [kind, setKind] = useState<MusicKind>('song'), [scale, setScale] = useState<'5' | '10'>('10');
  const [rows, setRows] = useState<Row[]>([]), [index, setIndex] = useState<number>();
  const [result, setResult] = useState<number>(), [progress, setProgress] = useState('');
  const { busy, run } = useTask();
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => () => cancel.current?.abort(), []);
  const preview = async () => {
    const entries = parseRatings(raw, Number(scale)), matches: Row[] = [];
    const controller = new AbortController();
    cancel.current = controller;
    try {
      for (let i = 0; i < entries.length; i += 4) {
        setProgress('Checking ' + Math.min(i + 4, entries.length) + ' of ' + entries.length);
        const group = await Promise.all(entries.slice(i, i + 4).map(async row => {
          const items = await searchCatalog((row.title + ' ' + row.artist).trim().slice(0, 100), kind, {}, controller.signal).catch(() => []);
          const exact = items.filter(t => clean(t.title) === clean(row.title) && (!row.artist || clean(t.artist).includes(clean(row.artist))));
          const releases = kind === 'song' && row.album ? exact.filter(t => clean(t.album || '') === clean(row.album || '')) : exact;
          return { ...row, item: releases.length === 1 ? releases[0] : undefined, matches: exact.slice(0, 4) };
        }));
        if (controller.signal.aborted) return;
        matches.push(...group);
      }
      setRows(matches);
    } finally { setProgress(''); }
  };
  const seen = new Set(ratings.map(r => r.item.id));
  const previewRows = rows.map(row => {
    const duplicate = !!row.item && seen.has(row.item.id);
    if (row.item && !row.skip) seen.add(row.item.id);
    return { ...row, duplicate };
  });
  const ready = previewRows.filter(r => !r.duplicate && !r.skip && r.item);
  async function save() {
    const response = await api<{ imported: number }>('/ratings/import', { method: 'POST', body: {
      rows: ready.map(({ item, score, review }) => ({ item, score, review })),
    } });
    setResult(response.imported);
    await refresh();
  }
  if (result !== undefined) return <Screen back title="Import ratings" large>
    <Card style={{ gap: 12 }}><T v="title2">{result} private ratings added</T>
      <T tone="secondary">Find them under Profile → Ratings. Your next feed refresh will use the new ratings.</T>
      <Button label="See my ratings" onPress={() => router.replace('/profile?section=ratings')} />
      <Button label="Import another list" variant="secondary" onPress={() => { setRaw(''); setRows([]); setResult(undefined); }} />
    </Card>
  </Screen>;
  return <Screen back title="Import ratings" large footer={rows.length ? <Button disabled={!ready.length} loading={busy} label={'Import privately · ' + ready.length + ' of ' + rows.length} onPress={() => void run(save)} /> : undefined}>
    {!rows.length ? <View style={{ gap: space.lg }}>
      <T tone="secondary">Bring your reviews from a spreadsheet or another app. Paste up to 30 rows from one category, including the column names.</T>
      <Chips options={activeKinds.map(value => ({ value, label: categories[value].plural }))} value={kind} onChange={value => { if (!busy) setKind(value); }} />
      <Segmented value={scale} onChange={value => { if (!busy) setScale(value); }} options={[{ value: '10', label: 'Out of 10' }, { value: '5', label: 'Out of 5' }]} />
      <TextField label="CSV or spreadsheet rows" value={raw} editable={!busy} onChangeText={setRaw} maxLength={100000} multiline autoCapitalize="none" autoCorrect={false}
        placeholder={'Title,Artist,Rating,Review\nLet Down,Radiohead,' + (scale === '5' ? '5' : '10') + ',Still on repeat'} style={{ minHeight: 160 }}
        hint="Title and Rating are required. Artist, Album and Review are optional. Only titles and creators are sent for catalog matching." />
      <Button disabled={!raw.trim() || busy} label={progress || 'Preview matches'} onPress={() => void run(preview)} />
      {!!progress && <Button variant="plain" label="Cancel" onPress={() => cancel.current?.abort()} />}
    </View> : <>
      <T v="subhead" tone="secondary">Check each match. Unmatched titles and duplicates are skipped. Scores set the tier and order within this import. Riffs places them after existing picks in each tier and recalculates scores.</T>
      <Button label="Edit input" variant="plain" disabled={busy} onPress={() => setRows([])} />
      {previewRows.map((row, i) => <Card key={i} style={{ marginBottom: 10, gap: 8 }}>
        <T weight="bold">{row.title} · {row.score / 10 * Number(scale)}/{scale}</T>
        {!!row.review && <T v="footnote" tone="secondary" numberOfLines={3}>{row.review}</T>}
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          {row.item && <Artwork item={row.item} size={44} />}
          <View style={{ flex: 1 }}><T v="subhead">{row.item ? row.item.title + ' · ' + row.item.artist + (row.item.album ? ' · ' + row.item.album : '') : 'Choose a match'}</T>
            <T v="caption" tone="secondary">{row.skip ? 'Skipped' : row.duplicate ? 'Duplicate · skipped' : row.item ? 'Private' : row.artist}</T></View>
          <IconButton icon="search" label={'Match ' + row.title} disabled={busy} onPress={() => setIndex(i)} />
          <IconButton icon={row.skip ? 'add' : 'close'} label={(row.skip ? 'Restore ' : 'Skip ') + row.title} disabled={busy} onPress={() => setRows(rows.map((r, n) => i === n ? { ...r, skip: !r.skip } : r))} />
        </View>
        {!row.skip && !row.item && !!row.matches?.length && <>
          <T v="caption" tone="secondary">Choose the version you rated</T>
          {row.matches.map(option => <Button key={option.id} size="sm" variant="secondary" disabled={busy} label={option.album || option.artist}
            onPress={() => setRows(rows.map((r, n) => n === i ? { ...r, item: option } : r))} />)}
        </>}
      </Card>)}
      {index !== undefined && <MusicPicker visible initialQuery={(rows[index].title + ' ' + rows[index].artist).trim().slice(0, 100)} initialKind={kind} kinds={[kind]} title={rows[index].title} onClose={() => setIndex(undefined)} spotifyConnected={spotifyConnected}
        onPick={item => { setRows(rows.map((r, i) => i === index ? { ...r, item, skip: false } : r)); setIndex(undefined); }} />}
    </>}
  </Screen>;
}

export default function ImportRatings() {
  const { user } = useApp();
  return user ? <ImportForm key={user.id} /> : <SignInGate title="Import ratings" text="Sign in to bring your existing scores and reviews into your private library." />;
}
