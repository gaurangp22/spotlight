import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown, type SharedValue, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { MusicItem } from '../lib/types';
import { haptic } from './haptics';
import { Artwork, Ionicons } from './primitives';
import { curve, font, radius, shadow, space, useTheme } from './theme';

/** Apple's catalog supplies a 30-second preview for most songs. */
/** Opt in only after reviewing the provider's promotional-content requirements. */
export const PREVIEWS_ENABLED = process.env.EXPO_PUBLIC_ENABLE_PREVIEWS === '1';
export const canPreview = (item?: MusicItem | null): item is MusicItem & { previewUrl: string } => PREVIEWS_ENABLED && !!item?.previewUrl;
/** Height the floating player takes up, so scrolling content can leave room for it. */
export const MINI_PLAYER_HEIGHT = 64;

type PreviewTrackState = {
  item: MusicItem | null;
  playing: boolean;
  enabled: boolean;
  /** Plays the item's preview, or pauses/resumes it if it's already the current one. */
  toggle: (item: MusicItem) => void;
  stop: () => void;
};

const defaultTrack: PreviewTrackState = {
  item: null,
  playing: false,
  enabled: PREVIEWS_ENABLED,
  toggle: () => {},
  stop: () => {},
};
const PreviewTrackContext = createContext<PreviewTrackState>(defaultTrack);
const PreviewProgressContext = createContext<SharedValue<number> | null>(null);

const PLAYBACK_AUDIO_MODE = {
  playsInSilentMode: true,
  shouldPlayInBackground: false,
  interruptionMode: 'duckOthers' as const,
  allowsRecording: false,
};

export function PreviewProvider({ children }: { children: React.ReactNode }) {
  return PREVIEWS_ENABLED ? <ActivePreviewProvider>{children}</ActivePreviewProvider> : <>{children}</>;
}

function ActivePreviewProvider({ children }: { children: React.ReactNode }) {
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [item, setItem] = useState<MusicItem | null>(null);
  const progress = useSharedValue(0);
  const itemRef = useRef<MusicItem | null>(null);
  const playingRef = useRef(false);
  useLayoutEffect(() => {
    itemRef.current = item;
    playingRef.current = status.playing;
  });

  useEffect(() => {
    setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
  }, []);
  // Previews are a taste, not a music player: they stop when you leave the app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => { if (state !== 'active') player.pause(); });
    return () => sub.remove();
  }, [player]);
  useEffect(() => {
    if (status.didJustFinish) {
      player.pause();
      player.seekTo(0).catch(() => {});
      progress.set(0);
    }
  }, [status.didJustFinish, player, progress]);

  // Update only the Reanimated SharedValue on tick so Screen and TrackPill never re-render at 4 Hz.
  useEffect(() => {
    if (!item) {
      progress.set(0);
      return;
    }
    const next = status.duration ? Math.max(0, Math.min(1, status.currentTime / status.duration)) : 0;
    progress.set(next);
  }, [item, status.currentTime, status.duration, progress]);

  const toggle = useCallback((next: MusicItem) => {
    if (!canPreview(next)) return;
    haptic.tap();
    if (itemRef.current?.id === next.id) {
      if (playingRef.current) {
        player.pause();
      } else {
        // Re-assert playback audio mode so iOS routes through speaker cleanly after camera recording.
        setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
        player.play();
      }
      return;
    }
    setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
    progress.set(0);
    player.replace({ uri: next.previewUrl });
    player.play();
    setItem(next);
  }, [player, progress]);

  const stop = useCallback(() => {
    player.pause();
    progress.set(0);
    setItem(null);
  }, [player, progress]);

  const trackValue = useMemo<PreviewTrackState>(() => ({
    item,
    playing: !!item && status.playing,
    enabled: true,
    toggle,
    stop,
  }), [item, status.playing, toggle, stop]);

  return (
    <PreviewProgressContext.Provider value={progress}>
      <PreviewTrackContext.Provider value={trackValue}>{children}</PreviewTrackContext.Provider>
    </PreviewProgressContext.Provider>
  );
}

export function usePreview() { return useContext(PreviewTrackContext); }

function ProgressBar({ color }: { color: string }) {
  const progress = useContext(PreviewProgressContext);
  const width = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => {
    const p = progress ? progress.value : 0;
    const w = width.value;
    return {
      transform: [
        { translateX: w > 0 ? -((w * (1 - p)) / 2) : 0 },
        { scaleX: p },
      ],
    };
  });
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => { width.set(e.nativeEvent.layout.width); }}
      style={styles.progressTrack}
    >
      <Animated.View style={[styles.progressFill, { backgroundColor: color }, animatedStyle]} />
    </View>
  );
}

/** The floating "now previewing" pill that sits above the tab bar. */
export function MiniPlayer({ bottom }: { bottom: number }) {
  const { c } = useTheme();
  const { item, playing, toggle, stop } = usePreview();
  if (!item) return null;
  return (
    <Animated.View entering={FadeInDown.springify().damping(18)} exiting={FadeOutDown.duration(160)} pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      <View style={[styles.player, { backgroundColor: c.elevated }, shadow(c, 3)]}>
        <ProgressBar color={c.accent} />
        <Artwork item={item} size={44} rounded={10} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ fontFamily: font.semibold, fontSize: 15, color: c.text }}>{item.title}</Text>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ fontFamily: font.mono, fontSize: 11, color: c.secondary }}>{item.artist} · Preview</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={playing ? 'Pause preview' : 'Play preview'} hitSlop={8} onPress={() => toggle(item)} style={[styles.button, { backgroundColor: c.inverse }]}>
          <Ionicons name={playing ? 'pause' : 'play'} size={18} color={c.onInverse} style={!playing && { marginLeft: 2 }} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Close preview" hitSlop={8} onPress={stop} style={styles.close}>
          <Ionicons name="close" size={20} color={c.secondary} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space.sm, right: space.sm, alignItems: 'center' },
  player: { width: '100%', maxWidth: 560, height: MINI_PLAYER_HEIGHT, borderRadius: radius.lg, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingLeft: 10, paddingRight: 6, overflow: 'hidden', ...curve },
  progressTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
  progressFill: { width: '100%', height: 2 },
  button: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  close: { width: 36, height: 44, alignItems: 'center', justifyContent: 'center' },
});
