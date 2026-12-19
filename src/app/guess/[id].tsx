import { ChallengeBoard } from '../../ui/ChallengeBoard';
import { ShareStudio } from '../../ui/ShareCards';
import { rememberInvite } from '../../lib/invite';
import { lastRound, matches, saveRound, Round } from '../../lib/lastGame';
import { PlayArt, Vinyl } from '../../ui/StoryArt';
import Animated, { FadeInDown, LinearTransition, ZoomIn } from 'react-native-reanimated';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { guessLink, playable } from '../../lib/guess';
import { shareLink } from '../../lib/links';
import { Ranking } from '../../lib/types';
import { useApp } from '../../store/AppContext';
import { Loading, Screen } from '../../ui/components';
import { useTask } from '../../ui/forms';
import { haptic } from '../../ui/haptics';
import { Artwork, Button, Card, EmptyState, Ionicons, T, Tap } from '../../ui/primitives';
import { useRemote } from '../../ui/remote';
import { radius, space, useTheme } from '../../ui/theme';

function Resume({ post }: { post: Ranking }) {
  const owner = useApp().user?.id;
  const [previous, setPrevious] = useState<Round | null>();
  useEffect(() => {
    let active = true;
    void lastRound(owner).then(round => { if (active) setPrevious(round); });
    return () => { active = false; };
  }, [owner]);
  if (previous === undefined) return <Screen><Loading label="Opening challenge…" /></Screen>;
  return <Guess post={post} previous={previous && matches(previous, post) ? previous : null} />;
}

