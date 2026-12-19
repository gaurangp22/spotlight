import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { playable } from '../lib/guess';
import { inviteLink } from '../lib/links';
import { Profile, TasteMatch } from '../lib/types';
import { useApp } from '../store/AppContext';
import { Loading, Screen, SignInGate } from '../ui/components';
import { ShareStudio } from '../ui/ShareCards';
import { PlayArt, ScanCode, Vinyl } from '../ui/StoryArt';
import { useInvite } from '../ui/invite';
import { Artwork, Button, Card, Ionicons, ListGroup, ListRow, SectionHeader, T, Tap } from '../ui/primitives';
import { useRemote } from '../ui/remote';
import { font, radius, space } from '../ui/theme';

function MatchStory({ match }: { match: string }) {
  const { user } = useApp();
  const { data, error, reload } = useRemote<TasteMatch>('/people/' + encodeURIComponent(match) + '/match', !!user, false);
  if (!user) return null;
  const percent = data?.percent;
  const done = () => router.canGoBack() ? router.back() : router.replace('/friends');
  return <Screen title="Taste match" left={<Button label="Done" size="sm" variant="plain" onPress={done} />}>
    {error ? <Card><T>{error}</T><Button label="Retry" variant="plain" onPress={reload} /></Card>
      : !data ? <Loading label="Comparing ratings…" />
      : percent == null ? <Button label="Rate music together" onPress={() => router.replace({ pathname: '/join/[handle]', params: { handle: match } })} />
      : <ShareStudio handle={user.handle} filename="riffs-match" footer="Compare your taste with mine"
        note="Only your handle and match percentage appear. Your friend’s identity and ratings stay off the card."
        link={{ url: inviteLink(user.handle), message: 'My friend and I got a ' + percent + '% taste match. How close are we?' }}>
        {(t, _, format) => <View style={{ gap: format === 'story' ? 20 : 12 }}>
          <Text style={{ color: t.accent, fontFamily: font.heavy, fontSize: 12, letterSpacing: 1.6 }}>TASTE MATCH</Text>
          <View style={{ height: 158, justifyContent: 'center' }}>
            <View style={{ position: 'absolute', right: 0 }}><Vinyl accent={t.accent} size={158} /></View>
            <View style={{ alignSelf: 'flex-start', marginLeft: 7, paddingHorizontal: 16, backgroundColor: t.accent, borderRadius: 18, transform: [{ rotate: '-6deg' }] }}>
              <Text style={{ fontFamily: font.heavy, fontSize: 76, lineHeight: 115, letterSpacing: -5, color: t.bg }}>{percent}%</Text>
            </View>
          </View>
          <Text style={{ color: t.fg, fontFamily: font.heavy, fontSize: 35, lineHeight: 38, letterSpacing: -1.5 }}>How close is our music taste?</Text>
          <Text style={{ color: t.muted, fontFamily: font.medium, fontSize: 14 }}>That’s my match with a friend. Your turn.</Text>
        </View>}
      </ShareStudio>}
  </Screen>;
}

export default function Friends() {
  const { match } = useLocalSearchParams<{ match?: string }>();
  const { user, rankings } = useApp();
  const { invite, busy } = useInvite();
  const { data, reload, loading, error } = useRemote<{ joined: Profile[] }>('/me/invites', !!user, false);
  const [studio, setStudio] = useState(false);
  if (!user) return <SignInGate title="Invite friends" text="Sign in to get a personal invite link and make a Story for your friends." />;
  if (match && /^[a-z0-9_]{3,24}$/.test(match)) return <MatchStory match={match} />;
  const link = inviteLink(user.handle), games = rankings.filter(playable);
  if (studio) return <Screen title="Friend pass" left={<Button label="Done" size="sm" variant="plain" onPress={() => setStudio(false)} />}>
    <ShareStudio handle={user.handle} filename={'riffs-invite-' + user.handle.slice(1)} footer="Get your friend pass"
      note="Friends can follow you when they sign up through this link." link={{ url: link, message: 'Think our music taste matches? Find out on Riffs.' }}>
      {(t, _, format) => <PlayArt invite items={user.favoriteArtists || []} title="Let’s compare our Top 5." t={t} format={format} />}
    </ShareStudio>
  </Screen>;
  return <Screen back title="Invite friends" large onRefresh={reload} refreshing={loading}>
    <View style={{ borderRadius: radius.lg, backgroundColor: '#141416', gap: 14, padding: 20 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1, gap: 6 }}>
          <T v="overline" style={{ color: '#C6FF3D' }}>FRIEND PASS</T>
          <T v="title2" tone="white">Scan to join me</T>
          <T v="subhead" tone="white">{user.handle}</T>
        </View>
        <ScanCode size={108} url={link} />
      </View>
      <T style={{ color: '#CACACF' }} v="subhead">Friends can follow you at signup. Rate three picks each to start comparing tastes.</T>
      <Button label="Share my invite" icon="share-outline" loading={busy} onPress={invite} />
      <Button label="Make an Instagram Story" icon="logo-instagram" variant="secondary" onPress={() => setStudio(true)} />
      {/localhost|127\.0\.0\.1/.test(link) && <T v="caption" tone="white">Local preview · This link and QR work on this computer only.</T>}
    </View>
    <SectionHeader title="Who knows you best?" />
    <T v="subhead" tone="secondary">Send a Top 5 to the group chat. Friends can guess without signing up and join the scoreboard with an account.</T>
    <View style={{ gap: 10, marginVertical: space.md }}>
      {games.slice(0,5).map(post => <Card key={post.id} style={{ gap: 12 }}>
        <Tap onPress={() => router.push(`/ranking/${post.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Artwork item={post.items[0]} size={48} />
          <View style={{ flex: 1 }}><T v="headline" numberOfLines={2}>{post.title}</T><T v="footnote" tone="secondary">See scoreboard</T></View>
          <Ionicons name="chevron-forward" size={18} color="#878787" />
        </Tap>
        <Button label="Share challenge" icon="share-outline" size="md" variant="secondary" onPress={() => router.push(`/share/${post.id}`)} />
      </Card>)}
      <Button label="Create a Top 5" icon="add" onPress={() => router.push('/(tabs)/create')} />
    </View>
    <ListGroup header="Joined through your link">
      {data?.joined.map(person => <ListRow key={person.id} title={person.name} subtitle={person.handle} onPress={() => router.push(`/person/${person.handle.slice(1)}`)} />)}
      {!data?.joined.length && <ListRow title={error ? 'Retry' : loading ? 'Checking invites…' : 'Your first friend will appear here'} chevron={false} onPress={reload} />}
    </ListGroup>
  </Screen>;
}
