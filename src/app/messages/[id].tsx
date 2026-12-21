import { router, useLocalSearchParams, useIsFocused } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { api, errorMessage } from '../../lib/api';
import { ChatLive, Conversation, Message, MusicItem, Reaction } from '../../lib/types';
import { useAppActions, useSession } from '../../store/AppContext';
import { ListScreen, SignInGate } from '../../ui/components';
import { MusicPicker } from '../../ui/MusicPicker';
import { haptic } from '../../ui/haptics';
import * as Clipboard from 'expo-clipboard';
import { chatDrafts, useRemote } from '../../ui/remote';
import { Artwork, Avatar, Button, Card, Dialog, IconButton, Ionicons, Sheet, T, Tap, TextField } from '../../ui/primitives';
import { curve, font, gutter, noOutline, radius, space, useTheme } from '../../ui/theme';

const MINUTES_APART = 10;
const REACTIONS = ['❤️', '🔥', '😂', '😮', '😢', '👍'];
/** How often "typing" is re-sent while someone keeps typing; the server forgets it after 6 seconds. */
const TYPING_EVERY = 3000;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function day(value: string) {
  const date = new Date(value), today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
const apart = (a: Message, b: Message) => Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) > MINUTES_APART * 60000;
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  if (signal?.aborted) { resolve(); return; }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); resolve(); };
  signal?.addEventListener('abort', onAbort, { once: true });
});
function waitForActive(signal: AbortSignal): Promise<void> {
  if (AppState.currentState === 'active' || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { sub.remove(); signal.removeEventListener('abort', done); resolve(); };
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') done(); });
    signal.addEventListener('abort', done, { once: true });
  });
}
const nonce = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A message shown straight away while it is on its way; `failed` offers a retry with the same key. */
type Pending = { clientId: string; text: string; item: MusicItem | null; replyTo: Message | null; failed?: boolean };
type MessageRow = { message: Message; newDay: boolean; dayLabel: string; first: boolean; last: boolean; timeLabel: string };

function quoteText(quote: { text: string; itemTitle?: string | null; item?: MusicItem | null; deleted: boolean }) {
  if (quote.deleted) return 'Message removed';
  const title = quote.itemTitle ?? quote.item?.title;
  return quote.text || (title ? `♪ ${title}` : 'Shared music');
}

function applyOptimisticReaction(reactions: Reaction[] | undefined, emoji: string): Reaction[] {
  const list = reactions ? reactions.map((r) => ({ ...r })) : [];
  const current = list.find((r) => r.mine);
  const removing = current?.emoji === emoji;
  const next: Reaction[] = [];
  for (const entry of list) {
    if (entry.mine) {
      if (entry.count > 1) next.push({ emoji: entry.emoji, count: entry.count - 1, mine: false });
    } else {
      next.push(entry);
    }
  }
  if (!removing) {
    const existing = next.find((r) => r.emoji === emoji);
    if (existing) { existing.count += 1; existing.mine = true; }
    else next.push({ emoji, count: 1, mine: true });
  }
  return next;
}

/** The quoted message at the top of a reply, or above the composer while writing one. */
const Quote = React.memo(function Quote({ sender, text, ink, accent }: { sender: string; text: string; ink: string; accent: string }) {
  return <View style={{ borderLeftWidth: 3, borderColor: accent, paddingLeft: 8, paddingVertical: 2, opacity: 0.9 }}>
    <T v="caption" weight="semibold" numberOfLines={1} style={{ color: ink }}>{sender}</T>
    <T v="footnote" numberOfLines={2} style={{ color: ink, opacity: 0.8 }}>{text}</T>
  </View>;
});

