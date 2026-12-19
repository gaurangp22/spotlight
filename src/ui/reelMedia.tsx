import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useEffect } from 'react';
import { Image, StyleSheet } from 'react-native';
import { PickedMedia } from '../lib/pickMedia';

function Clip({ uri, paused = false }: { uri: string; paused?: boolean }) {
  const player = useVideoPlayer(uri, (p) => { p.loop = true; if (!paused) p.play(); });
  // Pause hardware decoding during video export so Media3/AVFoundation doesn't contend for codec slots.
  useEffect(() => {
    if (paused) player.pause();
    else player.play();
  }, [paused, player]);
  // A TextureView respects the stage's rounded clipping and the card drawn over it; the default
  // SurfaceView on Android can render black underneath other views.
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} surfaceType="textureView" />;
}

/** The recorded or picked clip (or photo) behind the card, cropped to the 9:16 stage. */
export function Backdrop({ media, paused = false }: { media: PickedMedia; paused?: boolean }) {
  return media.kind === 'photo'
    ? <Image source={{ uri: media.uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
    : <Clip key={media.uri} uri={media.uri} paused={paused} />;
}
