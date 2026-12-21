import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { MusicItem } from '../lib/types';
import { useApp } from '../store/AppContext';
import { useRemote } from '../ui/remote';
import { InviteCard } from '../ui/invite';
import { Screen } from '../ui/components';
import { useTask } from '../ui/forms';
import { artistName, credits, rotation } from '../lib/rotation';
import { starterArtists, starterAlbums, starterSongs } from '../lib/starter';
import { MusicPicker, useStarterPicks } from '../ui/MusicPicker';
import { Artwork, Avatar, Button, Card, Ionicons, T, Tap } from '../ui/primitives';
import { space, useTheme } from '../ui/theme';

export default function Onboarding() {
  const { c } = useTheme();
  const { user, people, posts, ratings, following, toggleFollow, completeOnboarding, rememberItem, spotifyConnected } = useApp();
  const [step, setStep] = useState(0), [artists, setArtists] = useState<MusicItem[]>(user?.favoriteArtists || []), [picking, setPicking] = useState(false);
  const { busy, run } = useTask();
  const songs = useStarterPicks('song', step === 1);
  const artistNames = artists.map(artistName);
  const toggle = (item: MusicItem) => setArtists(list => list.some(p => artistName(p) === artistName(item))
    ? list.filter(p => artistName(p) !== artistName(item)) : [...list, item].slice(0, 8));
  const seed = artists[artists.length - 1];
  const related = useRemote<{ items: MusicItem[] }>('/recommendations/artists?' + new URLSearchParams({
    id: seed?.id || '', name: seed?.title || '',
  }), !!user && step === 0 && !!seed && artists.length < 8);
  const matches = rotation(related.data?.items || [], artists, ratings).filter(a => !artistNames.includes(artistName(a)));
  const nearby = (matches.length ? matches : rotation(starterArtists, artists, ratings)
    .filter(a => !artistNames.includes(artistName(a)))).slice(0, 12);
  const suggestions = people.filter(person => person.id !== user?.id && !person.bot).map(person => {
    const music = [...(person.favoriteArtists || []), ...posts.filter(post => post.userId === person.id).flatMap(post => post.items)];
    const shared = artists.filter(a => music.some(item => credits(item, artistName(a))));
    return { person, shared };
  }).filter(row => row.shared.length).sort((a,b) => b.shared.length - a.shared.length).slice(0, 8);
  const picks = rotation([...songs.items, ...starterSongs, ...starterAlbums, ...posts.flatMap(p => p.items)]
    .filter(item => ['song', 'album'].includes(item.kind)), artists, ratings, true).slice(0, 6);
  const finish = async () => { await completeOnboarding(artists); if (router.canGoBack()) router.back(); else router.replace('/(tabs)'); };
  if (!user) return <Screen back title="Your music profile"><Card><T v="headline">Create your account first.</T><Button label="Create account" onPress={() => router.push('/auth')} /></Card></Screen>;
  return <Screen back title="Find your people" footer={<View style={{ gap: space.sm }}>
    <Button label={step === 2 ? 'Start exploring' : 'Continue'} loading={busy} onPress={() => void run(async () => { if (step === 2) await finish(); else { await completeOnboarding(artists, false); setStep(step + 1); } })} />
    <Button label="Finish later" variant="plain" size="md" disabled={busy} onPress={() => void run(finish)} />
  </View>}>
    <View style={{ flexDirection: 'row', gap: 6, marginBottom: space.md }}>
      {[0, 1, 2].map(n => <View key={n} style={{ height: 5, flex: 1, borderRadius: 4, backgroundColor: n <= step ? c.accentFill : c.fillStrong }} />)}
    </View>
    <T v="caption" tone="secondary" style={{ marginBottom: space.sm }}>Step {step + 1} of 3</T>
    <T v="largeTitle">{['Who’s on repeat?', 'Rate what you know', 'Find your first follows'][step]}</T>
    <T v="body" tone="secondary" style={{ marginTop: space.md, marginBottom: space.xl }}>{['Pick up to eight artists. Suggestions change as you choose.', 'Only rate music you know. Skip this step whenever you like.', 'Follow listeners to see their posts on Home.'][step]}</T>
    {step === 0 ? <>
      {!!artists.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {artists.map(item => <Tap key={item.id} accessibilityLabel={'Remove ' + item.title} onPress={() => toggle(item)}
          style={{ maxWidth: '100%', borderRadius: 22, minHeight: 40, backgroundColor: c.accentSoft, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, gap: 6 }}>
          <T v="footnote" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>{item.title}</T>
          <Ionicons name="close" color={c.accent} size={16} />
        </Tap>)}
      </View>}
      <Button label={artists.length ? 'Search more artists' : 'Search artists'} icon="search" variant="secondary" disabled={artists.length >= 8} onPress={() => setPicking(true)} style={{ marginTop: space.lg }} />
      {artists.length < 8 && <>
        <T v="headline" style={{ marginVertical: space.md }}>{matches.length && seed ? 'More like ' + seed.title : artists.length ? 'More artists to explore' : 'Start with a favourite'}</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.lg }}>
          {nearby.map(item => <Tap key={item.id} accessibilityLabel={'Add ' + item.title} onPress={() => toggle(item)} style={{ width: '31%', alignItems: 'center', gap: 6 }}>
            <Artwork item={item} size={76} rounded={38} />
            <T v="footnote" weight="semibold" numberOfLines={2} center>{item.title}</T>
          </Tap>)}
        </View>
      </>}
      <MusicPicker visible={picking} onClose={() => setPicking(false)} selected={artists} limit={8} kinds={['artist']} title="Your favourite artists" spotifyConnected={spotifyConnected} onToggle={toggle} />
    </> : step === 1 ? <>
      {!picks.length && <T v="subhead" tone="secondary" center>{artists.length && songs.loading ? 'Finding tracks…' : 'Search for a favourite or continue without rating.'}</T>}
      <View style={{ gap: space.md }}>{picks.map(item => <Tap key={item.id} accessibilityLabel={'Rate ' + item.title + ' by ' + item.artist}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }} onPress={() => { rememberItem(item); router.push({ pathname: '/rate', params: { itemId: item.id } }); }}>
        <Artwork item={item} size={52} rounded={10} />
        <View style={{ flex: 1 }}><T v="headline" numberOfLines={1}>{item.title}</T><T v="footnote" tone="secondary" numberOfLines={1}>{item.artist}</T></View>
        <Ionicons name="star-outline" color={c.accent} size={22} />
      </Tap>)}</View>
      <Button label="Search for my favourites" variant="plain" onPress={() => router.push('/rate')} />
    </> : <View style={{ gap: space.lg }}>{suggestions.length ? suggestions.map(({ person, shared }) => <View key={person.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`View ${person.name}'s profile`} onPress={() => router.push(`/person/${person.handle.slice(1)}`)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 }}><Avatar name={person.name} seed={person.handle} uri={person.avatar} size={44} /><View style={{ flex: 1 }}><T v="headline" numberOfLines={1}>{person.name}</T><T v="caption" tone="secondary" numberOfLines={1}>Also into {shared.map(a => a.title).join(', ')}</T></View></Pressable>
      <Button label={following.includes(person.handle) ? 'Following' : 'Follow'} variant="secondary" size="sm" disabled={busy} onPress={() => void run(() => toggleFollow(person.handle))} />
    </View>) : <><T tone="secondary">No shared favourites yet. Invite a friend to compare taste.</T><InviteCard compact /></>}</View>}
  </Screen>;
}