function Guess({ post, previous }: { post: Ranking; previous: Round | null }) {
  const { c } = useTheme();
  const { height } = useWindowDimensions();
  const compact = height < 760;
  const small = height < 630;
  const { startDraft, setNotice, user } = useApp();
  const { run } = useTask();
  const [order, setOrder] = useState<string[]>(previous?.order || []);
  const [studio, setStudio] = useState(false);
  const [done, setDone] = useState(!!previous);
  const correct = post.items.slice(0, 5);
  // Start alphabetically so the post order never supplies a visual hint.
  const choices = done ? correct : [...correct].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const score = correct.filter((item, i) => order[i] === item.id).length;
  const own = !!user && post.userId === user.id;
  const round = () => ({ id: post.id, handle: post.handle, order, time: Date.now(), edition: JSON.stringify(correct.map(i => i.id)) });
  const create = () => {
    if (!user) void rememberInvite(post.handle);
    startDraft({ ...post, items: correct, subtitle: '' });
    router.push({ pathname: '/builder', params: { mode: 'five' } });
  };
  const join = () => void run(async () => {
    const result = round();
    await saveRound(result);
    router.push({ pathname: '/auth', params: { result: String(result.time) } });
  });
  const share = async () => {
    const message = done ? `I got ${score}/5 on “${post.title}”. Can you beat me?` : `Can you guess ${own ? 'my' : post.author + '’s'} top 5? · ${post.title}`;
    if (await shareLink(message, guessLink(post.id)) === 'copied') setNotice('Challenge copied.');
  };
  if (studio) return <Screen title="Score Story" left={<Button size="sm" label="Done" variant="plain" onPress={() => setStudio(false)} />}>
    <ShareStudio handle={user?.handle || 'Guest'} filename={'riffs-score-' + post.id} footer="Try the same five"
      link={{ message: 'I got ' + score + '/5 on ' + post.handle + '’s top 5. Your turn!', url: guessLink(post.id) }}
      note="Your card shows your score without giving away the order.">
      {(t, _, format) => <PlayArt score={score} items={[]} title={post.handle + ' · ' + post.title} t={t} format={format} />}
    </ShareStudio>
  </Screen>;
  return <Screen key={done ? 'result' : 'play'} back title="Riffs  /  Top 5" footer={done ?
    <View style={{ gap: 5 }}>
      <Button label={user ? 'Challenge my friends' : small ? 'Join to keep my score' : 'Join Riffs to keep my score'} icon={user ? 'add-circle-outline' : 'arrow-forward-circle-outline'} onPress={user ? create : join} />
      <Button size="sm" variant="plain" label="Share score to Stories" icon="logo-instagram" onPress={() => setStudio(true)} />
    </View> :
    <Button label={order.length === 5 ? 'Check my guesses' : 'Pick #' + (order.length + 1) + ' of 5'} disabled={order.length !== 5} iconRight="arrow-forward"
      onPress={() => { haptic.success(); void saveRound(round(), user?.id); setDone(true); }} />}>
    <Animated.View entering={FadeInDown.duration(240)} style={{ backgroundColor: '#141413', borderRadius: 18, padding: compact ? 12 : 16, gap: compact ? 5 : 8, overflow: 'hidden' }}>
      <View style={{ position: 'absolute', right: -36, top: -24, transform: [{ rotate: '-15deg' }] }}><Vinyl accent="#C6FF3D" size={compact ? 94 : 132} /></View>
      <T v="overline" numberOfLines={1} style={{ color: '#C6FF3D', width: '72%' }}>{post.handle}{post.authorBot ? ' · BOT' : ''}</T>
      <T v={compact ? 'headline' : 'title2'} tone="white" numberOfLines={3} style={{ width: compact ? '82%' : '71%' }}>{done ? score + '/5 in the right spot' : post.title}</T>
      <View style={{ flexDirection: 'row', gap: 5, marginTop: compact ? 2 : 8 }}>
        {correct.map((item,i) => <View key={item.id} style={{ flex: 1, height: 5, borderRadius: 4, backgroundColor: (done ? order[i] === item.id : !!order[i]) ? '#C6FF3D' : '#494946' }} />)}
      </View>
      <T v="footnote" style={{ color: '#ddd' }}>{done ? post.title : 'Tap in order, best first.' + (user ? '' : ' No signup.')}</T>
    </Animated.View>
    {done && user && !own && <ChallengeBoard post={post} order={order} />}
    <View style={{ marginVertical: compact ? 6 : space.md, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <T v="headline" accessibilityLiveRegion="polite" style={{ flex: 1 }}>{done ? 'The actual order' : order.length === 5 ? 'Ready to reveal?' : 'What’s #' + (order.length + 1) + '?'}</T>
      {done ? <Button size="sm" variant="plain" label="Play again" onPress={() => { setOrder([]); setDone(false); }} /> :
        !!order.length && <Button size="sm" variant="plain" label="Undo" onPress={() => setOrder(order.slice(0, -1))} />}
    </View>
    {choices.map((item, i) => {
      const guess = order.indexOf(item.id) + 1;
      const hit = guess === i + 1;
      const active = done ? hit : !!guess;
      return <Animated.View key={item.id} entering={FadeInDown.duration(220).delay(i * 48)} layout={LinearTransition.duration(280)}><Tap scaleTo={0.99} accessibilityRole={done ? 'text' : 'button'}
        accessibilityLabel={`${done ? 'Rank ' + (i + 1) : ''} ${item.title}, ${item.artist}${guess ? ', guessed ' + guess : ''}`}
        onPress={done ? undefined : () => setOrder(guess ? order.filter(id => id !== item.id) : [...order, item.id])}
        style={{ backgroundColor: c.surface, borderRadius: radius.md, padding: small ? 5 : compact ? 7 : 9, marginBottom: compact ? 5 : 8, gap: compact ? 8 : 10, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: active ? c.accent : c.border }}>
        {done && <T weight="bold">{i + 1}</T>}
        <Artwork item={item} size={small ? 36 : compact ? 42 : 50} />
        <View style={{ flex: 1 }}><T v={compact ? 'subhead' : 'callout'} weight="bold" numberOfLines={2}>{item.title}</T><T v="footnote" tone="secondary" numberOfLines={1}>{item.artist}</T></View>
        {done && !hit ? <T v="footnote" tone="secondary">You · #{guess}</T> :
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: active ? c.accentFill : c.fill, justifyContent: 'center', alignItems: 'center' }}>
            {done ? <Ionicons name="checkmark" size={20} color={c.onAccent} /> : <Animated.View key={guess} entering={ZoomIn.duration(200)}><T weight="bold" tone="onAccent">{guess || ''}</T></Animated.View>}
          </View>}
      </Tap></Animated.View>;
    })}
    {done ? <View style={{ gap: 6, marginTop: 8 }}>
      <Button label="Share my score" icon="share-outline" variant="secondary" onPress={() => void run(share)} />
      {!user && <Button label="Make my own Top 5" variant="inverse" onPress={create} />}
      {user && <Button label="Invite friends to compare tastes" icon="people-outline" variant="secondary" onPress={() => router.push('/friends')} />}
      {user && !own && <Button label={'Compare taste with ' + post.handle} icon="disc-outline" variant="secondary" onPress={() => router.push({ pathname: '/join/[handle]', params: { handle: post.handle.slice(1) } })} />}
      <Button label="Play today’s music trivia" icon="flash-outline" variant="secondary" onPress={() => router.push('/trivia')} />
      <Button label="See the original ranking" variant="plain" onPress={() => router.replace(`/ranking/${post.id}`)} />
    </View> : <Button label="Challenge a friend" icon="share-outline" variant="plain" onPress={() => void run(share)} />}
  </Screen>;
}

export default function GuessScreen() {
  const { id, resume } = useLocalSearchParams<{ id: string; resume?: string }>();
  const { user } = useApp();
  const { data, loading, error, reload } = useRemote<{ post: Ranking }>(`/posts/${encodeURIComponent(id)}`);
  if (loading) return <Screen back title="Guess my top 5"><Loading label="Getting the picks…" /></Screen>;
  if (error || !data || !playable(data.post)) return <Screen back title="Guess my top 5"><Card>
    <EmptyState icon="lock-closed-outline" title="Challenge unavailable" text="This needs a public ranking with at least five picks." action={<Button label="Try again" onPress={reload} />} />
  </Card></Screen>;
  return <Resume post={data.post} key={[id,user?.id,resume].join(':')} />;
}
