import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { Linking, Platform } from 'react-native';

/** Saves a finished video (or a photo made from one) to the photo library, asking only for write access. */
export async function saveVideoToLibrary(uri: string, kind: 'video' | 'photo' = 'video') {
  // Android 11+ (API 30+) inserts into MediaStore via Scoped Storage without WRITE_EXTERNAL_STORAGE.
  if (Platform.OS === 'android' && Number(Platform.Version) >= 30) {
    try {
      await Asset.create(uri);
      return;
    } catch {
      // Fall through to permission request in case an OEM build still requires it.
    }
  }
  const permission = await requestPermissionsAsync(true, [kind]);
  if (!permission.granted) {
    if (Platform.OS === 'ios' && permission.canAskAgain === false) {
      void Linking.openSettings().catch(() => {});
    }
    throw new Error('Allow Riffs to save to your photos in Settings, or use Share instead.');
  }
  await Asset.create(uri);
}
