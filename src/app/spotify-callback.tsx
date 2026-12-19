import { router, useLocalSearchParams } from 'expo-router';
import { useApp } from '../store/AppContext';
import { Screen } from '../ui/components';
import { Button, Card, T } from '../ui/primitives';

export default function SpotifyReturn() {
  const { status } = useLocalSearchParams<{ status?: string }>();
  const { spotifyConnected } = useApp();
  return <Screen title="Spotify" large><Card style={{ gap: 16 }}>
    <T>{status === 'connected' && spotifyConnected ? 'Spotify connected. Import your top tracks or share a song from Pulse.' : 'Check your Spotify connection in Settings.'}</T>
    <Button label="Back to Settings" onPress={() => router.replace('/settings')} />
  </Card></Screen>;
}
