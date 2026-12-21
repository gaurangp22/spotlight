import type { View } from 'react-native';
import { toBlob } from 'html-to-image';

export const directStory = false;
export async function openInstagram() { return false; }
export const canSendStory = false;
export async function copySticker(url: string) {
  if (!navigator.clipboard) throw new Error('Select and copy the link below.');
  await navigator.clipboard.writeText(url);
}

export async function exportCard(view: View, height: number, filename: string, action: 'save' | 'share' | 'instagram') {
  const node = view as unknown as HTMLElement;
  await document.fonts.ready;
  await Promise.all(Array.from(node.querySelectorAll('img')).map(img => img.decode().catch(() => {})));
  const blob = await toBlob(node, { width: 360, height, pixelRatio: 3, cacheBust: false });
  if (!blob) throw new Error('Could not render the image. Try again.');
  const file = new File([blob], filename + '.png', { type: 'image/png' });
  if (action === 'share' && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return ''; }
    catch (error) { if ((error as Error).name === 'AbortError') return ''; }
  }
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(file);
  anchor.download = file.name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 30000);
  return 'Image downloaded.';
}
