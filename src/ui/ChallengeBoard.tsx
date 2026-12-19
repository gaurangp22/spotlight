import { router } from 'expo-router';
import { View } from 'react-native';
import { api } from '../lib/api';
import type { Ranking } from '../lib/types';
import { useApp } from '../store/AppContext';
import { useTask } from './forms';
import { Button, Card, T, Tap } from './primitives';
import { useRemote } from './remote';
import { space, useTheme } from './theme';

type Board = { mine: number | null; rows: { name: string; handle: string; score: number; mine: number }[] };

export function ChallengeBoard({ post, order }: { post: Ranking; order?: string[] }) {
  const { user } = useApp(), { c } = useTheme(), { busy, run } = useTask();
  const path = '/challenges/' + encodeURIComponent(post.id);
  const { data, reload, error, loading } = useRemote<Board>(path, true, false);
  const own = user?.id === post.userId;
  const score = order?.filter((item, i) => item === post.items[i].id).length;
  const edition = JSON.stringify(post.items.slice(0,5).map(item => item.id));
  if (error) return <Button label="Retry scoreboard" variant="plain" onPress={reload} />;
  if (!data) return null;
  return <Card style={{ gap: 10, marginVertical: space.md }}>
    <T v="title3">Who knows {own ? 'you' : post.handle} best?</T>
    {data.rows.length ? data.rows.map(row => <Tap key={row.handle} style={{ flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 42 }}
      onPress={() => router.push(`/person/${row.handle}`)}>
      <T tone="secondary" tabular>{data.rows.findIndex(r => r.score === row.score) + 1}</T>
      <View style={{ flex: 1 }}><T weight="bold" numberOfLines={1}>{row.mine ? 'You' : row.name}</T><T v="caption" tone="secondary">@{row.handle}</T></View>
      <T weight="heavy" style={{ color: row.mine ? c.accent : c.text }}>{row.score}/5</T>
    </Tap>) : <T v="subhead" tone="secondary">{own ? 'Send your challenge. Friends who post their scores will appear here.' : 'No public scores yet.'}</T>}
    {own && <Button label="Share challenge" icon="share-outline" onPress={() => router.push(`/share/${post.id}`)} />}
    {user && !own && order && score !== undefined && (data.mine === null || score > data.mine) && <>
      <T v="footnote" tone="secondary">Your name, handle and best score will be public. Only the top 10 appear here.</T>
      <Button variant="secondary" label={'Post my ' + score + '/5 publicly'} disabled={busy || loading} onPress={() => void run(async () => {
        await api(path, { method: 'POST', body: { publish: true, edition, order } }); reload();
      })} />
    </>}
    {data.mine !== null && <Button label={'Remove my score · ' + data.mine + '/5'} size="sm" variant="plain" disabled={busy || loading}
      onPress={() => void run(async () => { await api(path, { method: 'DELETE' }); reload(); })} />}
    {!user && <Button label={'Join ' + post.handle + ' on Riffs'} variant="secondary" onPress={() => router.push(`/join/${post.handle.slice(1)}`)} />}
  </Card>;
}
