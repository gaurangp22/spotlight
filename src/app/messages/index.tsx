import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { api, errorMessage } from '../../lib/api';
import { displayDate } from '../../lib/dates';
import { Conversation, Profile } from '../../lib/types';
import { useAppActions, useSession } from '../../store/AppContext';
import { ListScreen, Screen } from '../../ui/components';
import { haptic } from '../../ui/haptics';
import { chatDrafts, useRemote } from '../../ui/remote';
import { Avatar, BotBadge, Button, Card, EmptyState, IconButton, Ionicons, SearchField, Segmented, Sheet, T, Tap, TextField } from '../../ui/primitives';
import { curve, gutter, radius, space, useTheme } from '../../ui/theme';

const keyExtractor = (chat: Conversation) => chat.id;

/** One conversation: who, the latest line, when, and an unread count. */
const ConversationRow = React.memo(function ConversationRow({ chat, draft, me, onPress, first, last }: { chat: Conversation; draft?: string; me: string; onPress: (id: string) => void; first: boolean; last: boolean }) {
  const { c } = useTheme();
  const other = chat.kind === 'direct' ? chat.members.find((p) => p.id !== me) : undefined;
  const unread = chat.unread > 0;
  const preview = draft ? 'Draft · ' + draft : chat.lastMessage ? `${chat.kind === 'group' ? `${chat.lastMessage.sender.split(' ')[0]}: ` : ''}${chat.lastMessage.text || 'Shared a song'}` : chat.kind === 'group' ? `${chat.members.length} members` : 'Say hi';
  return <View style={[
    { backgroundColor: c.surface, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth, borderColor: c.border, overflow: 'hidden' },
    first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, ...curve },
    last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg, ...curve },
  ]}>
    <Tap onPress={() => onPress(chat.id)} scaleTo={0.99} accessibilityLabel={`${chat.name}${unread ? `, ${chat.unread} unread` : ''}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: space.lg }}>
      {other ? <Avatar size={52} name={other.name} uri={other.avatar} seed={other.handle} />
        : <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: c.fill, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="people" size={24} color={c.secondary} /></View>}
      <View style={{ flex: 1, paddingVertical: space.md, paddingRight: space.lg, gap: 2, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderColor: c.hairline }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}><T v="headline" numberOfLines={1} style={{ flexShrink: 1 }}>{chat.name}</T>{other?.bot && <BotBadge />}</View>
          {!!chat.lastMessage && <T v="footnote" tone={unread ? 'accent' : 'secondary'}>{displayDate(chat.lastMessage.createdAt)}</T>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          <T v="subhead" tone={draft ? 'accent' : unread ? 'primary' : 'secondary'} weight={unread ? 'semibold' : undefined} numberOfLines={2} style={{ flex: 1 }}>{preview}</T>
          {unread && <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: c.accentFill, alignItems: 'center', justifyContent: 'center' }}>
            <T v="caption" weight="bold" style={{ color: c.onAccent }}>{chat.unread > 99 ? '99+' : chat.unread}</T>
          </View>}
        </View>
      </View>
    </Tap>
  </View>;
});

/** Mounted only when New Message sheet is open, with 300ms debounced people search. */
function NewMessageSheet({ userId, busy, onClose, onCreate }: {
  userId: string; busy: boolean; onClose: () => void;
  onCreate: (kind: 'direct' | 'group', name: string, people: Profile[]) => void;
}) {
  const { c } = useTheme();
  const [kind, setKind] = useState<'direct' | 'group'>('direct');
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [selected, setSelected] = useState<Profile[]>([]);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const candidates = useRemote<{ people: Profile[] }>(`/people?q=${encodeURIComponent(debouncedQuery)}`, true);
  const people = useMemo(() => (candidates.data?.people || []).filter((p) => p.id !== userId), [candidates.data?.people, userId]);

  return <Sheet visible onClose={onClose} title="New message"
    action={kind === 'group' ? <Button label={selected.length ? `Start group · ${selected.length}` : 'Start group'} disabled={!selected.length || !name.trim()} loading={busy} onPress={() => onCreate(kind, name, selected)} /> : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, gap: space.md, paddingBottom: space.xxl }}>
      <Segmented value={kind} onChange={(k) => { setKind(k); setSelected([]); }} options={[{ value: 'direct', label: 'Direct' }, { value: 'group', label: 'Group' }]} />
      {kind === 'group' && <TextField label="Group name" value={name} onChangeText={setName} maxLength={60} placeholder="Sunday listening club" />}
      <SearchField value={query} onChangeText={setQuery} placeholder="Search people" />
      {kind === 'group' && !!selected.length && <T v="footnote" tone="secondary">{selected.map((p) => p.name).join(', ')}</T>}
      {!!candidates.error && <T tone="secondary">{candidates.error}</T>}
      {candidates.loading && !people.length && <ActivityIndicator color={c.secondary} />}
      {people.map((p) => {
        const on = selected.some((s) => s.id === p.id);
        return <Tap key={p.id} disabled={busy} accessibilityLabel={kind === 'direct' ? `Message ${p.name}` : `${on ? 'Remove' : 'Add'} ${p.name}`} scaleTo={0.99}
          onPress={() => kind === 'direct' ? onCreate('direct', '', [p]) : setSelected((list) => on ? list.filter((s) => s.id !== p.id) : [...list, p].slice(0, 11))}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 56 }}>
          <Avatar size={42} name={p.name} uri={p.avatar} seed={p.handle} />
          <View style={{ flex: 1 }}><View style={{ flexDirection: 'row', alignItems: 'center' }}><T v="headline" numberOfLines={1} style={{ flexShrink: 1 }}>{p.name}</T>{p.bot && <BotBadge />}</View><T v="footnote" tone="secondary">{p.handle}</T></View>
          {kind === 'group' ? <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? c.accent : c.tertiary} /> : <Ionicons name="chatbubble-outline" size={20} color={c.secondary} />}
        </Tap>;
      })}
    </ScrollView>
  </Sheet>;
}

function Inbox({ tab = false }: { tab?: boolean }) {
  const { c } = useTheme();
  const { postId } = useLocalSearchParams<{ postId?: string }>();
  const { user } = useSession();
  const { setNotice } = useAppActions();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (error) { haptic.warn(); setNotice(errorMessage(error)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  const inbox = useRemote<{ conversations: Conversation[]; nextOffset: number | null }>('/conversations', !!user);
  const [extra, setExtra] = useState<Conversation[]>([]), [offset, setOffset] = useState<number | null | undefined>(undefined);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const reloadInbox = inbox.reload;
  const [drafts, setDrafts] = useState(() => new Map(chatDrafts));
  if (pullRefreshing && !inbox.loading) setPullRefreshing(false);

  useFocusEffect(useCallback(() => {
    reloadInbox();
    setDrafts(new Map(chatDrafts));
    const timer = setInterval(() => { if (AppState.currentState === 'active') reloadInbox(); }, 15000);
    return () => clearInterval(timer);
  }, [reloadInbox]));

  const [scope, setScope] = useState<'all' | 'unread' | 'group'>('all');
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [shareKey] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  const open = useCallback(async (id: string) => {
    if (postId) await api(`/conversations/${id}/messages`, { method: 'POST', body: { postId, clientId: shareKey } });
    router.push(`/messages/${id}`);
  }, [postId, shareKey]);

  const handleOpen = useCallback((id: string) => { void run(() => open(id)); }, [open, run]);

  const handleCreate = useCallback((kind: 'direct' | 'group', name: string, people: Profile[]) => {
    void run(async () => {
      const r = await api<{ conversation: Conversation }>('/conversations', { method: 'POST', body: { kind, name, handles: people.map((p) => p.handle) } });
      setCreating(false);
      reloadInbox();
      await open(r.conversation.id);
    });
  }, [open, reloadInbox, run]);

  const onRefresh = useCallback(() => {
    setPullRefreshing(true);
    setExtra([]);
    setOffset(undefined);
    reloadInbox();
  }, [reloadInbox]);

  const chats = useMemo(() => {
    const merged = [...(inbox.data?.conversations || []), ...extra];
    const seen = new Set<string>();
    const unique: Conversation[] = [];
    for (const chat of merged) {
      if (!seen.has(chat.id)) { seen.add(chat.id); unique.push(chat); }
    }
    return unique;
  }, [inbox.data?.conversations, extra]);

  const term = filter.toLowerCase().trim();
  const visible = useMemo(() => {
    return chats.filter(chat => (scope === 'all' || (scope === 'unread' ? chat.unread > 0 : chat.kind === 'group')) &&
      (!term || [chat.name, chat.lastMessage?.text || '', ...chat.members.flatMap(person => [person.name, person.handle])].some(value => value.toLowerCase().includes(term))));
  }, [chats, term, scope]);

  const next = offset === undefined ? inbox.data?.nextOffset : offset;

  const renderItem = useCallback(({ item: chat, index }: { item: Conversation; index: number }) => (
    <ConversationRow chat={chat} draft={drafts.get(user?.id + ':' + chat.id)?.text.trim() || drafts.get(user?.id + ':' + chat.id)?.item?.title} me={user?.id || ''} first={index === 0} last={index === visible.length - 1} onPress={handleOpen} />
  ), [handleOpen, user?.id, visible.length, drafts]);

  const header = useMemo(() => <View>
    {!!postId && <Card style={{ marginBottom: space.lg, flexDirection: 'row', gap: space.md, alignItems: 'center' }}><Ionicons name="paper-plane" size={22} color={c.accent} /><View style={{ flex: 1 }}><T v="headline">Send this post</T><T v="footnote" tone="secondary">Pick a chat, or start a new one.</T></View></Card>}
    {!!inbox.error && <Card style={{ gap: space.md, marginBottom: space.md }}><T>{inbox.error}</T><Button label="Try again" onPress={reloadInbox} /></Card>}
    {chats.length > 0 && <View style={{ gap: space.md, marginBottom: space.lg }}>
      <SearchField value={filter} onChangeText={setFilter} placeholder="Search people or latest messages" />
      <Segmented value={scope} onChange={setScope} options={[
        { value: 'all', label: 'All' }, { value: 'unread', label: 'Unread' }, { value: 'group', label: 'Groups' },
      ]} />
    </View>}
  </View>, [postId, c.accent, inbox.error, reloadInbox, chats.length, filter, scope]);

  const empty = useMemo(() => {
    if (inbox.loading && !chats.length) return <ActivityIndicator color={c.secondary} style={{ marginTop: space.xl }} />;
    if (!inbox.loading && !inbox.error && !chats.length) {
      return <Card><EmptyState icon="chatbubbles-outline" title="No messages yet" text="Send a song to a friend, or start a group for your listening circle." action={<Button label="New message" icon="create-outline" inline onPress={() => setCreating(true)} />} /></Card>;
    }
    if (chats.length > 0 && !visible.length) {
      return <Card><EmptyState icon="search" title={term ? 'No matching chats' : scope === 'unread' ? 'All caught up' : 'No groups yet'} action={<Button label="Show all chats" variant="secondary" size="md" onPress={() => { setScope('all'); setFilter(''); }} />} text={!term && next == null ? (scope === 'unread' ? 'You’ve read all your messages.' : 'Start a group from New message.') : next != null ? 'Load older conversations below or try another name.' : 'Try another name or username.'} /></Card>;
    }
    return null;
  }, [inbox.loading, inbox.error, chats.length, c.secondary, visible.length, next, scope, term]);

  const footer = useMemo(() => <View>
    {next != null && <Button label="Older conversations" variant="plain" loading={busy} style={{ marginTop: space.md }} onPress={() => void run(async () => { const r = await api<{ conversations: Conversation[]; nextOffset: number | null }>(`/conversations?offset=${next}`); setExtra((list) => [...list, ...r.conversations]); setOffset(r.nextOffset); })} />}
    {creating && user && <NewMessageSheet userId={user.id} busy={busy} onClose={() => setCreating(false)} onCreate={handleCreate} />}
  </View>, [next, busy, run, creating, user, handleCreate]);

  const compose = <IconButton icon="create-outline" label="New message" onPress={() => setCreating(true)} />;
  if (!user) return <Screen back={!tab} tab={tab} title="Messages" large={tab}><Card><EmptyState icon="chatbubbles-outline" title="Keep the conversation going" text="Sign in to message another listener." action={<Button label="Sign in" onPress={() => router.push({ pathname: '/auth', params: { mode: 'login' } })} />} /></Card></Screen>;

  return <ListScreen back={!tab} tab={tab} title="Messages" large right={compose}
    data={visible} renderItem={renderItem} keyExtractor={keyExtractor}
    onRefresh={onRefresh} refreshing={pullRefreshing}
    initialNumToRender={12} maxToRenderPerBatch={10} windowSize={7} removeClippedSubviews={Platform.OS === 'android'}
    ListHeaderComponent={header} ListEmptyComponent={empty} ListFooterComponent={footer} />;
}
export function MessagesScreen({ tab = false }: { tab?: boolean }) { const { user } = useSession(); const { postId } = useLocalSearchParams<{ postId?: string }>(); return <Inbox tab={tab} key={`${user?.id || 'guest'}:${postId || ''}`} />; }
export default function Messages() { return <MessagesScreen />; }
