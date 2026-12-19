import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { sizedArtworkUrl } from '../lib/artwork';
import { MusicItem } from '../lib/types';
import { curve, radius } from './theme';

const GLASS_COLORS = ['rgba(69,69,69,0.37)', 'rgba(0,0,0,0.44)', 'rgba(0,0,0,0.62)'] as const;
const GLASS_LOCATIONS = [0, 0.45, 1] as const;
const BLUR_RADIUS = Platform.OS === 'android' ? 25 : 45;

/**
 * The music sets the colour: its cover, blurred, behind a dark frosted pane. Content on it is white in
 * both themes, like the item page hero.
 */
export const GlassTile = React.memo(function GlassTile({ item, children, style }: { item: MusicItem; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  // Blur only needs a ~100px thumbnail: visually identical at blurRadius 25–45 with ~36× less pixel work.
  const uri = sizedArtworkUrl(item.artwork, 100);
  return (
    <View style={[styles.tile, style]}>
      {!!uri && (
        <Image
          source={{ uri }}
          style={styles.blurImage}
          contentFit="cover"
          blurRadius={BLUR_RADIUS}
          cachePolicy="memory-disk"
          recyclingKey={`glass:${item.id}`}
        />
      )}
      {/* Single 3-stop gradient combining the dark frosted scrim and subtle top glass highlight. */}
      <LinearGradient
        colors={GLASS_COLORS}
        locations={GLASS_LOCATIONS}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.4, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  tile: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: '#1A1A1E',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    ...curve,
  },
  blurImage: {
    ...StyleSheet.absoluteFill,
    transform: [{ scale: 1.4 }],
  },
});
