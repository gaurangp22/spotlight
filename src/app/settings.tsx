import legal from '../../server/legal.json';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, ImageRef, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { api, errorMessage } from '../lib/api';
import { appVersion } from '../lib/version';
import { useAppActions, useSession, useSyncData } from '../store/AppContext';
import { Screen } from '../ui/components';
import { useInvitedCount } from '../ui/invite';
import { haptic } from '../ui/haptics';
import { Avatar, Button, Card, Dialog, ListGroup, ListRow, T, TextField } from '../ui/primitives';
import { space } from '../ui/theme';

WebBrowser.maybeCompleteAuthSession();
const supportEmail = legal.contact || process.env.EXPO_PUBLIC_SUPPORT_EMAIL;

/** Early access: bring friends in and tell the founders what's working. */
function BetaGroup() {
  const joined = useInvitedCount();
  return <ListGroup header="Community" footer="Feedback goes straight to the people building Riffs.">
    <ListRow icon="share-social" iconColor="#34C759" title="Invite friends" subtitle={joined ? `${joined} joined with your link` : 'Compare your favourite music'} onPress={() => router.push('/friends')} />
    <ListRow icon="chatbox-ellipses-outline" iconColor="#007AFF" title="Send feedback" onPress={() => router.push({ pathname: '/feedback', params: { from: 'settings' } })} />
  </ListGroup>;
}

function About({ feedback = false }: { feedback?: boolean }) {
  return <ListGroup header="About">
    <ListRow icon="shield-checkmark-outline" iconColor="#0FA3B1" title="Privacy Policy" onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'privacy' } })} />
    <ListRow icon="document-text-outline" iconColor="#8E8E93" title="Terms of Service" onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc: 'terms' } })} />
    {!!supportEmail && <ListRow icon="mail-outline" iconColor="#007AFF" title="Contact support" onPress={() => void Linking.openURL(`mailto:${supportEmail}`)} />}
    {feedback && <ListRow icon="chatbox-ellipses-outline" iconColor="#007AFF" title="Send feedback" onPress={() => router.push({ pathname: '/feedback', params: { from: 'settings' } })} />}
    <ListRow title="Version" value={appVersion} chevron={false} />
  </ListGroup>;
}

