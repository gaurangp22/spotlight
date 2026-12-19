import { copySticker, exportCard, canSendStory } from '../lib/story';
import React, { useRef, useState } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import { shareLink } from '../lib/links';
import { ScanCode } from './StoryArt';
import { categories } from '../lib/categories';
import { errorMessage } from '../lib/api';
import { MusicItem, Ranking, Rating } from '../lib/types';
import { ScoreBadge } from './components';
import { haptic } from './haptics';
import { MoodGrid } from './mood';
import { Artwork, Button, Segmented, T, Tap } from './primitives';
import { curve, font, shadow, space, useTheme } from './theme';

export const templates = {
  lime: { bg: '#C6FF3D', fg: '#111111', muted: '#252B11', rule: '#15151555', accent: '#111111' },
  night: { bg: '#141413', fg: '#FFFFFF', muted: '#FFFFFF99', rule: '#FFFFFF1F', accent: '#C6FF3D' },
  paper: { bg: '#F7F3EA', fg: '#141413', muted: '#14141399', rule: '#1414131A', accent: '#C63A22' },
  red: { bg: '#C63A22', fg: '#FFFFFF', muted: '#FFFFFFB3', rule: '#FFFFFF33', accent: '#FFFFFF' },
};
export type Template = keyof typeof templates;
export type Colors = (typeof templates)[Template];
/** Post is Instagram's 4:5 feed shape; Story fills a 9:16 phone screen. */
export type Format = 'post' | 'story';


export function Wordmark({ color, accent, size = 15 }: { color: string; accent: string; size?: number }) {
  return <Text style={{ fontFamily: font.heavy, fontSize: size, letterSpacing: -0.4, color }}>Riffs<Text style={{ color: accent }}>.</Text></Text>;
}

function Overline({ t, children }: { t: Colors; children: React.ReactNode }) {
  return <Text style={{ fontFamily: font.semibold, fontSize: 10, letterSpacing: 1.2, color: t.accent }}>{children}</Text>;
}

function Row({ item, index, t, width, score, first }: { item: MusicItem; index: number; t: Colors; width: number; score?: number; first: boolean }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4, borderTopWidth: first ? 0 : 1, borderColor: t.rule }}>
    <Text style={{ fontFamily: font.bold, fontSize: 15, color: index === 0 ? t.accent : t.fg, width: 16, fontVariant: ['tabular-nums'] }}>{index + 1}</Text>
    <Artwork item={item} size={width * 0.12} rounded={6} />
    <View style={{ flex: 1 }}>
      <Text numberOfLines={1} style={{ fontFamily: font.semibold, fontSize: 13, color: t.fg, letterSpacing: -0.2 }}>{item.title}</Text>
      <Text numberOfLines={1} style={{ fontFamily: font.regular, fontSize: 11, color: t.muted, marginTop: 1 }}>{item.artist}</Text>
    </View>
    {score !== undefined && <ScoreBadge score={score} size={28} />}
  </View>;
}

