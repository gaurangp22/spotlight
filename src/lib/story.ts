import { Linking, PixelRatio, Platform, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { saveVideoToLibrary } from './saveVideo';

export const canSendStory = !!process.env.EXPO_PUBLIC_META_APP_ID && Platform.OS !== 'web';

/** iOS ViewShot multiplies width/height by screen scale; divide on iOS so output stays exact 1080px. */
const capturePx = (px: number) =>
  Platform.OS === 'ios' ? Math.max(1, Math.round(px / Math.max(1, PixelRatio.get()))) : px;

let lastSharedUri: string | null = null;
let lastSharedTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleRelease(uri: string) {
  if (lastSharedTimer) { clearTimeout(lastSharedTimer); lastSharedTimer = null; }
  if (lastSharedUri && lastSharedUri !== uri) releaseCapture(lastSharedUri);
  lastSharedUri = uri;
  // Delay cleanup so receiving apps (Instagram / Android share targets) finish reading the file first.
  lastSharedTimer = setTimeout(() => {
    if (lastSharedUri === uri) lastSharedUri = null;
    lastSharedTimer = null;
    releaseCapture(uri);
  }, 60_000);
}

export async function copySticker(url: string) {
  if (!await Clipboard.setStringAsync(url)) throw new Error('Could not copy. Select the link manually below.');
}

async function shareWithSystemSheet(uri: string, filename: string) {
  if (!await Sharing.isAvailableAsync()) throw new Error('Sharing unavailable. Save a copy instead.');
  await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share ' + filename });
}

export async function exportCard(view: View, height: number, filename: string, action: 'save' | 'share' | 'instagram') {
  const uri = await captureRef(view, {
    format: 'png',
    result: 'tmpfile',
    width: capturePx(1080),
    height: capturePx(height * 3),
    quality: 1,
  });

  if (action === 'save') {
    try {
      await saveVideoToLibrary(uri, 'photo');
      return 'Saved to Photos.';
    } finally {
      releaseCapture(uri);
    }
  }

  scheduleRelease(uri);

  if (action === 'instagram' && canSendStory) {
    try {
      const { default: share, Social } = await import('react-native-share');
      const installed = Platform.OS === 'ios'
        ? await Linking.canOpenURL('instagram-stories://share').catch(() => false)
        : await share.isPackageInstalled('com.instagram.android').then((r) => !!r?.isInstalled).catch(() => false);
      if (installed) {
        await share.shareSingle({
          social: Social.InstagramStories,
          backgroundImage: uri,
          appId: process.env.EXPO_PUBLIC_META_APP_ID!,
        });
        return 'Instagram opened. Add your link sticker there.';
      }
    } catch {
      // Fall through to the system share sheet (e.g. Android externalCacheDir FileProvider or OEM intent failure).
    }
    await shareWithSystemSheet(uri, filename);
    return '';
  }

  await shareWithSystemSheet(uri, filename);
  return '';
}
