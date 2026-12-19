import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '../../lib/api';
import { rememberInvite } from '../../lib/invite';
import { useRemote } from '../../ui/remote';
import { Profile, Rating } from '../../lib/types';
import { useApp } from '../../store/AppContext';
import { goBack, Loading, Screen } from '../../ui/components';
import { FavoriteArtists, MatchCard, StatusBubble } from '../../ui/equals';
import { useTask } from '../../ui/forms';
import { haptic } from '../../ui/haptics';
import { Artwork, Avatar, Tap, Button, Card, EmptyState, IconButton, T } from '../../ui/primitives';
import { space } from '../../ui/theme';

function ComparePicks({ handle }: { handle: string }) {
  const { ratings, rememberItem } = useApp();
  const { data, error, reload } = useRemote<{ ratings: Rating[] }>('/people/' + encodeURIComponent(handle.slice(1)), true, false);
  const rated = new Set(ratings.map(r => r.item.id));
  const picks = data?.ratings.filter(r => !rated.has(r.item.id)).slice(0, 3) || [];
  return <Card style={{ marginTop: space.md, gap: 12 }}>
    <T v="headline">{picks.length ? 'Rate a pick from ' + handle : 'Compare your taste'}</T>
    {picks.map(({ item }) => <Tap key={item.id} accessibilityLabel={'Rate ' + item.title}
      onPress={() => { rememberItem(item); router.push({ pathname: '/rate', params: { itemId: item.id, compareFriend: handle.slice(1) } }); }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Artwork item={item} size={46} />
      <View style={{ flex: 1 }}><T weight="bold" numberOfLines={1}>{item.title}</T><T v="footnote" tone="secondary" numberOfLines={1}>{item.artist}</T></View>
      <T weight="semibold" tone="accent">Rate</T>
    </Tap>)}
    {!!error && <Button label="Retry picks" variant="plain" onPress={reload} />}
    {!picks.length && !error && <Button label="Rate a favourite" variant="secondary" onPress={() => router.push({ pathname: '/rate', params: { compareFriend: handle.slice(1) } })} />}
    <Button label="Invite another friend" icon="people-outline" variant="secondary" onPress={() => router.push('/friends')} />
  </Card>;
}

/** Where an invite link lands in the app: who invited you, and one clear next step. */
export default function JoinScreen() {
  const { handle = '' } = useLocalSearchParams<{ handle: string }>();
  const { user } = useApp();
  return <Invite key={handle + ':' + (user?.id || '')} handle={handle} />;
}

function Invite({ handle }: { handle: string }) {
  const { user, following, toggleFollow } = useApp();
  const [challenge, setChallenge] = useState<{ id: string; title: string } | null>(null);
  const [inviter, setInviter] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  const { busy, run } = useTask();
  const userId = user?.id;
  useEffect(() => {
    let active = true;
    api<{ inviter: Profile; challenge: { id: string; title: string } | null }>(`/invites/${encodeURIComponent(handle.toLowerCase())}`)
      .then((r) => { if (active) { setInviter(r.inviter); setChallenge(r.challenge); if (!userId) void rememberInvite(handle); } })
      .catch((e) => { if (active) setError(errorMessage(e)); });
    // Kept until signup, even if they look around first.
    return () => { active = false; };
  }, [handle, userId]);
  const close = <IconButton icon="close" label="Close" onPress={() => (router.canGoBack() ? goBack() : router.replace('/'))} size={36} />;

  if (error) return <Screen left={close} title="Invite"><Card style={{ marginTop: space.xl }}><EmptyState icon="link-outline" title="This invite isn’t valid any more" text="You can still join Riffs and find your friends in Discover."
    action={<Button label={user ? 'Go to Riffs' : 'Join Riffs'} inline onPress={() => router.replace(user ? '/' : '/auth')} />} /></Card></Screen>;
  if (!inviter) return <Screen left={close} title="Invite"><Loading label="Opening your invite…" /></Screen>;

  const self = user?.id === inviter.id;
  const followed = following.includes(inviter.handle);
  const firstName = inviter.handle;
  return <Screen left={close} title="Invite"
    footer={self ? <Button label="Back to my profile" variant="secondary" onPress={() => router.replace('/(tabs)/profile')} />
      : user ? <Button label={followed ? `See ${firstName}’s profile` : `Follow ${firstName}`} icon={followed ? 'person' : 'person-add'} loading={busy}
        onPress={() => void run(async () => { if (!followed) { await toggleFollow(inviter.handle); haptic.success(); } router.replace(`/person/${inviter.handle.slice(1)}`); })} />
      : <View style={{ gap: space.sm }}>
        <Button label="Join Riffs" icon="sparkles" onPress={() => router.push({ pathname: '/auth', params: { friend: inviter.handle.slice(1) } })} />
        <Button label="I already have an account" variant="plain" onPress={() => router.push({ pathname: '/auth', params: { mode: 'login', friend: inviter.handle.slice(1) } })} />
      </View>}>
    <View style={{ alignItems: 'center', paddingTop: space.xl }}>
      <T v="overline" tone="accent">{self ? 'Your invite link' : followed ? 'Following' : 'Friend pass'}</T>
      <View style={{ marginTop: space.lg }}><StatusBubble status={inviter.status} /></View>
      <Avatar name={inviter.name} seed={inviter.handle} uri={inviter.avatar} size={64} />
      <T v="title1" center style={{ marginTop: space.md }}>{self ? 'This is what friends see' : followed ? 'You’re connected' : `${inviter.handle} invited you to Riffs`}</T>
      {(self || followed) && <T v="subhead" tone="secondary">{inviter.handle}</T>}
      {!followed && !!inviter.bio && <T numberOfLines={2} v="body" center style={{ marginTop: space.sm, maxWidth: 360 }}>{inviter.bio}</T>}
    </View>
    {challenge && !self && <Card style={{ gap: 10, marginTop: space.lg }}>
      <T v="overline" tone="secondary">GUESS THE TOP 5</T>
      <T v="title3">{challenge.title}</T>
      <Button label="Play the challenge" icon="game-controller-outline" onPress={() => router.push(`/guess/${challenge.id}`)} />
      {!user && <T center tone="secondary" v="footnote">No account needed to play.</T>}
    </Card>}
    <FavoriteArtists items={inviter.favoriteArtists} />
    {user && !self && <><MatchCard handle={inviter.handle} /><ComparePicks handle={inviter.handle} /></>}
    {!followed && <Card style={{ marginTop: space.xl, gap: space.sm }}>
      <T v="headline">{self ? 'Share it with friends' : 'What happens next'}</T>
      <T v="subhead" tone="secondary">{self
        ? 'When a friend accepts your invite at signup, you’ll see them in Activity and can follow back.'
        : user ? `Follow ${firstName} to see their ratings and hot takes in your Following feed.`
        : `Choose whether to follow ${firstName} at signup. Rate a few albums and Riffs shows how close your taste is.`}</T>
    </Card>}
  </Screen>;
}