/** The body of a post's share card; the frame (wordmark, handle, footer) is added by ShareStudio. */
export function PostCardBody({ post, t, width, format }: { post: Ranking; t: Colors; width: number; format: Format }) {
  const story = format === 'story';
  if (post.kind === 'take') {
    return <TakeShareBody key={`${width}:${format}:${post.title}`} post={post} t={t} width={width} format={format} />;
  }
  if (post.kind === 'review') {
    const item = post.items[0];
    if (!item) return null;
    const art = width * (story ? 0.48 : 0.38);
    return <View style={{ alignItems: 'center', gap: story ? 10 : 7 }}>
      <Overline t={t}>{`${categories[item.kind].label.toUpperCase()} REVIEW`}</Overline>
      <View>
        <Artwork item={item} size={art} rounded={12} />
        {post.score !== undefined && <View style={{ position: 'absolute', right: -14, bottom: -14 }}><ScoreBadge score={post.score} size={story ? 64 : 52} ring /></View>}
      </View>
      <View style={{ alignItems: 'center', marginTop: 6, paddingHorizontal: 8 }}>
        <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: story ? 24 : 20, lineHeight: story ? 28 : 24, letterSpacing: -0.7, color: t.fg, textAlign: 'center' }}>{item.title}</Text>
        <Text numberOfLines={1} style={{ fontFamily: font.medium, fontSize: 12, color: t.muted, marginTop: 3 }}>{item.artist}</Text>
      </View>
      {!!post.subtitle && <Text numberOfLines={3} style={{ fontFamily: font.medium, fontSize: story ? 16 : 13, lineHeight: story ? 22 : 18, color: t.fg, textAlign: 'center', paddingHorizontal: 6 }}>“{post.subtitle}”</Text>}
    </View>;
  }
  if (post.kind === 'pod') {
    const tile = width * (story ? 0.30 : 0.27);
    const covers = post.items.slice(0, 4);
    const people = new Set(post.items.map((i) => i.addedBy).filter(Boolean)).size;
    return <View style={{ gap: story ? 18 : 12 }}>
      <Overline t={t}>{post.open ? 'OPEN POD' : 'POD'}</Overline>
      <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: story ? 28 : 24, lineHeight: story ? 32 : 28, letterSpacing: -0.9, color: t.fg }}>{post.title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, width: tile * 2 + 6, alignSelf: 'center' }}>
        {Array.from({ length: 4 }, (_, i) => covers[i]
          ? <Artwork key={covers[i].id} item={covers[i]} size={tile} rounded={8} />
          : <View key={i} style={{ width: tile, height: tile, borderRadius: 8, backgroundColor: t.rule }} />)}
      </View>
      <Text style={{ fontFamily: font.medium, fontSize: 12, color: t.muted, textAlign: 'center' }}>
        {post.items.length} {post.items.length === 1 ? 'pick' : 'picks'}{people ? ` · ${people + 1} people` : ''}
      </Text>
    </View>;
  }
  const rows = post.items.slice(0, 5);
  return <View>
    <Overline t={t}>{post.kind === 'moodboard' ? 'MOOD BOARD' : `TOP ${Math.min(rows.length, post.items.length)}`}</Overline>
    <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: 24, lineHeight: 28, letterSpacing: -0.9, color: t.fg, marginTop: 6 }}>{post.title}</Text>
    {post.kind === 'moodboard' ? <View style={{ marginTop: 14 }}><MoodGrid post={post} compact /></View>
      : <View style={{ marginTop: 14 }}>{rows.map((item, index) => <Row key={item.id} item={item} index={index} t={t} width={width} first={index === 0} />)}</View>}
  </View>;
}

/** Fit the complete opinion inside the exported frame, including on small preview screens. */
function TakeShareBody({ post, t, width, format }: { post: Ranking; t: Colors; width: number; format: Format }) {
  const compact = width < 260 && format === 'post';
  const gap = compact ? 8 : 12;
  const rowHeight = Math.max(width * 0.14, compact ? 38 : 46);
  const textBudget = Math.max(30, (format === 'story' ? 366 : 342) - 14 - post.items.length * rowHeight - (post.items.length + 1) * gap);
  const [textSize, setTextSize] = useState(compact ? 12 : post.title.length > 180 ? 15 : 21);
  return <View style={{ gap }}>
    <Text style={{ fontFamily: font.monoBold, fontSize: 10, color: t.accent }}>{post.poll ? 'THIS OR THAT' : 'HOT TAKE'}</Text>
    <Text onLayout={(event) => { const height = event.nativeEvent.layout.height; if (height > textBudget + 1) setTextSize((size) => Math.max(6, size * Math.sqrt(textBudget / height) * 0.95)); }}
      style={{ fontFamily: font.bold, fontSize: textSize, lineHeight: textSize * 1.25, color: t.fg }}>{post.title}</Text>
    {post.items.map((item) => <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: rowHeight }}>
      <Artwork item={item} size={width * 0.14} rounded={8} /><View style={{ flex: 1 }}><Text numberOfLines={2} style={{ fontFamily: font.semibold, fontSize: compact ? 11 : 13, color: t.fg }}>{item.title}</Text><Text numberOfLines={1} style={{ fontFamily: font.regular, fontSize: compact ? 10 : 11, color: t.muted }}>{item.artist}</Text></View>
    </View>)}
  </View>;
}

