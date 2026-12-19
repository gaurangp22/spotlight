import { playable, guessLink } from '../../lib/guess';
import { PlayArt } from '../../ui/StoryArt';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { errorMessage } from '../../lib/api';
import { postLink } from '../../lib/links';
import { useApp } from '../../store/AppContext';
import { goBack, Loading, Screen } from '../../ui/components';
import { Button, Card, IconButton, Segmented, T } from '../../ui/primitives';
import { space } from '../../ui/theme';
import { PostCardBody, postFooter, ShareStudio } from '../../ui/ShareCards';

const titles = { ranking: 'Share ranking', moodboard: 'Share mood board', review: 'Share review', pod: 'Share pod', take: 'Share take' };

export default function ShareScreen() {
  const { id, published } = useLocalSearchParams<{ id: string; published?: string }>();
  const [mode, setMode] = useState<'challenge' | 'reveal'>('challenge');
  const { user, allRankings, loadPost, setNotice } = useApp();
  const post = allRankings.find((entry) => entry.id === id);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => { let active = true; loadPost(id).then(() => { if (active) setFailure(null); }).catch((e) => { if (active) { const message = errorMessage(e); setFailure({ id, message }); setNotice(message); } }); return () => { active = false; }; }, [id, loadPost, setNotice, attempt]);
  const close = <IconButton icon="close" label="Close" onPress={published === '1' ? () => router.replace({ pathname: '/ranking/[id]', params: { id } }) : goBack} size={36} />;
  if (!post || failure?.id === id) return <Screen left={close} title="Share">{failure?.id === id ? <Card style={{ gap: space.md, marginTop: space.lg }}><T v="headline">This post isn’t available</T><T v="subhead" tone="secondary">{failure.message}</T><Button label="Try again" variant="secondary" onPress={() => { setFailure(null); retry((v) => v + 1); }} /></Card> : <Loading label="Preparing your card…" />}</Screen>;

  const game = playable(post);
  const challenge = game && mode === 'challenge';
  const mine = post.userId === user?.id;
  const choices = post.items.slice(0, 5).sort((a,b) => a.id.localeCompare(b.id));
  return <Screen left={close} title={published === '1' && mine ? 'Top 5 published' : titles[post.kind ?? 'ranking']}>
    {game && <Segmented value={mode} onChange={setMode} options={[{ value: 'challenge', label: 'Challenge' }, { value: 'reveal', label: 'Reveal order' }]} style={{ marginBottom: 12 }} />}
    {challenge ? <ShareStudio handle={post.handle} filename={`riffs-guess-${post.id}`} footer="Guess all five in order"
      link={{ message: 'Can you guess ' + (mine ? 'my' : post.handle + '’s') + ' top 5?', url: guessLink(post.id) }}
      note="The order stays hidden. Friends can play in their browser.">
      {(t, _, format) => <PlayArt t={t} format={format} items={choices} title={post.title} />}
    </ShareStudio> : <ShareStudio handle={post.handle} filename={`riffs-${post.id}`} footer={(format) => postFooter(post, format)}
      link={post.isSample || post.visibility !== 'public' ? undefined : { message: post.title, url: postLink(post.id) }}
      note={post.visibility !== 'public' ? 'Anyone you send the image to can see it. This export has no public link.'
        : post.kind === 'pod' && post.open ? 'Share the card, or send the link so friends can add their picks.' : 'Share the card anywhere, or send a link so friends can weigh in.'}>
      {(t, width, format) => <PostCardBody post={post} t={t} width={width} format={format} />}
    </ShareStudio>}
  </Screen>;
}