/** One chat bubble: yours on the right in volt, theirs on the left in grey. Long-press for actions, double-tap to heart. */
const Bubble = React.memo(function Bubble({ message, mine, group, first, last, selected, viewerId, timeLabel, onLongPress, onDoubleTap, onReact, onOpenItem }: {
  message: Message; mine: boolean; group: boolean; first: boolean; last: boolean; selected: boolean; viewerId: string; timeLabel: string;
  onLongPress: (message: Message) => void; onDoubleTap: (message: Message) => void; onReact: (message: Message, emoji: string) => void; onOpenItem: (item: MusicItem) => void;
}) {
  const { c } = useTheme();
  const lastTap = useRef(0);
  const ink = mine ? c.onAccent : c.text;
  const corner = { borderTopLeftRadius: !mine && !first ? 6 : 20, borderBottomLeftRadius: !mine && !last ? 6 : 20, borderTopRightRadius: mine && !first ? 6 : 20, borderBottomRightRadius: mine && !last ? 6 : 20 };
  const removed = message.deleted;
  const reactions = message.reactions ?? [];
  const tap = () => { const now = Date.now(); if (now - lastTap.current < 300) { lastTap.current = 0; onDoubleTap(message); } else lastTap.current = now; };
  return <View style={{ flexDirection: 'row', justifyContent: mine ? 'flex-end' : 'flex-start', alignItems: 'flex-end', gap: space.xs, marginTop: first ? space.sm : 2 }}>
    {!mine && group && <View style={{ width: 28 }}>{last && <Avatar size={28} name={message.sender.name} uri={message.sender.avatar} seed={message.sender.handle} />}</View>}
    <View style={{ maxWidth: '78%', alignItems: mine ? 'flex-end' : 'flex-start' }}>
      {!mine && group && first && <T v="caption" tone="secondary" style={{ marginLeft: 12, marginBottom: 2 }}>{message.sender.name}</T>}
      <Pressable onPress={removed ? undefined : tap} onLongPress={removed ? undefined : () => onLongPress(message)} delayLongPress={300} accessibilityHint={removed ? undefined : 'Double tap to react with a heart, long press for options'}
        style={[{ backgroundColor: removed ? 'transparent' : mine ? c.accentFill : c.fill, paddingHorizontal: 14, paddingVertical: 9, gap: 8, borderWidth: removed ? StyleSheet.hairlineWidth : 0, borderColor: c.hairline, opacity: selected ? 0.7 : 1, ...curve }, corner]}>
        {!!message.replyTo && !removed && <Quote sender={message.replyTo.senderId === viewerId ? 'You' : message.replyTo.sender} text={quoteText(message.replyTo)} ink={ink} accent={mine ? 'rgba(0,0,0,0.35)' : c.accent} />}
        {!!message.item && !removed && <Pressable accessibilityRole="button" accessibilityLabel={`${message.item.title} by ${message.item.artist}`} onPress={() => onOpenItem(message.item!)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 200 }}>
          <Artwork item={message.item} size={48} rounded={10} />
          <View style={{ flex: 1 }}>
            <T v="callout" weight="semibold" numberOfLines={1} style={{ color: ink }}>{message.item.title}</T>
            <T v="footnote" numberOfLines={1} style={{ color: ink, opacity: 0.75 }}>{message.item.artist}</T>
          </View>
        </Pressable>}
        {!!message.post && !removed && <Pressable accessibilityRole="button" onPress={() => router.push(`/ranking/${message.post!.id}`)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 180 }}>
          <Ionicons name="albums-outline" size={20} color={ink} />
          <T v="callout" weight="semibold" numberOfLines={2} style={{ color: ink, flex: 1 }}>{message.post.title}</T>
          <Ionicons name="chevron-forward" size={16} color={ink} />
        </Pressable>}
        {(removed || !!message.text) && <T v="body" style={{ color: removed ? c.secondary : ink, fontStyle: removed ? 'italic' : 'normal' }}>{removed ? 'Message removed' : message.text}</T>}
      </Pressable>
      {!!reactions.length && <View style={{ flexDirection: 'row', gap: 4, marginTop: -6, marginHorizontal: 8 }}>
        {reactions.map((r) => <Pressable key={r.emoji} accessibilityRole="button" accessibilityLabel={`${r.emoji} ${r.count}${r.mine ? ', yours. Tap to remove' : '. Tap to react the same'}`} onPress={() => onReact(message, r.emoji)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 7, minHeight: 24, borderRadius: radius.pill, backgroundColor: r.mine ? c.accentSoft : c.elevated, borderWidth: 1, borderColor: r.mine ? c.accent : c.bg }}>
          <Text style={{ fontSize: 13 }}>{r.emoji}</Text>{r.count > 1 && <T v="caption" weight="semibold">{r.count}</T>}
        </Pressable>)}
      </View>}
      {last && <T v="caption" tone="tertiary" style={{ marginTop: 3, marginHorizontal: 6 }}>{timeLabel}</T>}
    </View>
  </View>;
});

function Dot({ delay }: { delay: number }) {
  const { c } = useTheme();
  const lift = useSharedValue(0.35);
  useEffect(() => {
    lift.value = withDelay(delay, withRepeat(withSequence(withTiming(1, { duration: 300 }), withTiming(0.35, { duration: 300 })), -1));
    return () => { cancelAnimation(lift); };
  }, [delay, lift]);
  const style = useAnimatedStyle(() => ({ opacity: lift.value }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.secondary }, style]} />;
}

