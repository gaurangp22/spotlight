import Animated, { FadeInDown, FadeInRight } from 'react-native-reanimated';
import { router } from 'expo-router';
import { ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { starterSongs } from '../lib/starter';
import { MusicItem, Profile } from '../lib/types';
import { Artwork, Avatar, BotBadge, Ionicons, T, Tap } from './primitives';
import { curve, radius, space } from './theme';

const ink = '#151517';
const lime = '#C6FF3D';

export function Spotlight({ title, subtitle, action, onPress, covers = [starterSongs[1], starterSongs[9], starterSongs[10]] }: {
  title: string; subtitle: string; action: string; onPress: () => void; covers?: MusicItem[];
}) {
  const compact = useWindowDimensions().width < 410;
  return <Tap accessibilityLabel={title + '. ' + subtitle + '. ' + action} onPress={onPress} scaleTo={0.985}
    style={{ backgroundColor: ink, padding: compact ? 16 : space.xl, borderRadius: radius.lg, overflow: 'hidden', minHeight: compact ? 156 : 178, justifyContent: 'center', ...curve }}>
    <View pointerEvents="none" style={{ position: 'absolute', right: '-4%', width: '42%', maxWidth: 208, aspectRatio: 1 }}>
      {covers.slice(0, 3).map((item, i) => <Animated.View entering={FadeInRight.duration(360).delay(75 * i)} key={item.id} style={{ position: 'absolute', width: '69%', right: i === 1 ? '30%' : '6%', top: i === 2 ? '41%' : i === 1 ? '15%' : '-12%', borderWidth: 1, borderColor: '#ffffff88', borderRadius: 11, overflow: 'hidden', transform: [{ rotate: ['12deg','-10deg','7deg'][i] }] }}>
        <Artwork item={item} fill rounded={9} size={120} />
      </Animated.View>)}
    </View>
    <View style={{ width: '60%', gap: 7 }}>
      <T v={compact ? 'title2' : 'title1'} tone="white">{title}</T>
      <T v="subhead" style={{ color: '#D1D1D6' }}>{subtitle}</T>
      <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8, paddingHorizontal: 14, minHeight: 40, borderRadius: 24, backgroundColor: lime }}>
        <T v="subhead" weight="bold" style={{ color: ink, flexShrink: 1 }}>{action}</T><Ionicons name="arrow-forward" color={ink} size={18} />
      </View>
    </View>
  </Tap>;
}

export function Identity({ person, posts, actions }: { person: Profile; posts: number; actions?: ReactNode }) {
  return <Animated.View entering={FadeInDown.duration(280)} style={{ backgroundColor: ink, borderRadius: radius.lg, padding: 18, gap: 14, ...curve }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <View style={{ padding: 2, backgroundColor: 'white', borderRadius: 44 }}>
        <Avatar name={person.name} seed={person.handle} uri={person.avatar} size={74} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}><T tone="white" v="title1" style={{ flexShrink: 1 }}>{person.name}</T>{person.bot && <BotBadge />}</View>
        <T v="subhead" style={{ color: '#CBCBD0' }}>{person.handle}</T>
      </View>
    </View>
    <View style={{ flexDirection: 'row' }}>
      {(['posts', 'followers', 'following'] as const).map(kind => <Tap key={kind} accessibilityRole={kind === 'posts' ? 'text' : 'button'}
        onPress={kind === 'posts' ? undefined : () => router.push({ pathname: '/connections/[handle]', params: { handle: person.handle.slice(1), kind } })}
        style={{ flex: 1, borderLeftWidth: kind === 'posts' ? 0 : 1, borderColor: '#ffffff33', alignItems: 'center', minHeight: 44 }}>
        <T v="title3" tone="white" tabular>{kind === 'posts' ? posts : person[kind] ?? 0}</T>
        <T v="footnote" style={{ color: '#CBCBD0', textTransform: 'capitalize' }}>{kind}</T>
      </Tap>)}
    </View>
    {!!person.bio && <T v="subhead" tone="white">{person.bio}</T>}
    {!!person.status && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Ionicons name="musical-notes" size={16} color={lime} /><T style={{ color: lime, flex: 1 }} v="subhead">{person.status}</T></View>}
    {!!person.fandom && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Ionicons name="heart" size={18} color={lime} />
      <T tone="white" v="subhead" weight="bold" style={{ flex: 1 }}>{person.fandom.artist} {person.fandom.count >= 10 ? 'superfan' : 'fan'} · {person.fandom.count} loved picks</T>
    </View>}
    {!!person.perfectRounds && <Tap onPress={() => router.push('/trivia')} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Ionicons name="ribbon" size={20} color={lime} /><T tone="white" v="subhead" weight="bold">Trivia ace · {person.perfectRounds} perfect {person.perfectRounds === 1 ? 'round' : 'rounds'}</T>
    </Tap>}
    {actions}
    {!!person.pinnedId && <Tap onPress={() => router.push(`/ranking/${person.pinnedId}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 14, borderTopWidth: 1, borderTopColor: '#ffffff33' }}>
      <Ionicons name="pin" color={lime} size={18} /><T tone="white" weight="bold" style={{ flex: 1 }}>Pinned review</T>
      <Ionicons name="arrow-forward" size={20} color="white" />
    </Tap>}
  </Animated.View>;
}