export default function Settings() {
  const { user, config, spotifyConnected } = useSession();
  const { blocks } = useSyncData();
  const { refresh, updateProfile, logout, deleteAccount, blockUser, setNotice } = useAppActions();
  const [name, setName] = useState(user?.name || ''), [bio, setBio] = useState(user?.bio || '');
  const [status, setStatus] = useState(user?.status || '');
  const [avatar, setAvatar] = useState(user?.avatar || '');
  const [password, setPassword] = useState(''), [newPassword, setNewPassword] = useState('');
  const [resetFeed, setResetFeed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [deleting, setDeleting] = useState(false), [deletePassword, setDeletePassword] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async (task: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setNotice('');
    try { await task(); } catch (e) { haptic.warn(); setNotice(errorMessage(e)); }
    finally { lock.current = false; setBusy(false); }
  }, [setNotice]);

  async function connect() {
    const web = Platform.OS === 'web';
    const returnUri = web ? (process.env.EXPO_PUBLIC_WEB_URL || window.location.origin).replace(/\/$/, '') + '/spotify-callback' : 'riffs://spotify-callback';
    const { url } = await api<{ url: string }>('/spotify/start', { method: 'POST', body: { returnUri } });
    if (web) { window.location.assign(url); return; }
    const result = await WebBrowser.openAuthSessionAsync(url, returnUri);
    if (result.type === 'success') {
      await refresh({ silent: true });
      setNotice(new URL(result.url).searchParams.get('status') === 'connected' ? 'Spotify connected.' : 'Spotify connection failed.');
    }
  }

  if (!user) return <Screen back title="Settings" large>
    <Card style={{ gap: space.md }}>
      <T v="headline">Your account lives here</T>
      <T v="subhead" tone="secondary">Sign in to edit your profile, manage privacy and post ratings.</T>
      <Button label="Sign in or create account" onPress={() => router.push('/auth')} />
    </Card>
    <About feedback />
  </Screen>;

  const profileChanged = name.trim() !== user.name || bio.trim() !== (user.bio || '') || status.trim() !== (user.status || '') || avatar !== (user.avatar || '');
  async function choosePhoto() {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (picked.canceled) return;
    const photoAsset = picked.assets[0];
    if (!photoAsset.width || !photoAsset.height) throw new Error('That photo could not be read. Choose another image.');
    const side = Math.min(photoAsset.width, photoAsset.height);
    const context = ImageManipulator.manipulate(photoAsset.uri);
    let rendered: ImageRef | undefined;
    try {
      context.crop({ originX: Math.floor((photoAsset.width - side) / 2), originY: Math.floor((photoAsset.height - side) / 2), width: side, height: side });
      context.resize({ width: 256, height: 256 });
      rendered = await context.renderAsync();
      const photo = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.7, base64: true });
      if (!photo.base64 || photo.base64.length > 239977) throw new Error('That photo is too large. Choose a smaller photo.');
      setAvatar(`data:image/jpeg;base64,${photo.base64}`);
    } finally {
      rendered?.release();
      context.release();
    }
  }
  return <Screen back title="Settings" large>
    <Card style={{ gap: space.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <Avatar name={name || user.name} seed={user.handle} uri={avatar} size={56} />
        <View style={{ flex: 1 }}><T v="headline" numberOfLines={1}>{user.name}</T><T v="footnote" numberOfLines={1} tone="secondary">{user.handle}</T></View>
        <Button label={editing ? 'Close' : 'Edit'} size="sm" variant="secondary" disabled={busy} onPress={() => setEditing(!editing)} />
      </View>
      {editing && <>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Button label="Choose photo" style={{ flex: 1 }} icon="image-outline" variant="secondary" size="md" disabled={busy} onPress={() => void run(choosePhoto)} />
        {!!avatar && <Button label="Remove photo" style={{ flex: 1 }} variant="plain" size="md" disabled={busy} onPress={() => setAvatar('')} />}
      </View>
      <View>
        <TextField label="Display name" value={name} onChangeText={setName} maxLength={50} />
        <TextField label="Bio" value={bio} onChangeText={setBio} multiline maxLength={160} placeholder="What do you listen to?" hint={`${bio.length}/160`} />
        <TextField label="Music status" value={status} onChangeText={setStatus} maxLength={60} placeholder="An album, a mood, what’s on repeat…" hint={`${status.length}/60 · Shown on your profile`} />
        <Button label="Save profile" loading={busy} disabled={!name.trim() || !profileChanged} onPress={() => void run(async () => { await updateProfile(name.trim(), bio.trim(), status.trim(), avatar); haptic.success(); setEditing(false); setNotice('Profile saved.'); })} />
      </View>
      </>}
    </Card>
    <BetaGroup />
    {(config?.spotify || spotifyConnected) && <ListGroup header="Spotify" footer="Connect for top tracks, playlist access and one-tap playback lookup. Only songs you choose to share appear to followers.">
      {config?.spotify && <ListRow title={spotifyConnected ? 'Reconnect Spotify' : 'Connect Spotify'} disabled={busy} icon="musical-notes" onPress={() => void run(connect)} />}
      {spotifyConnected && <ListRow title="Disconnect Spotify" disabled={busy} destructive onPress={() => void run(async () => { await api('/spotify', { method: 'DELETE' }); await refresh({ silent: true }); setNotice('Spotify disconnected.'); })} />}
    </ListGroup>}
    <ListGroup header="Your taste">
      <ListRow icon="musical-notes-outline" title="Favourite artists" subtitle={user.favoriteArtists?.map(a => a.title).slice(0, 3).join(', ') || 'Personalise your picks'} onPress={() => router.push('/onboarding')} />
      <ListRow icon="refresh-outline" title="Clear feed feedback" subtitle="Restore hidden posts and remove More like this choices" disabled={busy} onPress={() => setResetFeed(true)} />
      <ListRow icon="file-tray-full-outline" title="Import ratings" onPress={() => router.push('/import-ratings')} />
      <ListRow icon="download-outline" title="Import a playlist" onPress={() => router.push('/import-playlist')} />
      <ListRow icon="headset-outline" title="Listening diary" onPress={() => router.push('/history')} />
    </ListGroup>
    <ListGroup header="Social">
      <ListRow icon="chatbubbles-outline" title="Messages" onPress={() => router.push('/messages')} />
      <ListRow icon="options-outline" title="Messages, alerts & email" onPress={() => router.push('/account-preferences')} />
      <ListRow icon="bookmark-outline" title="Saved picks & posts" onPress={() => router.push('/library')} />
      <ListRow icon="disc-outline" title="Listening clubs" onPress={() => router.push('/clubs')} />

    </ListGroup>

    <ListGroup header="Security">
      <ListRow icon="key-outline" iconColor="#8E8E93" title="Change password" chevron={!changingPassword} onPress={() => setChangingPassword((v) => !v)} />
      {changingPassword && <View style={{ padding: space.lg }}>
        <TextField label="Current password" secureTextEntry value={password} onChangeText={setPassword} maxLength={128} autoComplete="current-password" />
        <TextField label="New password" secureTextEntry value={newPassword} onChangeText={setNewPassword} placeholder="At least 10 characters" maxLength={128} autoComplete="new-password" />
        <Button label="Update password" loading={busy} disabled={!password || newPassword.length < 10} onPress={() => void run(async () => {
          await api('/me/password', { method: 'PUT', body: { currentPassword: password, password: newPassword } });
          setPassword(''); setNewPassword(''); setChangingPassword(false); haptic.success(); setNotice('Password changed. Other devices have been signed out.');
        })} />
      </View>}
    </ListGroup>

    {blocks.length > 0 && <ListGroup header="Blocked people">
      {blocks.map((p) => <ListRow key={p.id} title={p.name} subtitle={p.handle} chevron={false} trailing={<Button label="Unblock" size="sm" variant="secondary" inline disabled={busy} onPress={() => void run(() => blockUser(p.handle, true))} />} />)}
    </ListGroup>}

    <About />

    <ListGroup footer="Deleting your account permanently removes your profile, posts, ratings, comments, and messages you sent.">
      <ListRow title="Sign out" chevron={false} disabled={busy} onPress={() => void run(async () => { await logout(); router.replace('/'); })} />
      <ListRow title="Delete account" destructive chevron={false} disabled={busy} onPress={() => { setDeletePassword(''); setDeleting(true); }} />
    </ListGroup>

    <Dialog visible={resetFeed} title="Clear feed feedback?" description="This restores posts hidden from For you and clears your More like this choices. Ratings, saves and follows stay intact." confirmLabel="Clear feedback" busy={busy}
      onCancel={() => setResetFeed(false)} onConfirm={() => void run(async () => {
        await api('/feed/feedback', { method: 'DELETE', body: { all: true } });
        setResetFeed(false); setNotice('Feedback cleared. Refresh For you to see the changes.');
      })} />
    <Dialog visible={deleting} title="Delete your account?" description="This permanently removes your account and everything you published. Enter your password to confirm." confirmLabel="Delete account" destructive busy={busy}
      onCancel={() => setDeleting(false)} onConfirm={() => void run(async () => { await deleteAccount(deletePassword); setDeleting(false); router.replace('/'); })} >
      <TextField label="Password" secureTextEntry value={deletePassword} onChangeText={setDeletePassword} maxLength={128} autoComplete="current-password" />
    </Dialog>
  </Screen>;
}