/** Three pulsing dots in a bubble, with names when it's a group. */
const Typing = React.memo(function Typing({ names }: { names: string[] }) {
  const { c } = useTheme();
  return <View accessibilityLiveRegion="polite" accessibilityLabel={`${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} typing`} style={{ alignItems: 'flex-start', marginTop: space.sm }}>
    <View style={{ flexDirection: 'row', gap: 4, backgroundColor: c.fill, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 13, ...curve }}>
      <Dot delay={0} /><Dot delay={150} /><Dot delay={300} />
    </View>
    {names.length > 0 && <T v="caption" tone="tertiary" style={{ marginTop: 3, marginHorizontal: 6 }}>{names.join(', ')}</T>}
  </View>;
});

/** Isolated composer so typing never re-renders chat message bubbles. */
const MessageComposer = React.memo(function MessageComposer({
  conversationId, userId, otherFirstName, spotifyConnected, newMessages, selected, replying,
  onJumpToLatest, onReactSelected, onReplySelected, onRemoveSelected, onReportSelected, onClearSelected, onCancelReply, onSend,
}: {
  conversationId: string; userId: string; otherFirstName?: string; spotifyConnected: boolean;
  newMessages: boolean; selected: Message | null; replying: Message | null;
  onJumpToLatest: () => void; onReactSelected: (message: Message, emoji: string) => void;
  onReplySelected: (message: Message) => void; onRemoveSelected: (message: Message) => void;
  onReportSelected: (message: Message) => void; onClearSelected: () => void; onCancelReply: () => void;
  onSend: (payload: { clientId: string; text: string; item: MusicItem | null }) => void;
}) {
  const { c } = useTheme();
  const { setNotice } = useAppActions();
  const draftKey = userId + ':' + conversationId;
  const input = useRef<TextInput>(null);
  const [text, setText] = useState(() => chatDrafts.get(draftKey)?.text || '');
  const [item, setItem] = useState<MusicItem | null>(() => chatDrafts.get(draftKey)?.item ?? null);
  useEffect(() => { if (replying) input.current?.focus(); }, [replying]);
  useEffect(() => {
    chatDrafts.delete(draftKey);
    if (!text.trim() && !item) return;
    chatDrafts.set(draftKey, { text, item });
    if (chatDrafts.size > 30) chatDrafts.delete(chatDrafts.keys().next().value!);
  }, [draftKey, text, item]);
  const [picking, setPicking] = useState(false);
  const draftNonce = useRef('');
  const typingSent = useRef(0);

  const signalTyping = useCallback((typing: boolean) => {
    const now = Date.now();
    if (typing && now - typingSent.current < TYPING_EVERY) return;
    if (!typing && !typingSent.current) return;
    typingSent.current = typing ? now : 0;
    api(`/conversations/${conversationId}/typing`, { method: 'POST', body: { typing } }).catch(() => {});
  }, [conversationId]);

  useEffect(() => () => { signalTyping(false); }, [signalTyping]);

  const change = useCallback((value: string, pick?: MusicItem | null) => {
    setText(value);
    if (pick !== undefined) setItem(pick);
    if (!draftNonce.current) draftNonce.current = nonce();
    signalTyping(!!value.trim());
  }, [signalTyping]);

  const send = useCallback(() => {
    if (!text.trim() && !item) return;
    haptic.select();
    const clientId = draftNonce.current || nonce();
    const payload = { clientId, text, item };
    chatDrafts.delete(draftKey);
    setText(''); setItem(null); draftNonce.current = ''; typingSent.current = 0;
    onSend(payload);
  }, [item, onSend, text, draftKey]);

  const canSend = !!text.trim() || !!item;
  return <View style={{ gap: space.sm }}>
    {newMessages && <Button label="New messages" icon="arrow-down" variant="tinted" size="sm" inline onPress={onJumpToLatest} style={{ alignSelf: 'center' }} />}
    {!!selected && <View style={{ gap: space.sm, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', gap: 2, backgroundColor: c.elevated, borderRadius: radius.pill, padding: 4, ...curve }}>
        {REACTIONS.map((emoji) => {
          const chosen = selected.reactions?.some((r) => r.mine && r.emoji === emoji);
          return <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={`React ${emoji}`} accessibilityState={{ selected: chosen }} onPress={() => onReactSelected(selected, emoji)}
            style={{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: chosen ? c.accentSoft : 'transparent' }}>
            <Text style={{ fontSize: 22 }}>{emoji}</Text>
          </Pressable>;
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm, justifyContent: 'center', flexWrap: 'wrap' }}>
        <Button label="Reply" icon="arrow-undo-outline" variant="secondary" size="sm" inline onPress={() => onReplySelected(selected)} />
        {!!selected.text && <Button label="Copy" icon="copy-outline" variant="secondary" size="sm" inline onPress={async () => {
          try {
            const copied = await Clipboard.setStringAsync(selected.text);
            setNotice(copied ? 'Message copied' : 'Couldn’t copy the message');
            if (copied) onClearSelected();
          } catch { setNotice('Couldn’t copy the message'); }
        }} />}
        {selected.sender.id === userId
          ? <Button label="Remove" icon="trash-outline" variant="destructive" size="sm" inline onPress={() => onRemoveSelected(selected)} />
          : <Button label="Report" icon="flag-outline" variant="secondary" size="sm" inline onPress={() => onReportSelected(selected)} />}
        <Button label="Cancel" variant="plain" size="sm" inline onPress={onClearSelected} />
      </View>
    </View>}
    {!!replying && <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: c.fill, borderRadius: radius.md, padding: space.sm, ...curve }}>
      <View style={{ flex: 1 }}><Quote sender={replying.sender.id === userId ? 'Replying to yourself' : `Replying to ${replying.sender.name}`} text={quoteText(replying)} ink={c.text} accent={c.accent} /></View>
      <IconButton icon="close" label="Cancel reply" size={32} filled={false} tone="secondary" onPress={onCancelReply} />
    </View>}
    {!!item && <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: c.fill, borderRadius: radius.md, padding: space.xs, ...curve }}>
      <Artwork item={item} size={40} rounded={8} />
      <View style={{ flex: 1 }}><T v="subhead" weight="semibold" numberOfLines={1}>{item.title}</T><T v="caption" tone="secondary" numberOfLines={1}>{item.artist}</T></View>
      <IconButton icon="close" label="Remove song" size={32} filled={false} tone="secondary" onPress={() => change(text, null)} />
    </View>}
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm }}>
      <IconButton icon="musical-notes" label="Share a song" size={44} onPress={() => setPicking(true)} />
      <View style={{ flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, backgroundColor: c.fill, paddingHorizontal: 14, justifyContent: 'center', ...curve }}>
        <TextInput ref={input} value={text} onChangeText={(value) => change(value)} placeholder={otherFirstName ? `Message ${otherFirstName}` : 'Message'} placeholderTextColor={c.tertiary}
          multiline numberOfLines={Platform.OS === 'web' ? 1 : undefined} maxLength={2000} accessibilityLabel="Message" onSubmitEditing={send} blurOnSubmit={false} onBlur={() => signalTyping(false)}
          // A multiline box never submits on the web, so Enter sends there and Shift+Enter adds a line.
          onKeyPress={Platform.OS === 'web' ? (e) => { const key = e.nativeEvent as { key: string; shiftKey?: boolean }; if (key.key === 'Enter' && !key.shiftKey) { e.preventDefault(); send(); } } : undefined}
          style={{ fontFamily: font.regular, fontSize: 16, lineHeight: 21, color: c.text, paddingVertical: 9, ...noOutline }} />
      </View>
      <Tap onPress={send} disabled={!canSend} accessibilityLabel="Send" scaleTo={0.9}
        style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: canSend ? c.accentFill : c.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="arrow-up" size={22} color={canSend ? c.onAccent : c.tertiary} />
      </Tap>
    </View>
    <MusicPicker spotifyConnected={spotifyConnected} visible={picking} onClose={() => setPicking(false)} title="Share a song" onPick={(pick) => { change(text, pick); setPicking(false); }} />
  </View>;
});