export function postFooter(post: Ranking, _format: Format) {
  if (post.kind === 'take') return post.poll ? 'Cast your vote in Riffs' : 'What’s your take?';
  if (post.kind === 'review') return 'What would you give it?';
  if (post.kind === 'pod') return post.open ? 'Add yours in Riffs' : 'Make your own pod in Riffs';
  const shown = 5;
  return `${post.items.length > shown && post.kind !== 'moodboard' ? `+ ${post.items.length - shown} more · ` : ''}What’s your order?`;
}

export function TopFiveBody({ title, ratings, t, width }: { title: string; ratings: Rating[]; t: Colors; width: number }) {
  return <View>
    <Overline t={t}>TOP 5</Overline>
    <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: 24, lineHeight: 28, letterSpacing: -0.9, color: t.fg, marginTop: 6 }}>{title}</Text>
    <View style={{ marginTop: 14 }}>
      {ratings.map((r, index) => <Row key={r.item.id} item={r.item} index={index} t={t} width={width} score={r.score} first={index === 0} />)}
    </View>
  </View>;
}

/**
 * Template and format pickers, the live card, and the share/download actions. `children` renders the
 * card body for the chosen template; the studio supplies the brand frame around it.
 */
export function ShareStudio({ handle, filename, footer, link, note, children, scan = true }: {
  handle: string; filename: string; footer: string | ((format: Format) => string); link?: { message: string; url: string }; note: string; scan?: boolean;
  children: (t: Colors, width: number, format: Format) => React.ReactNode;
}) {
  const { c } = useTheme();
  const [template, setTemplate] = useState<Template>('night');
  const [format, setFormat] = useState<Format>('story');
  const [sharing, setSharing] = useState('');
  const [status, setStatus] = useState('');
  const [qr, setQr] = useState(true);
  const card = useRef<View>(null);
  const screen = useWindowDimensions();
  const story = format === 'story';
  const height = story ? 640 : 450;
  const scale = Math.min(1, (screen.width - 50) / 360, Math.max(212, screen.height - (screen.height < 710 ? 354 : 405)) / height);
  const t = templates[template];
  const web = Platform.OS === 'web';
  const downloadOnly = web && (typeof navigator === 'undefined' || !navigator.share);
  const canScan = scan && !!link && /^https?:\/\//.test(link.url) && link.url.length < 500;
  const withCode = canScan && qr && story;
  const local = link && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(link.url);
  async function exportImage(action: 'save' | 'share' | 'instagram') {
    if (!card.current || sharing) return;
    setSharing(action); setStatus('');
    try {
      const result = await exportCard(card.current, height, filename, action);
      setStatus(result); if (result) haptic.success();
    } catch (e) {
      setStatus(action === 'instagram' ? 'Couldn’t open Instagram. Save the image and add it to your Story from Photos.' : errorMessage(e));
    } finally { setSharing(''); }
  }
  const shareLabel = story ? 'Share Story' : 'Share image';
  const instagram = story && canSendStory;
  return <View style={{ gap: 12, paddingBottom: space.lg }}>
    <View pointerEvents={sharing ? 'none' : 'auto'} style={{ gap: 10 }}>
      <Segmented value={format} onChange={value => { setFormat(value); setStatus(''); }} options={[{ value: 'story', label: 'Story 9:16', icon: 'phone-portrait-outline' }, { value: 'post', label: 'Post 4:5', icon: 'square-outline' }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: screen.width < 360 ? 8 : 14 }}>
        {(Object.keys(templates) as Template[]).map(name => <Tap key={name} accessibilityLabel={name + ' theme'} accessibilityState={{ selected: template === name }} onPress={() => setTemplate(name)}
          style={{ width: 38, height: 38, justifyContent: 'center', alignItems: 'center', borderRadius: 19, borderColor: template === name ? c.text : c.hairline, borderWidth: 2 }}>
          <View style={{ backgroundColor: templates[name].bg, width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: templates[name].accent }} />
          </View>
        </Tap>)}
        {story && canScan && <Button size="sm" label={qr ? 'QR on' : 'QR off'} icon="qr-code-outline" variant="secondary" onPress={() => setQr(v => !v)} />}
      </View>
    </View>
    <View style={{ height: height * scale, alignItems: 'center', justifyContent: 'center' }}>
      <View style={[{ width: 360, height, transform: [{ scale }], backgroundColor: t.bg, borderRadius: 16, ...curve }, shadow(c, 3)]}>
        <View style={{ borderRadius: 16, overflow: 'hidden' }}>
          <View ref={card} collapsable={false} style={{ backgroundColor: t.bg, width: 360, height, paddingHorizontal: 23, paddingTop: story ? 68 : 21, paddingBottom: story ? 82 : 19, overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Wordmark color={t.fg} accent={t.accent} size={22} />
              <Text numberOfLines={1} style={{ fontFamily: font.bold, fontSize: 13, color: t.fg, flexShrink: 1, marginLeft: 8 }}>{handle}</Text>
            </View>
            <View style={{ flex: 1, justifyContent: 'center', overflow: 'hidden' }}>{children(t, 314, format)}</View>
            <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: t.rule, paddingTop: 10, gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: 13, color: t.fg }}>{typeof footer === 'function' ? footer(format) : footer}</Text>
                {withCode && <Text style={{ color: t.accent, fontFamily: font.bold, fontSize: 11, marginTop: 5 }}>Scan to open on Riffs ↗</Text>}
              </View>
              {withCode && link && <ScanCode url={link.url} />}
            </View>
          </View>
        </View>
      </View>
    </View>
    {!!status && <T center accessibilityLiveRegion="polite" v="subhead" weight="semibold">{status}</T>}
    <T center v="footnote" tone="secondary">{note}</T>
    <Button label={instagram ? 'Open Instagram Stories' : downloadOnly ? 'Download image' : shareLabel}
      icon={instagram ? 'logo-instagram' : downloadOnly ? 'download-outline' : 'share-outline'}
      loading={!!sharing} onPress={() => void exportImage(instagram ? 'instagram' : downloadOnly ? 'save' : 'share')} />
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {!downloadOnly && <Button label={web ? 'Download' : 'Save image'} disabled={!!sharing} variant="secondary" size="md" style={{ flex: 1 }} onPress={() => void exportImage('save')} />}
      {link && <Button label={story ? 'Copy sticker link' : 'Copy link'} icon="copy-outline" variant="secondary" size="md" style={{ flex: 1.4 }} onPress={() => void copySticker(link.url).then(() => setStatus(story ? 'Link copied. Paste it into Instagram’s Link sticker.' : 'Link copied.')).catch(() => setStatus('Select the link below to copy it.'))} />}
    </View>
    {link && <>
      {story && <T v="footnote" tone="secondary" center>In Instagram, add a Link sticker to your Story and paste the copied URL.</T>}
      <T selectable center numberOfLines={3} v="caption" tone="secondary">{link.url}</T>
      {local && <T v="caption" center tone="secondary">Local preview · This link and QR work on this computer only.</T>}
      <Button label="Share link" variant="plain" icon="link" onPress={() => void shareLink(link.message, link.url).then(r => { if (r === 'copied') setStatus('Link copied.'); }).catch(e => setStatus(errorMessage(e)))} />
    </>}
    {instagram && <Button label="Other apps" variant="plain" onPress={() => void exportImage('share')} />}
  </View>;
}
