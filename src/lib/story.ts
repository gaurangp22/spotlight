import { Linking, PixelRatio, Platform, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import { saveVideoToLibrary } from './saveVideo';

export const directStory = !!process.env.EXPO_PUBLIC_META_APP_ID && Platform.OS !== 'web';
export const canSendStory = directStory || Platform.OS === 'android';

// Android can target Instagram’s media chooser without a registered Meta app.
// The dedicated Story editor requires the Riffs App ID on both platforms.
export async function openInstagram(uri: string, type: 'image/jpeg' | 'image/png' | 'video/mp4') {
  if (!canSendStory) return false;
  try {
    const { default: share, Social } = await import('react-native-share');
    const installed = Platform.OS === 'ios'
      ? await Linking.canOpenURL('instagram-stories://share')
      : (await share.isPackageInstalled('com.instagram.android')).isInstalled;
    if (!installed) return false;
    if (directStory) {
      await share.shareSingle({
        social: Social.InstagramStories,
        appId: process.env.EXPO_PUBLIC_META_APP_ID!,
        ...(type === 'video/mp4' ? { backgroundVideo: uri } : { backgroundImage: uri }),
      });
    } else {
      await share.shareSingle({ social: Social.Instagram, type, url: uri, title: 'Share to Instagram' });
    }
    return true;
  } catch {
    return false;
  }
}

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

  if (action === 'instagram' && await openInstagram(uri, 'image/png')) {
    return directStory ? 'Instagram opened. Add your link sticker there.' : 'Choose Stories in Instagram to add your card.';
  }
  await shareWithSystemSheet(uri, filename);
  return '';
}