const keyExtractor = (row: MessageRow) => row.message.id;
const MAINTAIN_VISIBLE = { minIndexForVisible: 0 };

function Thread() {
  const { c } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, spotifyConnected } = useSession();
  const { rememberItem, setNotice } = useAppActions();
  const [busy, setBusy] = useState(false);
  const taskLock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (taskLock.current) return;
    taskLock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (error) { haptic.warn(); setNotice(errorMessage(error)); }
    finally { taskLock.current = false; setBusy(false); }
  }, [setNotice]);

  const meta = useRemote<{ conversation: Conversation }>(`/conversations/${id}`, !!user);
  const key = `${user?.id}:${id}`;
  const [snapshot, setSnapshot] = useState<{ key: string; messages: Message[]; more: boolean; error: string } | null>(null);
  const [live, setLive] = useState<ChatLive | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [replying, setReplying] = useState<Message | null>(null);
  const [leaving, setLeaving] = useState(false), [details, setDetails] = useState(false);
  const [selected, setSelected] = useState<Message | null>(null);
  const [reporting, setReporting] = useState(''), [reason, setReason] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const listRef = useRef<FlatList<MessageRow>>(null);
  const pinned = useRef(true);
  const sequence = useRef(0);
  const scrolling = useRef(false);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const olderLock = useRef(false);
  const [newMessages, setNewMessages] = useState(false);

  useEffect(() => () => { if (scrollTimer.current) clearTimeout(scrollTimer.current); }, []);

  const jumpToLatest = useCallback(() => {
    pinned.current = true;
    scrolling.current = true;
    setNewMessages(false);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => { scrolling.current = false; }, 200);
  }, []);

  const focused = useIsFocused();
  const alive = useRef(false);
  useEffect(() => { alive.current = focused; return () => { alive.current = false; }; }, [focused]);

  const messages = useMemo(() => (snapshot?.key === key ? snapshot.messages : []), [snapshot, key]);
  const tail = messages.at(-1)?.sequence || 0;
  useEffect(() => {
    if (!tail) return;
    const incoming = sequence.current > 0 && tail > sequence.current;
    sequence.current = tail;
    if (incoming && !pinned.current) requestAnimationFrame(() => setNewMessages(true));
  }, [tail]);

  const recordPosition = useCallback((offset: number) => {
    if (!scrolling.current) pinned.current = offset < 120;
    if (pinned.current) setNewMessages(false);
  }, []);

  const load = useCallback(async (before?: number, signal?: AbortSignal): Promise<string> => {
    const r = await api<{ messages: Message[]; hasMore: boolean } & ChatLive>(`/conversations/${id}/messages${before ? `?before=${before}` : ''}`, { signal });
    if (!alive.current || signal?.aborted) return r.version || '';
    if (!before) setLive({ version: r.version, typing: r.typing, reads: r.reads });
    setSnapshot((old) => {
      const previous = old?.key === key ? old.messages : [];
      // The newest page replaces what it covers, so reactions and removals on recent messages stay current.
      const merged = before ? [...r.messages, ...previous] : [...previous.filter((m) => m.sequence < (r.messages[0]?.sequence ?? Infinity)), ...r.messages];
      const seen = new Set<string>();
      const unique: Message[] = [];
      for (const m of merged) {
        if (!seen.has(m.id)) { seen.add(m.id); unique.push(m); }
      }
      return { key, messages: unique, more: before || !old ? r.hasMore : old.more, error: '' };
    });
    const last = r.messages.at(-1);
    if (last && !before) await api(`/conversations/${id}/read`, { method: 'POST', body: { sequence: last.sequence }, signal }).catch(() => {});
    return r.version || '';
  }, [id, key]);

  // Live: fetch messages immediately (1 RTT), capture version, then long-poll /updates while active.
  useEffect(() => {
    if (!user || !focused) return;
    const loopController = new AbortController();
    let active = true;
    void (async () => {
      let since = '';
      try {
        since = await load(undefined, loopController.signal);
      } catch (e) {
        if (!active || loopController.signal.aborted) return;
        setSnapshot((old) => old?.key === key && old.messages.length ? old : { key, messages: [], more: false, error: errorMessage(e) });
        await sleep(3000, loopController.signal);
      }
      while (active && !loopController.signal.aborted) {
        if (AppState.currentState !== 'active') {
          await waitForActive(loopController.signal);
          if (!active || loopController.signal.aborted) break;
        }
        const pollController = new AbortController();
        const onLoopAbort = () => pollController.abort();
        loopController.signal.addEventListener('abort', onLoopAbort, { once: true });
        try {
          const update = await api<ChatLive>(`/conversations/${id}/updates?since=${encodeURIComponent(since)}`, { signal: pollController.signal, timeoutMs: 30000 });
          if (!active || loopController.signal.aborted) break;
          setLive(update);
          if (update.version !== since) {
            since = update.version;
            await load(undefined, loopController.signal);
          }
        } catch (e) {
          if (!active || loopController.signal.aborted) break;
          if (!pollController.signal.aborted && alive.current) {
            setSnapshot((old) => old?.key === key && old.messages.length ? old : { key, messages: [], more: false, error: errorMessage(e) });
          }
          await sleep(3000, loopController.signal);
        } finally {
          loopController.signal.removeEventListener('abort', onLoopAbort);
        }
      }
    })();
    return () => { active = false; loopController.abort(); };
  }, [id, key, user, focused, load]);

  const loadOlder = useCallback(async () => {
    const oldest = messages[0]?.sequence;
    if (!snapshot?.more || !oldest || olderLock.current) return;
    olderLock.current = true;
    setLoadingOlder(true);
    try { await load(oldest); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { olderLock.current = false; setLoadingOlder(false); }
  }, [load, messages, setNotice, snapshot?.more]);

  /** The message appears at once as "Sending…"; a failure keeps it with a retry that reuses its key. */
  const deliver = useCallback(async (message: Pending) => {
    setPending((list) => [...list.filter((p) => p.clientId !== message.clientId), { ...message, failed: false }]);
    try {
      await api(`/conversations/${id}/messages`, { method: 'POST', body: { text: message.text, item: message.item, replyTo: message.replyTo?.id, clientId: message.clientId } });
      if (alive.current) await load();
      setPending((list) => list.filter((p) => p.clientId !== message.clientId));
    } catch (e) {
      setPending((list) => list.map((p) => (p.clientId === message.clientId ? { ...p, failed: true } : p)));
      throw e;
    }
  }, [id, load]);

  // Sends skip one-at-a-time lock, which would drop a quick second message.
  const failed = useCallback((e: unknown) => { haptic.warn(); setNotice(errorMessage(e)); }, [setNotice]);

  const handleSend = useCallback((payload: { clientId: string; text: string; item: MusicItem | null }) => {
    const message: Pending = { ...payload, replyTo: replying };
    setReplying(null);
    jumpToLatest();
    void deliver(message).catch(failed);
  }, [deliver, failed, jumpToLatest, replying]);

  const react = useCallback(async (message: Message, emoji: string) => {
    const current = message.reactions?.find((r) => r.mine)?.emoji;
    const prevReactions = message.reactions;
    const optimistic = applyOptimisticReaction(prevReactions, emoji);
    haptic.select();
    setSelected(null);
    setSnapshot((old) => old && old.key === key ? { ...old, messages: old.messages.map((m) => m.id === message.id ? { ...m, reactions: optimistic } : m) } : old);
    try {
      await api(`/conversations/${id}/messages/${message.id}/reaction`, { method: 'PUT', body: { emoji: current === emoji ? null : emoji } });
    } catch (e) {
      setSnapshot((old) => old && old.key === key ? { ...old, messages: old.messages.map((m) => m.id === message.id ? { ...m, reactions: prevReactions } : m) } : old);
      haptic.warn();
      setNotice(errorMessage(e));
    }
  }, [id, key, setNotice]);

  const onLongPressBubble = useCallback((message: Message) => { haptic.select(); setSelected(message); }, []);
  const onDoubleTapBubble = useCallback((message: Message) => { void react(message, '❤️'); }, [react]);
  const onReactBubble = useCallback((message: Message, emoji: string) => { void react(message, emoji); }, [react]);
  const onOpenItem = useCallback((pick: MusicItem) => { rememberItem(pick); router.push(`/item/${encodeURIComponent(pick.id)}`); }, [rememberItem]);
  const onReplySelected = useCallback((message: Message) => { setReplying(message); setSelected(null); }, []);
  const onRemoveSelected = useCallback((message: Message) => {
    void run(async () => {
      await api(`/conversations/${id}/messages/${message.id}`, { method: 'DELETE' });
      setSelected(null);
      await load();
    });
  }, [id, load, run]);
  const onReportSelected = useCallback((message: Message) => { setReason(''); setReporting(message.id); setSelected(null); }, []);
  const onClearSelected = useCallback(() => setSelected(null), []);
  const onCancelReply = useCallback(() => setReplying(null), []);

  // Precompute grouping metadata once per messages change, then reverse for inverted FlatList (index 0 = bottom).
  const reversedRows = useMemo<MessageRow[]>(() => {
    const rows: MessageRow[] = new Array(messages.length);
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i];
      const prev = messages[i - 1];
      const next = messages[i + 1];
      const messageDay = new Date(message.createdAt).toDateString();
      const newDay = !prev || new Date(prev.createdAt).toDateString() !== messageDay;
      const first = !prev || prev.sender.id !== message.sender.id || apart(prev, message) || newDay;
      const last = !next || next.sender.id !== message.sender.id || apart(message, next) || new Date(next.createdAt).toDateString() !== messageDay;
      rows[messages.length - 1 - i] = {
        message, newDay, dayLabel: newDay ? day(message.createdAt) : '',
        first, last, timeLabel: last ? time(message.createdAt) : '',
      };
    }
    return rows;
  }, [messages]);

  const chat = meta.data?.conversation;
  const other = chat?.kind === 'direct' ? chat.members.find((p) => p.id !== user?.id) : undefined;
  const group = chat?.kind === 'group';
  const nameOf = useCallback((userId: string) => chat?.members.find((p) => p.id === userId)?.name.split(' ')[0] ?? 'Someone', [chat?.members]);
  const typing = useMemo(() => (live?.typing ?? []).filter((uid) => uid !== user?.id), [live?.typing, user?.id]);
  const typingNames = useMemo(() => (group ? typing.map(nameOf) : []), [group, nameOf, typing]);

  // "Seen" sits under your latest message while it's the last thing in the chat, as in Instagram DMs.
  const latest = messages.at(-1);
  const receipt = !pending.length && latest && user && latest.sender.id === user.id && !latest.deleted ? (() => {
    const seenBy = (live?.reads ?? []).filter((r) => r.sequence >= latest.sequence).map((r) => r.userId);
    if (!seenBy.length) return 'Sent';
    if (!group) return 'Seen';
    return seenBy.length >= (chat?.members.length ?? 1) - 1 ? 'Seen by everyone' : `Seen by ${seenBy.map(nameOf).join(', ')}`;
  })() : '';

  const renderItem = useCallback(({ item: row }: { item: MessageRow }) => (
    <View>
      {row.newDay && <T v="caption" tone="secondary" center style={{ marginTop: space.lg, marginBottom: space.xs }}>{row.dayLabel}</T>}
      <Bubble message={row.message} mine={row.message.sender.id === user?.id} group={group} first={row.first} last={row.last}
        selected={selected?.id === row.message.id} viewerId={user?.id || ''} timeLabel={row.timeLabel}
        onLongPress={onLongPressBubble} onDoubleTap={onDoubleTapBubble} onReact={onReactBubble} onOpenItem={onOpenItem} />
    </View>
  ), [group, onDoubleTapBubble, onLongPressBubble, onOpenItem, onReactBubble, selected?.id, user?.id]);

  // In an inverted FlatList, ListHeaderComponent sits at the visual bottom (above the composer).
  const bottomHeader = useMemo(() => <View>
    {!!receipt && <T v="caption" tone="secondary" style={{ alignSelf: 'flex-end', marginTop: 2, marginHorizontal: 6 }} accessibilityLiveRegion="polite">{receipt}</T>}
    {pending.map((message) => <View key={message.clientId} style={{ alignItems: 'flex-end', marginTop: space.sm }}>
      <View style={{ maxWidth: '78%', backgroundColor: c.accentFill, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9, gap: 8, opacity: message.failed ? 0.55 : 0.8, ...curve }}>
        {!!message.replyTo && <Quote sender={message.replyTo.sender.id === user?.id ? 'You' : message.replyTo.sender.name} text={quoteText(message.replyTo)} ink={c.onAccent} accent="rgba(0,0,0,0.35)" />}
        {!!message.item && <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 200 }}>
          <Artwork item={message.item} size={48} rounded={10} />
          <View style={{ flex: 1 }}><T v="callout" weight="semibold" numberOfLines={1} style={{ color: c.onAccent }}>{message.item.title}</T><T v="footnote" numberOfLines={1} style={{ color: c.onAccent, opacity: 0.75 }}>{message.item.artist}</T></View>
        </View>}
        {!!message.text && <T v="body" style={{ color: c.onAccent }}>{message.text}</T>}
      </View>
      {message.failed
        ? <Pressable accessibilityRole="button" accessibilityLabel="Not sent. Tap to try again" onPress={() => void deliver(message).catch(failed)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 3, marginHorizontal: 6, minHeight: 24 }}>
          <Ionicons name="alert-circle" size={14} color={c.danger} /><T v="caption" style={{ color: c.danger }}>Not sent · Tap to retry</T>
        </Pressable>
        : <T v="caption" tone="tertiary" style={{ marginTop: 3, marginHorizontal: 6 }}>Sending…</T>}
    </View>)}
    {typing.length > 0 && <Typing names={typingNames} />}
    <View style={{ height: space.md }} />
  </View>, [receipt, pending, c.accentFill, c.onAccent, c.danger, user?.id, deliver, failed, typing.length, typingNames]);

  // In an inverted FlatList, ListFooterComponent sits at the visual top (older messages loader + errors).
  const topFooter = useMemo(() => <View>
    {!!(meta.error || (snapshot?.key === key && snapshot.error)) && <Card style={{ gap: space.md, marginVertical: space.md }}><T>{meta.error || snapshot?.error}</T><Button label="Try again" onPress={() => { meta.reload(); void run(() => load()); }} /></Card>}
    {!!snapshot?.more && (loadingOlder
      ? <ActivityIndicator color={c.secondary} style={{ paddingVertical: space.md }} />
      : <Button label="Earlier messages" variant="plain" size="sm" onPress={() => void loadOlder()} />)}
  </View>, [meta, snapshot, key, run, load, loadingOlder, c.secondary, loadOlder]);

  const empty = useMemo(() => {
    if (chat && snapshot?.key === key && !messages.length && !pending.length && !snapshot.error) {
      return <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.xxxl }}>
        {other ? <Avatar size={72} name={other.name} uri={other.avatar} seed={other.handle} /> : <Ionicons name="chatbubbles-outline" size={44} color={c.tertiary} />}
        <T v="headline">{other ? other.name : chat.name}</T>
        <T v="subhead" tone="secondary" center>Say hi, or send a song with the ♪ button.</T>
      </View>;
    }
    return null;
  }, [chat, snapshot, key, messages.length, pending.length, other, c.tertiary]);

  if (!user) return <SignInGate title="Messages" text="Open your private conversation and share music." />;

  const composer = !meta.error && chat ? <View>
    <MessageComposer conversationId={id} userId={user.id} otherFirstName={other?.name.split(' ')[0]} spotifyConnected={spotifyConnected}
      newMessages={newMessages} selected={selected} replying={replying}
      onJumpToLatest={jumpToLatest} onReactSelected={onReactBubble} onReplySelected={onReplySelected}
      onRemoveSelected={onRemoveSelected} onReportSelected={onReportSelected} onClearSelected={onClearSelected}
      onCancelReply={onCancelReply} onSend={handleSend} />
    {group && details && <Sheet visible onClose={() => setDetails(false)} title={`${chat.members.length} members`}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: gutter, gap: space.md, paddingBottom: space.xxl }}>
        <Card style={{ gap: space.sm }}>
          {chat.members.map((p) => <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            <Avatar size={30} name={p.name} uri={p.avatar} seed={p.handle} />
            <T v="callout" style={{ flex: 1 }} numberOfLines={1}>{p.id === user.id ? 'You' : p.name}</T>
            {chat.ownerId === user.id && p.id !== user.id && <Button label="Remove" size="sm" variant="plain" inline onPress={() => void run(async () => { await api(`/conversations/${id}/members/${p.id}`, { method: 'DELETE' }); meta.reload(); })} />}
          </View>)}
        </Card>
        <Button label="Leave group" size="md" variant="destructive" onPress={() => { setDetails(false); setLeaving(true); }} />
      </ScrollView>
    </Sheet>}
    <Dialog visible={!!reporting} title="Report this message?" description="Your report goes to moderation. You can also block this person from their profile." confirmLabel="Send report" busy={busy} onCancel={() => setReporting('')} onConfirm={() => void run(async () => { await api(`/conversations/${id}/messages/${reporting}/report`, { method: 'POST', body: { reason } }); setReporting(''); })}><TextField label="Reason for reporting" value={reason} onChangeText={setReason} multiline maxLength={300} placeholder="What should we review?" /></Dialog>
    <Dialog visible={leaving} title="Leave this group?" description="You will lose access to its messages. If you own the group, ownership passes to another member." confirmLabel="Leave group" destructive busy={busy} onCancel={() => setLeaving(false)} onConfirm={() => void run(async () => { await api(`/conversations/${id}/leave`, { method: 'POST' }); router.replace('/(tabs)/inbox'); })} />
  </View> : undefined;

  return <ListScreen back title={chat?.name || 'Conversation'} inverted
    data={reversedRows} renderItem={renderItem} keyExtractor={keyExtractor}
    listRef={listRef} onScrollPosition={recordPosition}
    onEndReached={() => { if (snapshot?.more && !loadingOlder) void loadOlder(); }} onEndReachedThreshold={0.4}
    initialNumToRender={16} maxToRenderPerBatch={12} windowSize={9} removeClippedSubviews={Platform.OS === 'android'}
    maintainVisibleContentPosition={MAINTAIN_VISIBLE}
    ListHeaderComponent={bottomHeader} ListFooterComponent={topFooter} ListEmptyComponent={empty}
    footer={composer}
    right={group ? <IconButton icon="people-outline" label="Group details" onPress={() => setDetails((v) => !v)} /> : other ? <Tap onPress={() => router.push(`/person/${other.handle.slice(1)}`)} accessibilityLabel={`View ${other.name}'s profile`}><Avatar size={34} name={other.name} uri={other.avatar} seed={other.handle} /></Tap> : undefined} />;
}
export default function ThreadScreen() { const { user } = useSession(); const { id } = useLocalSearchParams<{ id: string }>(); return <Thread key={`${user?.id || 'guest'}:${id}`} />; }
