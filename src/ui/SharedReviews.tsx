import { useState } from 'react';
import { FlatList, View } from 'react-native';
import type { Rating } from '../lib/types';
import { useApp } from '../store/AppContext';
import { Artwork, Button, Card, Sheet, T } from './primitives';
import { space } from './theme';

export function SharedReviews({ ratings, handle }: { ratings: Rating[]; handle: string }) {
  const { ratings: mine } = useApp();
  const [visible, show] = useState(false);
  const byId = new Map(mine.map(row => [row.item.id, row]));
  const shared = ratings.flatMap(other => {
    const own = byId.get(other.item.id);
    return own ? [{ own, other, difference: Math.abs(other.score - own.score) }] : [];
  }).sort((a, b) => b.difference - a.difference);
  if (!shared.length) return null;
  return <>
    <Button label={'Compare ' + shared.length + (shared.length === 1 ? ' shared rating' : ' shared ratings')} icon="git-compare-outline" variant="secondary" style={{ marginTop: space.md }} onPress={() => show(true)} />
    <Sheet title="Shared ratings" visible={visible} onClose={() => show(false)}>
      <FlatList data={shared} keyExtractor={pair => pair.own.item.id} contentContainerStyle={{ gap: 12, padding: space.lg }}
        ListHeaderComponent={<T tone="secondary">Biggest differences first. Only you see your private reviews here.</T>}
        renderItem={({ item: { own, other } }) => <Card style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Artwork item={own.item} size={52} /><T v="headline" style={{ flex: 1 }}>{own.item.title}</T>
          </View>
          {[own, other].map(row => <View key={row.postId}>
            <T v="headline">{row === own ? 'You' : handle} · {row.score.toFixed(1)}</T>
            <T tone="secondary" v="subhead">{row.review || 'No written review'}</T>
          </View>)}
        </Card>} />
    </Sheet>
  </>;
}
