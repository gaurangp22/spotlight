import { Spotlight } from '../../ui/Spotlight';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { useApp } from '../../store/AppContext';
import { Screen } from '../../ui/components';
import { ListGroup, ListRow } from '../../ui/primitives';
import { space, tints } from '../../ui/theme';

export default function CreateScreen() {
  const { draft, moodDraft, takeDraft, startDraft, startTake } = useApp();
  const hasDraft = draft.items.length > 0 || !!draft.title.trim();
  const hasMood = !!(moodDraft.title || moodDraft.tiles.length || moodDraft.items.length);
  const hasTake = !!takeDraft.title || takeDraft.items.length > 0;
  const phone = Platform.OS !== 'web';
  return <Screen tab title="Create" large>
    {(hasDraft || hasMood || hasTake) && <ListGroup header="Pick up where you left off" style={{ marginTop: 0, marginBottom: space.xl }}>
      {hasTake && <ListRow icon="chatbubble-outline" title={takeDraft.title.trim() || 'Untitled take'} subtitle={takeDraft.poll ? 'Poll draft' : 'Take draft'} onPress={() => router.push('/take')} />}
      {hasDraft && <ListRow icon="list" iconColor={tints.amber} title={draft.title.trim() || 'Untitled ranking'} subtitle={`${draft.items.length} ${draft.items.length === 1 ? 'pick' : 'picks'}`} onPress={() => router.push('/builder')} />}
      {hasMood && <ListRow icon="images-outline" iconColor={tints.violet} title={moodDraft.title.trim() || 'Untitled mood board'} subtitle={`${moodDraft.items.length} songs · ${moodDraft.tiles.length} tiles`} onPress={() => router.push('/moodboard')} />}
    </ListGroup>}
    <Spotlight title="Rank your top 5" subtitle="Challenge friends to guess your order." action="Start ranking" onPress={() => { startDraft(); router.push({ pathname: '/builder', params: { mode: 'five' } }); }} />
    <ListGroup style={{ marginTop: space.lg }}>
      <ListRow icon="flame-outline" title="Hot take" subtitle="Share an opinion in 280 characters" onPress={() => { startTake(undefined, false); router.push('/take'); }} />
      <ListRow icon="star-outline" title="Rate something" subtitle="Music, film, TV, games, books and podcasts" onPress={() => router.push('/rate')} />
      <ListRow icon="shuffle" title="This or that" subtitle="Let friends vote between two picks" onPress={() => { startTake(undefined, true); router.push('/take'); }} />
      <ListRow icon="list" title="Ranking" subtitle="Put up to 100 picks in order" onPress={() => { startDraft(); router.push('/builder'); }} />
      {phone && <ListRow icon="videocam" title="Video review" onPress={() => router.push('/video')} />}
      {phone && <ListRow icon="podium" title="Countdown video" onPress={() => router.push('/countdown')} />}
      <ListRow icon="disc" iconColor={tints.pink} title="Rate an album" subtitle="Score every track, then watch your order land" onPress={() => router.push('/album-rate')} />
      <ListRow icon="albums" iconColor={tints.teal} title="Pod" subtitle="Build a collection with friends" onPress={() => router.push('/pod')} />
      <ListRow icon="flash" iconColor={tints.sky} title="Battle Mode" subtitle="Rank by picking favourites head-to-head" onPress={() => { startDraft(); router.push({ pathname: '/builder', params: { mode: 'battle' } }); }} />
      <ListRow icon="file-tray-full-outline" title="Import ratings" subtitle="Move scores and reviews from a spreadsheet" onPress={() => router.push('/import-ratings')} />
      <ListRow icon="download-outline" iconColor={tints.teal} title="Bring a playlist" subtitle="Import a public playlist or paste a track list" onPress={() => router.push('/import-playlist')} />
      <ListRow icon="images" iconColor={tints.violet} title="Mood board" subtitle="Songs, photos, and notes on one page" onPress={() => router.push('/moodboard')} />
    </ListGroup>
  </Screen>;
}
