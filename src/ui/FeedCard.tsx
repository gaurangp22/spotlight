import React, { useCallback, useRef, useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '../lib/api';
import type { Ranking } from '../lib/types';
import { useAppActions, useSession, useSyncData } from '../store/AppContext';
import { RankingCard } from './components';
import { haptic } from './haptics';
import { Button, Card, Ionicons, ListGroup, ListRow, Sheet, T, Tap } from './primitives';
import { space, useTheme } from './theme';

export type FeedPost = Ranking & { reason?: string; feedback?: 'more' };

function TuneSheet({ post, reason, choice, onClose, onAdjust, onToggleSave }: {
  post: Ranking; reason?: string; choice: 'more' | 'less' | null;
  onClose: () => void; onAdjust: (value: 'more' | 'less' | null) => void; onToggleSave: () => void;
}) {
  const { savedPostSet } = useSyncData();
  const saved = savedPostSet.has(post.id);
  return <Sheet visible onClose={onClose} title="Tune your feed">
    <View style={{ paddingHorizontal: space.lg }}>
      <T v="title2">{reason || 'Recommended for you'}</T>
      <T tone="secondary" v="subhead" style={{ marginTop: space.sm }}>Your ratings, saves, follows and activity shape For you. These controls are private. Following stays in time order.</T>
      <ListGroup>
        <ListRow icon="thumbs-up-outline" title={choice === 'more' ? 'Undo more like this' : 'More like this'} onPress={() => onAdjust(choice === 'more' ? null : 'more')} />
        <ListRow icon="eye-off-outline" title="Not interested" subtitle="Hide this post and suggest fewer like it" onPress={() => onAdjust('less')} />
        <ListRow icon={saved ? 'bookmark' : 'bookmark-outline'} title={saved ? 'Remove from saved' : 'Save for later'} onPress={onToggleSave} />
      </ListGroup>
    </View>
  </Sheet>;
}

export const FeedCard = React.memo(function FeedCard({ post, reason, feedback, tune, revision }: {
  post: Ranking; reason?: string; feedback?: 'more'; tune: boolean; revision?: number;
}) {
  const { user } = useSession();
  const { toggleSavedPost, setNotice } = useAppActions();
  const { c } = useTheme();
  const [visible, show] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const syncKey = `${post.id}:${feedback ?? ''}:${revision ?? 0}`;
  const [override, setOverride] = useState<{ key: string; value: 'more' | 'less' | null } | null>(null);
  const choice = override?.key === syncKey ? override.value : (feedback ?? null);

  const runTask = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (error) { haptic.warn(); setNotice(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  const adjust = useCallback((value: 'more' | 'less' | null) => {
    show(false);
    const previous = override;
    setOverride({ key: syncKey, value });
    void runTask(async () => {
      try {
        await api('/feed/feedback', { method: value ? 'PUT' : 'DELETE', body: { postId: post.id, choice: value } });
      } catch (e) {
        setOverride(previous);
        throw e;
      }
    });
  }, [override, post.id, runTask, syncKey]);

  const onToggleSave = useCallback(() => {
    show(false);
    void runTask(() => toggleSavedPost(post.id));
  }, [post.id, runTask, toggleSavedPost]);

  if (!user || !tune || post.userId === user.id) return <RankingCard ranking={post} />;
  if (choice === 'less') return <Card style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.lg }}>
    <T v="subhead" style={{ flex: 1 }}>Hidden from For you</T><Button size="sm" label="Undo" variant="secondary" disabled={busy} onPress={() => adjust(null)} />
  </Card>;
  return <>
    <Tap disabled={busy} accessibilityLabel={'Tune recommendations for ' + post.title} onPress={() => show(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 6, minHeight: 40 }}>
      <Ionicons name={choice === 'more' ? 'checkmark-circle' : 'sparkles-outline'} color={c.accent} size={15} />
      <T v="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>{choice === 'more' ? 'More like this on refresh' : reason || 'Recommended for you'}</T>
      <Ionicons name="options-outline" color={c.secondary} size={18} />
    </Tap>
    <RankingCard ranking={post} />
    {visible && <TuneSheet post={post} reason={reason} choice={choice} onClose={() => show(false)} onAdjust={adjust} onToggleSave={onToggleSave} />}
  </>;
});
