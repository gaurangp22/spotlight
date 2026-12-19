import { ChallengeBoard } from '../../ui/ChallengeBoard';
import { playable } from '../../lib/guess';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { api, errorMessage } from '../../lib/api';
import { sizedArtworkUrl } from '../../lib/artwork';
import { activeKinds, categories, formatScore } from '../../lib/categories';
import { displayDate } from '../../lib/dates';
import { postLink, shareLink } from '../../lib/links';
import { useAppActions, useSession, useSyncData } from '../../store/AppContext';
import { Loading, MusicRow, Screen, ScoreBadge, visibilityIcon, visibilityLabel } from '../../ui/components';
import { MusicPicker, useAvailableKinds } from '../../ui/MusicPicker';
import { MusicItem } from '../../lib/types';
import { haptic } from '../../ui/haptics';
import { MoodGrid } from '../../ui/mood';
import { PollCard, TrackPill } from '../../ui/equals';
import { RankingReveal } from '../../ui/RankingReveal';
import { SavePostRow } from '../../ui/library';
import { Artwork, Avatar, Badge, BotBadge, Button, Card, Dialog, IconButton, Ionicons, ListGroup, ListRow, SectionHeader, T, Tap, TextField } from '../../ui/primitives';
import { curve, makeStyles, noOutline, radius, space, type, useTheme } from '../../ui/theme';

