import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
import { api, errorMessage } from '../lib/api';
import { displayDate } from '../lib/dates';
import { AppNotification } from '../lib/types';
import { useAppActions, useAppStatus, useSession } from '../store/AppContext';
import { ListScreen, Loading, Screen } from '../ui/components';
import { haptic } from '../ui/haptics';
import { Avatar, Button, Card, EmptyState, IconName, Ionicons, T } from '../ui/primitives';
import { curve, radius, space, useTheme } from '../ui/theme';

const kinds: Record<AppNotification['kind'], { icon: IconName; color: string; text: string }> = {
  reaction: { icon: 'heart', color: '#FF3B30', text: 'agreed with your post' },
  comment: { icon: 'chatbubble', color: '#007AFF', text: 'commented on your post' },
  follow: { icon: 'person-add', color: '#0FA3B1', text: 'started following you' },
  contribution: { icon: 'add-circle', color: '#AF52DE', text: 'added to your pod' },
  reply: { icon: 'return-down-forward', color: '#007AFF', text: 'replied to your comment' },
  mention: { icon: 'at', color: '#AF52DE', text: 'mentioned you in a comment' },
  club: { icon: 'disc', color: '#0FA3B1', text: 'chose this week’s club album' },
  joined: { icon: 'sparkles', color: '#34C759', text: 'joined Riffs from your invite' },
};

const keyExtractor = (n: AppNotification) => n.id;

const NotificationRow = React.memo(function NotificationRow({ n, first, last }: { n: AppNotification; first: boolean; last: boolean }) {
  const { c } = useTheme();
  const kind = kinds[n.kind];
  return <Pressable accessibilityRole="button" accessibilityLabel={`${n.name} ${kind.text}. ${displayDate(n.createdAt)}${n.seen ? '' : '. Unread'}`}
    onPress={() => n.postId ? router.push(`/ranking/${n.postId}`) : router.push(`/person/${n.handle.slice(1)}`)}
    style={({ pressed }) => [
      {
        flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg,
        backgroundColor: pressed ? c.fill : c.surface,
        borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.border,
      },
      first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, ...curve },
      !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.hairline },
      last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, ...curve },
    ]}>
    <View>
      <Avatar name={n.name} seed={n.handle} uri={n.avatar} size={44} />
      <View style={{ position: 'absolute', right: -3, bottom: -3, width: 22, height: 22, borderRadius: 11, backgroundColor: kind.color, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: c.surface }}>
        <Ionicons name={kind.icon} size={11} color="#FFFFFF" />
      </View>
    </View>
    <View style={{ flex: 1, gap: 2 }}>
      <T v="subhead"><T v="subhead" weight="semibold">{n.name}</T> {kind.text}.</T>
      <T v="caption" tone="secondary">{displayDate(n.createdAt)}</T>
    </View>
    {!n.seen && <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: c.accent }} />}
  </Pressable>;
});

export default function Notifications() {
  const { user } = useSession();
  const { refreshing } = useAppStatus();
  const { setNotice, setUnread, refresh } = useAppActions();
  const [notes, setNotes] = useState<AppNotification[]>([]), [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  const userId = user?.id;
  const load = useCallback((signal?: AbortSignal) => api<{ notifications: AppNotification[] }>('/notifications', { signal })
    .then((result) => {
      if (!signal?.aborted) {
        setNotes(result.notifications);
        setUnread(result.notifications.filter((n) => !n.seen).length);
      }
    })
    .catch((e) => { if (!signal?.aborted) setNotice(errorMessage(e)); })
    .finally(() => { if (!signal?.aborted) setLoading(false); }), [setNotice, setUnread]);

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    let controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      controller.abort();
      controller = new AbortController();
      void load(controller.signal);
    }, 30000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [userId, load]));

  const unseen = useMemo(() => notes.some((n) => !n.seen), [notes]);
  const onRefresh = useCallback(() => { void load(); void refresh(); }, [load, refresh]);

  const renderItem = useCallback(({ item, index }: { item: AppNotification; index: number }) => (
    <NotificationRow n={item} first={index === 0} last={index === notes.length - 1} />
  ), [notes.length]);

  const empty = useMemo(() => (
    loading ? <Loading label="Loading activity…" />
      : <Card><EmptyState icon="notifications-outline" title="All quiet for now" text="When people agree with, comment on, or follow you, it’ll show up here." /></Card>
  ), [loading]);

  if (!user) return <Screen back title="Activity" large>
    <Card><EmptyState icon="notifications-outline" title="Sign in to see activity" text="Reactions, comments, and new followers will show up here." action={<Button label="Sign in" inline onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} />} /></Card>
  </Screen>;

  return <ListScreen back title="Activity" large data={notes} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={onRefresh} refreshing={refreshing}
    initialNumToRender={12} maxToRenderPerBatch={10} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListEmptyComponent={empty}
    right={unseen ? <Button label="Mark all read" variant="plain" size="sm" inline disabled={busy} onPress={() => void run(async () => { await api('/notifications/read', { method: 'POST' }); setNotes((v) => v.map((n) => ({ ...n, seen: true }))); setUnread(0); })} /> : undefined} />;
}