const CommentText = React.memo(function CommentText({ text }: { text: string }) {
  const parts: ReactNode[] = []; let cursor = 0;
  for (const match of text.matchAll(/(?:^|[^a-zA-Z0-9_])@([a-z0-9_]{3,24})(?![a-z0-9_])/gi)) {
    const start = match.index! + match[0].indexOf('@'), end = start + match[1].length + 1;
    parts.push(text.slice(cursor, start));
    parts.push(<T key={start} tone="accent" accessibilityRole="link" onPress={() => router.push(`/person/${match[1].toLowerCase()}`)}>@{match[1]}</T>);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return <T v="body">{parts}</T>;
});

function ClubUpdates({ id }: { id: string }) {
  const { loadPost } = useAppActions();
  const [paused, setPaused] = useState(false);
  const [offline, setOffline] = useState(false);
  useFocusEffect(useCallback(() => {
    if (paused) return;
    let active = true;
    let pending = false;
    const timer = setInterval(async () => {
      if (pending || AppState.currentState !== 'active') return;
      pending = true;
      try { await loadPost(id); if (active) setOffline(false); }
      catch { if (active) setOffline(true); }
      finally { pending = false; }
    }, 10000);
    return () => { active = false; clearInterval(timer); };
  }, [id, loadPost, paused]));
  return <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
      <T v="footnote" tone="secondary" style={{ flex: 1 }}>{paused ? 'Updates paused' : offline ? 'Reconnecting…' : 'Refreshes every 10 seconds'}</T>
      <Button label={paused ? 'Resume' : 'Pause'} size="sm" variant="plain" onPress={() => setPaused(value => !value)} />
    </View>;
}

/** Isolated comment input so typing never re-renders the hero, 500 pod items, or 200 comments. */
const CommentComposer = React.memo(function CommentComposer({
  inputRef, replyTitle, replyAuthor, busy, onClearReplyItem, onClearReplyComment, onSubmit,
}: {
  inputRef: React.RefObject<TextInput | null>; replyTitle?: string; replyAuthor?: string; busy: boolean;
  onClearReplyItem: () => void; onClearReplyComment: () => void; onSubmit: (text: string) => Promise<boolean>;
}) {
  const s = useStyles();
  const { c } = useTheme();
  const [comment, setComment] = useState('');
  const handleSend = useCallback(async () => {
    const trimmed = comment.trim();
    if (!trimmed) return;
    if (await onSubmit(trimmed)) setComment('');
  }, [comment, onSubmit]);

  return <View style={{ gap: space.sm }}>
    {replyAuthor !== undefined && <Button label={`Cancel reply to ${replyAuthor || 'comment'}`} variant="plain" size="sm" onPress={onClearReplyComment} />}
    {replyTitle && <Pressable accessibilityRole="button" accessibilityLabel="Stop replying to this pick" onPress={onClearReplyItem} style={s.replyTag}>
      <Ionicons name="return-down-forward" size={14} color={c.accent} /><T v="caption" tone="accent" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>On “{replyTitle}”</T><Ionicons name="close" size={14} color={c.accent} />
    </Pressable>}
    <View style={s.composer}>
      <TextInput ref={inputRef} accessibilityLabel="Add a comment" style={[type.body, s.composerInput, { color: c.text }, noOutline]} value={comment} onChangeText={setComment}
        placeholder={replyTitle ? 'Say something about this pick' : 'Add to the conversation'} placeholderTextColor={c.secondary} selectionColor={c.accent} maxLength={1000} multiline maxFontSizeMultiplier={1.4}
        // Browsers default a textarea to two rows; start at one and let it grow.
        numberOfLines={Platform.OS === 'web' ? 1 : undefined} />
      <Tap onPress={() => void handleSend()} disabled={!comment.trim() || busy} feedback={false} scaleTo={0.88} accessibilityLabel="Send comment" style={[s.send, { backgroundColor: comment.trim() ? c.accentFill : c.fillStrong }]}>
        <Ionicons name="arrow-up" size={19} color={comment.trim() ? c.onAccent : c.tertiary} />
      </Tap>
    </View>
  </View>;
});

export default function RankingScreen() {
  const s = useStyles();
  const { c } = useTheme();
  const { id, reveal } = useLocalSearchParams<{ id: string; reveal?: string }>();
  // Arriving from Publish plays a short countdown before the list appears.
  const [revealing, setRevealing] = useState(reveal === '1');
  const { user, spotifyConnected } = useSession();
  const { postsById } = useSyncData();
  const { refresh, toggleReaction, startDraft, startTake, addComment, loadPost, editRanking, startMood, deletePost, deleteComment, setNotice, rememberItem, contribute, removeFromPod } = useAppActions();
  const kinds = useAvailableKinds(activeKinds);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const ranking = postsById.get(id);
  const clubId = ranking?.clubId;
  const [replyItem, setReplyItem] = useState<string | undefined>();
  const [replyComment, setReplyComment] = useState<string | undefined>();
  const userId = user?.id;
  const loadKey = `${id}:${userId ?? 'guest'}`;
  const [loadFailure, setLoadFailure] = useState<{ key: string; message: string } | null>(null);
  const loadError = loadFailure?.key === loadKey ? loadFailure.message : '';
  const [deleting, setDeleting] = useState(false), [reporting, setReporting] = useState<false | { comment?: string; author?: string }>(false), [reason, setReason] = useState('');
  const input = useRef<TextInput>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (error) { haptic.warn(); setNotice(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  const hasCachedRef = useRef(!!ranking);
  useEffect(() => { hasCachedRef.current = !!ranking; }, [ranking]);

  useEffect(() => {
    const controller = new AbortController();
    loadPost(id)
      .then(() => { if (!controller.signal.aborted) setLoadFailure(null); })
      .catch((e) => {
        if (controller.signal.aborted) return;
        const msg = errorMessage(e);
        if (hasCachedRef.current) setNotice(msg);
        else setLoadFailure({ key: loadKey, message: msg });
      });
    return () => controller.abort();
  }, [id, userId, loadKey, loadPost, setNotice]);

  // A light taste signal: opening a post nudges For You and starter picks toward its genres.
  useEffect(() => {
    if (!userId || !id) return;
    const controller = new AbortController();
    api(`/posts/${encodeURIComponent(id)}/open`, { method: 'POST', signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, [id, userId]);

  const comments = useMemo(() => ranking?.comments ?? [], [ranking?.comments]);
  const itemIndexMap = useMemo(() => new Map((ranking?.items ?? []).map((item, idx) => [item.id, idx])), [ranking?.items]);
  const commentAuthorMap = useMemo(() => new Map(comments.map((entry) => [entry.id, entry.author])), [comments]);

  const submitComment = useCallback(async (text: string) => {
    if (!ranking) return false;
    let ok = false;
    await run(async () => {
      await addComment(ranking.id, text, replyItem, replyComment);
      haptic.success(); setReplyItem(undefined); setReplyComment(undefined);
      ok = true;
    });
    return ok;
  }, [addComment, ranking, replyComment, replyItem, run]);

  const clearReplyItem = useCallback(() => setReplyItem(undefined), []);
  const clearReplyComment = useCallback(() => { setReplyComment(undefined); setReplyItem(undefined); }, []);

  if (!ranking) return <Screen back title="Post">{loadError
    ? <Card style={{ marginTop: space.xl, gap: space.md }}><T v="headline">This post isn’t available</T><T v="subhead" tone="secondary">{loadError}</T><Button label="Try again" variant="secondary" onPress={() => void run(async () => { await loadPost(id); setLoadFailure(null); })} /></Card>
    : <Loading label="Loading post…" />}</Screen>;

  const joinPost = () => router.push({ pathname: '/auth', params: { post: ranking.id } });
  const owned = !!user && ranking.userId === user.id;
  const isMood = ranking.kind === 'moodboard';
  const isReview = ranking.kind === 'review';
  const isPod = ranking.kind === 'pod';
  const isTake = ranking.kind === 'take';
  const album = ranking.album;
  const reviewed = isReview ? ranking.items[0] : undefined;
  const canContribute = isPod && !ranking.clubId && !ranking.isSample && (owned || !!ranking.open);
  const openItem = (item: MusicItem) => { rememberItem(item); router.push(`/item/${encodeURIComponent(item.id)}`); };
  const kindLabel = ranking.clubId ? 'Album club' : album ? 'Album rating' : isTake ? ranking.poll ? 'Poll' : 'Hot take' : isMood ? 'Mood board' : isReview ? 'Review' : isPod ? 'Pod' : 'Ranking';
  const reacted = !!ranking.reacted;
  const origin = ranking.originId ? postsById.get(ranking.originId) : undefined;
  const replyTitle = replyItem ? ranking.items[itemIndexMap.get(replyItem) ?? -1]?.title : undefined;
  const replyAuthor = replyComment ? (commentAuthorMap.get(replyComment) ?? '') : undefined;
  const cover = sizedArtworkUrl(ranking.items.find((item) => item.artwork)?.artwork, 100);
  const makeMine = () => {
    if (album) { rememberItem(album); router.push({ pathname: '/album-rate', params: { itemId: album.id } }); return; }
    startDraft(ranking); router.push('/builder');
  };
  const replyTo = (itemId: string) => { setReplyItem(itemId); setReplyComment(undefined); if (user && !ranking.isSample) input.current?.focus(); };

  const composer = ranking.isSample ? <T v="footnote" tone="secondary" center>This is an example. Make your own version to start a real conversation.</T>
    : !user ? <Button label="Sign in to join the conversation" variant="secondary" onPress={() => joinPost()} />
    : <CommentComposer inputRef={input} replyTitle={replyTitle} replyAuthor={replyAuthor} busy={busy}
      onClearReplyItem={clearReplyItem} onClearReplyComment={clearReplyComment} onSubmit={submitComment} />;

  return <Screen back title={kindLabel} footer={composer}
    right={<IconButton icon="share-outline" label="Share" onPress={() => router.push(`/share/${ranking.id}`)} size={38} />}>
    {playable(ranking) && owned && <ChallengeBoard post={ranking} />}
    {playable(ranking) && !owned && <Button style={{ marginVertical: space.md }} label="Guess the top 5" icon="game-controller-outline"
      onPress={() => router.push(`/guess/${ranking.id}`)} />}
    <View style={s.hero}>
      {cover ? <Image source={{ uri: cover }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" blurRadius={Platform.OS === 'android' ? 25 : 40} transition={200} />
        : <View style={[StyleSheet.absoluteFill, { backgroundColor: ranking.items[0]?.color ?? '#15131C' }]} />}
      <LinearGradient colors={['rgba(0,0,0,0.25)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,0.82)']} style={StyleSheet.absoluteFill} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {ranking.isSample ? <Badge label="Example" tone="inverse" /> : <Badge label={visibilityLabel[ranking.visibility]} icon={visibilityIcon[ranking.visibility]} tone="inverse" />}
        {!!origin && <Badge label="Remix" icon="git-branch-outline" tone="inverse" />}
      </View>
      {reviewed ? <Pressable accessibilityRole="button" accessibilityLabel={`Open ${reviewed.title}`} onPress={() => openItem(reviewed)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, marginTop: space.xl }}>
        <View>
          <Artwork item={reviewed} size={112} rounded={radius.md} />
          {ranking.score !== undefined && <View style={{ position: 'absolute', right: -10, bottom: -10 }}><ScoreBadge score={ranking.score} size={52} ring /></View>}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <T v="title2" style={{ color: '#FFFFFF' }} numberOfLines={3}>{reviewed.title}</T>
          <T v="subhead" style={{ color: '#FFFFFFCC' }} numberOfLines={1}>{reviewed.artist}</T>
          <T v="caption" style={{ color: '#FFFFFF99' }}>{categories[reviewed.kind].label}</T>
        </View>
      </Pressable> : <T v="title1" style={{ color: '#FFFFFF', marginTop: space.xl }}>{ranking.title}</T>}
      {!!ranking.subtitle && (!isReview || ranking.subtitle.length <= 320) && <T v="body" style={{ color: isReview ? '#FFFFFF' : '#FFFFFFCC', marginTop: isReview ? space.lg : space.sm }}>{isReview ? `“${ranking.subtitle}”` : ranking.subtitle}</T>}
      {isPod && ranking.open && <View style={{ marginTop: space.md }}><Badge label="Open — anyone can add" icon="people" tone="inverse" /></View>}
      <Pressable accessibilityRole="button" accessibilityLabel={`View ${ranking.author}’s profile`} disabled={ranking.isSample} onPress={() => router.push(`/person/${ranking.handle.slice(1)}`)} style={s.author}>
        <Avatar name={ranking.author} seed={ranking.handle} uri={ranking.avatar} size={34} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}><T v="callout" weight="semibold" style={{ color: '#FFFFFF' }}>{ranking.author}</T>{ranking.authorBot && <BotBadge />}</View>
          <T v="caption" style={{ color: '#FFFFFFB3' }}>{displayDate(ranking.updatedAt || ranking.createdAt)} · {isTake ? kindLabel : isMood ? 'Mood board' : isReview ? 'Review' : isPod ? `${ranking.items.length} items` : `${ranking.items.length} picks`}</T>
        </View>
      </Pressable>
    </View>

    {isReview && !!ranking.subtitle && ranking.subtitle.length > 320 && editingText === null && <Card style={{ marginTop: space.md }}><T selectable>{ranking.subtitle}</T></Card>}
    {isReview && owned && <ListGroup style={{ marginTop: space.md }}>
      <ListRow icon="pencil" title="Edit review" subtitle="Keep the same score and position" onPress={() => setEditingText(ranking.subtitle || '')} />
      {ranking.visibility === 'public' && <ListRow icon="pin" disabled={busy} title={user?.pinnedId === id ? 'Unpin review' : 'Pin review to profile'}
        onPress={() => void run(async () => {
          const postId = user?.pinnedId === id ? null : id;
          await api('/me/pin', { method: 'PUT', body: { postId } });
          await refresh({ silent: true });
          setNotice(postId ? 'Pinned to your profile.' : 'Review unpinned.');
        })} />}
    </ListGroup>}
    {isReview && owned && editingText !== null && <Card style={{ marginTop: space.md }}>
      <TextField label="Review" value={editingText} onChangeText={setEditingText} maxLength={10000} multiline hint={editingText.length + '/10000'} />
      <Button label="Save review" loading={busy} onPress={() => void run(async () => {
        await api('/me/review', { method: 'PATCH', body: { postId: id, review: editingText } });
        await refresh({ silent: true }); await loadPost(id); setEditingText(null);
      })} />
      <Button label="Cancel" variant="plain" disabled={busy} onPress={() => setEditingText(null)} />
    </Card>}
    <View style={s.actions}>
      <Tap onPress={() => user ? void run(() => toggleReaction(ranking.id, reacted, ranking)) : joinPost()} disabled={busy || ranking.isSample} feedback="press" accessibilityLabel={reacted ? `Remove your agree. ${ranking.reactionCount} agrees` : `Agree. ${ranking.reactionCount} agrees`} accessibilityState={{ selected: reacted }} style={[s.action, reacted && { backgroundColor: c.accentSoft }]}>
        <Ionicons name={reacted ? 'heart' : 'heart-outline'} size={20} color={reacted ? c.heart : c.text} /><T v="footnote" weight="semibold" tone={reacted ? 'accent' : 'primary'} tabular>{ranking.reactionCount}</T>
      </Tap>
      <Tap onPress={() => user && !ranking.isSample ? input.current?.focus() : undefined} accessibilityLabel={`${comments.length} comments`} style={s.action}>
        <Ionicons name="chatbubble-outline" size={19} color={c.text} /><T v="footnote" weight="semibold" tabular>{comments.length}</T>
      </Tap>
      {!isMood && !isReview && !isPod && !isTake && <Button label={album ? 'Rate it too' : 'Make mine'} icon="git-branch-outline" size="md" style={{ flex: 1.6 }} onPress={makeMine} />}
      {reviewed && <Button label={owned ? 'Video review' : 'Rate it too'} icon={owned ? 'videocam' : 'star'} size="md" style={{ flex: 1.6 }}
        onPress={() => { rememberItem(reviewed); router.push(owned ? { pathname: '/video', params: { itemId: reviewed.id } } : { pathname: '/rate', params: { itemId: reviewed.id } }); }} />}
      {canContribute && <Button label="Add to pod" icon="add" size="md" style={{ flex: 1.6 }} onPress={() => user ? setAdding(true) : joinPost()} />}
    </View>

    {reviewed && !owned && !ranking.isSample && ranking.visibility === 'public' && <ListGroup style={{ marginTop: space.lg }}>
      <ListRow icon="videocam" iconColor="#FF2D55" title="React on video" subtitle={`Film yourself reacting to ${ranking.handle}’s ${ranking.score === undefined ? 'review' : formatScore(ranking.score)}`}
        onPress={() => user ? router.push({ pathname: '/video', params: { reactTo: ranking.id } }) : joinPost()} />
    </ListGroup>}
    {owned && !isMood && !isReview && !isPod && !isTake && ranking.items.length >= 2 && <ListGroup style={{ marginTop: space.lg }}>
      <ListRow icon="videocam" iconColor="#FF2D55" title="Film a countdown video" subtitle={`Reveal your top ${Math.min(ranking.items.length, 10)} on camera`} onPress={() => router.push({ pathname: '/countdown', params: { postId: ranking.id } })} />
    </ListGroup>}

    {origin && <ListGroup style={{ marginTop: space.lg }}>
      <ListRow icon="git-branch-outline" iconColor="#007AFF" title={`Remixed from ${origin.author}`} subtitle={origin.title} onPress={() => router.push(`/ranking/${origin.id}`)} />
      {owned && <ListRow icon="analytics-outline" title={`Compare with ${origin.author}`} subtitle="See where your orders agree and split" onPress={() => router.push({ pathname: '/compare', params: { left: ranking.id, right: origin.id } })} />}
    </ListGroup>}

    {isMood && <MoodGrid post={ranking} />}
    {isTake && (ranking.poll ? <PollCard ranking={ranking} /> : ranking.items[0] ? <TrackPill item={ranking.items[0]} /> : null)}
    {!isReview && !isTake && ranking.items.length > 0 && <>
      <SectionHeader title={isMood ? 'Soundtrack' : isPod ? 'In this pod' : 'The order'} detail={`${ranking.items.length} ${isPod ? 'items' : 'picks'}`} />
      <Card padded={false} style={{ paddingLeft: space.md, paddingRight: space.xs }}>
        {ranking.items.map((item, index) => {
          const removable = isPod && !ranking.clubId && !ranking.isSample && (owned || (!!user && item.addedBy === user.handle));
          return <View key={item.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: index < ranking.items.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: c.hairline }}>
              <View style={{ flex: 1, minWidth: 0 }}><MusicRow item={item} note={item.favourite ? '♥ Favourite track' : undefined} index={isMood || isPod ? undefined : index} separator={false} onPress={ranking.isSample ? undefined : () => openItem(item)} /></View>
              <View style={{ flexDirection: 'row' }}>
                {item.score !== undefined && <View style={{ justifyContent: 'center', marginLeft: space.xs }}><ScoreBadge score={item.score} size={34} /></View>}
                {removable && <IconButton icon="remove-circle-outline" label={`Remove ${item.title}`} filled={false} size={44} tone="tertiary" onPress={() => void run(() => removeFromPod(ranking.id, item.id))} />}
                <IconButton icon={replyItem === item.id ? 'chatbubble' : 'chatbubble-outline'} label={`Comment on ${item.title}`} filled={false} size={44} tone={replyItem === item.id ? 'accent' : 'tertiary'} onPress={() => replyTo(item.id)} />
              </View>
            </View>
            {item.addedBy && <T v="caption" tone="secondary" style={{ marginLeft: 60, marginTop: -10, marginBottom: 8 }}>Added by {item.addedBy}</T>}
          </View>;
        })}
      </Card>
      {isPod && !ranking.items.length && <Card><T v="subhead" tone="secondary">Nothing here yet.</T></Card>}
    </>}

    <SectionHeader title={clubId ? 'Club discussion' : 'Conversation'} detail={comments.length ? (comments.length === 200 ? 'Latest 200' : String(comments.length)) : undefined} />
    {!!clubId && <ClubUpdates id={id} />}
    {comments.length ? <Card padded={false}>
      {comments.map((entry, i) => {
        const position = entry.itemId ? (itemIndexMap.get(entry.itemId) ?? -1) : -1;
        const parentAuthor = entry.parentId ? commentAuthorMap.get(entry.parentId) : undefined;
        return <View key={entry.id} style={[s.comment, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.hairline }]}>
          <Avatar name={entry.author} uri={entry.avatar} seed={entry.handle} size={32} />
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.sm }}>
              <T v="subhead" weight="semibold">{entry.author}</T>{entry.bot && <BotBadge />}
              {entry.createdAt && <T v="caption" tone="tertiary">{displayDate(entry.createdAt)}</T>}
            </View>
            {position >= 0 && <T v="caption" tone="accent" weight="semibold" numberOfLines={1}>On #{position + 1} · {ranking.items[position].title}</T>}
            {entry.parentId && <T v="caption" tone="secondary">Replying to {parentAuthor || 'an unavailable comment'}</T>}
            <CommentText text={entry.text} />
            {user && !ranking.isSample && <Button label={`Reply to ${entry.author}`} variant="plain" size="sm" inline disabled={busy} onPress={() => { setReplyComment(entry.id); setReplyItem(entry.itemId); input.current?.focus(); }} />}
            {(owned || entry.userId === user?.id) && !ranking.isSample && <Pressable accessibilityRole="button" disabled={busy} hitSlop={8} onPress={() => void run(() => deleteComment(entry.id))} style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              <T v="caption" tone="secondary">Remove</T>
            </Pressable>}
            {user && entry.userId !== user.id && !ranking.isSample && <Pressable accessibilityRole="button" accessibilityLabel={`Report ${entry.author}’s comment`} disabled={busy} hitSlop={8} onPress={() => setReporting({ comment: entry.id, author: entry.author })} style={{ alignSelf: 'flex-start', marginTop: 4 }}>
              <T v="caption" tone="secondary">Report</T>
            </Pressable>}
          </View>
        </View>;
      })}
    </Card> : <Card><T v="subhead" tone="secondary">{clubId ? 'Which track would you play again? Start the discussion.' : isTake ? 'No comments yet. What’s your take?' : 'No comments yet. Disagree with the order? Say so — or tap the bubble beside any pick.'}</T></Card>}

    <ListGroup>
      {user && !ranking.isSample && <SavePostRow id={ranking.id} />}
      {user && !ranking.isSample && <ListRow icon="paper-plane" iconColor="#007AFF" title="Send to a conversation" onPress={() => router.push({ pathname: '/messages', params: { postId: ranking.id } })} />}
      {ranking.sourceUrl && <ListRow icon="link-outline" title="Open original playlist" onPress={() => void Linking.openURL(ranking.sourceUrl!)} />}
      {ranking.clubId && <ListRow icon="disc-outline" title="Go to listening club" onPress={() => router.push(`/clubs/${ranking.clubId}`)} />}
      {!ranking.isSample && <ListRow icon="link-outline" iconColor="#8E8E93" title="Share link" onPress={() => void shareLink(ranking.title, postLink(ranking.id)).then((r) => { if (r === 'copied') setNotice('Link copied.'); }).catch((e) => setNotice(errorMessage(e)))} />}
      <ListRow icon="image-outline" iconColor="#AF52DE" title="Share as image" onPress={() => router.push(`/share/${ranking.id}`)} />
      {owned && !ranking.clubId && <ListRow icon="pencil" iconColor="#007AFF" title={isTake ? 'Edit post' : isMood ? 'Edit mood board' : isReview ? 'Rate again' : isPod ? 'Edit pod' : album ? 'Edit album rating' : 'Edit ranking'} onPress={() => {
        if (isTake) { startTake(ranking); router.push('/take'); }
        else if (isMood) { startMood(ranking); router.push('/moodboard'); }
        else if (reviewed) { rememberItem(reviewed); router.push({ pathname: '/rate', params: { itemId: reviewed.id } }); }
        else if (isPod) router.push({ pathname: '/pod', params: { editId: ranking.id } });
        else if (album) router.push({ pathname: '/album-rate', params: { editId: ranking.id } });
        else { editRanking(ranking); router.push('/builder'); }
      }} />}
      {reviewed?.externalUrl && <ListRow icon="open-outline" iconColor="#1DB954" title="Open externally" subtitle={reviewed.externalUrl.replace(/^https:\/\/(www\.)?/, '').split('/')[0]} onPress={() => void run(() => Linking.openURL(reviewed.externalUrl!))} />}
      {owned && <ListRow title="Delete post" destructive chevron={false} onPress={() => setDeleting(true)} />}
      {!owned && !ranking.isSample && user && <ListRow title="Report post" destructive chevron={false} onPress={() => setReporting({})} />}
    </ListGroup>

    <MusicPicker visible={adding} onClose={() => setAdding(false)} kinds={kinds} title={`Add to ${ranking.title}`} spotifyConnected={spotifyConnected}
      onPick={(item) => void run(async () => { await contribute(ranking.id, item); setAdding(false); haptic.success(); setNotice(`Added ${item.title}.`); })} />
    <Dialog visible={deleting} title="Delete this post?" description={isReview ? 'This removes your review and your rating for this item, along with its comments and reactions.' : 'This permanently removes the post, its comments, and reactions for everyone.'} confirmLabel="Delete" destructive busy={busy}
      onCancel={() => setDeleting(false)} onConfirm={() => void run(async () => { await deletePost(ranking.id); setDeleting(false); router.replace('/(tabs)/profile'); })} />
    <Dialog visible={!!reporting} title={reporting && reporting.comment ? `Report ${reporting.author}’s comment` : 'Report this post'} description="Tell us what’s wrong. Reports are private and reviewed by the Riffs team." confirmLabel="Send report" busy={busy}
      onCancel={() => setReporting(false)} onConfirm={() => void run(async () => {
        await api(reporting && reporting.comment ? `/comments/${reporting.comment}/report` : `/posts/${ranking.id}/report`, { method: 'POST', body: { reason } });
        setReporting(false); setReason(''); setNotice('Thanks. Your report was sent.');
      })}>
      <TextField label="Reason" value={reason} onChangeText={setReason} maxLength={500} multiline placeholder="Spam, harassment, something else…" />
    </Dialog>
    {revealing && !isMood && !isReview && !isPod && !isTake && <RankingReveal visible title={ranking.title} cover={album} items={ranking.items} onDone={() => setRevealing(false)} />}
  </Screen>;
}

const useStyles = makeStyles((c) => ({
  hero: { borderRadius: radius.xl, overflow: 'hidden', padding: space.xl, paddingTop: space.xl, marginTop: space.xs, backgroundColor: '#15131C', ...curve },
  author: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: space.xl },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.md },
  action: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: c.fill, borderRadius: radius.sm + 2, ...curve },
  comment: { flexDirection: 'row', gap: space.md, padding: space.lg },
  replyTag: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: c.accentSoft, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, maxWidth: '100%' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: c.fill, borderRadius: 22, paddingLeft: space.lg, paddingRight: 5, paddingVertical: 5, minHeight: 44, ...curve },
  composerInput: { flex: 1, maxHeight: 120, paddingVertical: 6, marginRight: space.sm },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
}));
