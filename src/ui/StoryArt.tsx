import QRCode from 'qrcode-generator';
import { useMemo } from 'react';
import { Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { MusicItem } from '../lib/types';
import type { Colors, Format } from './ShareCards';
import { font } from './theme';

export function ScanCode({ url, size = 74 }: { url: string; size?: number }) {
  const code = useMemo(() => {
    const qr = QRCode(0, 'M');
    qr.addData(url); qr.make();
    const n = qr.getModuleCount();
    let path = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (qr.isDark(y, x)) path += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z';
    }
    return { size: n + 8, path };
  }, [url]);
  return <Svg width={size} height={size} viewBox={'0 0 ' + code.size + ' ' + code.size}>
    <Rect width={code.size} height={code.size} fill="white" />
    <Path d={code.path} fill="black" />
  </Svg>;
}

export function Vinyl({ accent, size }: { accent: string; size: number }) {
  return <Svg width={size} height={size} viewBox="0 0 200 200">
    <Circle cx={100} cy={100} r={99} fill="#090909" stroke="#47474A" />
    {Array.from({ length: 26 }, (_, i) => <Circle key={i} cx={100} cy={100} r={42 + i * 2.1} fill="none" stroke={i % 6 ? '#292929' : '#444'} strokeWidth={0.65} />)}
    <Circle cx={100} cy={100} r={37} fill={accent} />
    <Circle cx={100} cy={100} r={5} fill="#111" />
  </Svg>;
}

export function PlayArt({ t, format, items, title, score, invite = false }: {
  t: Colors; format: Format; items: MusicItem[]; title: string; score?: number; invite?: boolean;
}) {
  const story = format === 'story';
  const size = story ? 116 : 93;
  const challenge = !invite && score === undefined;
  return <View style={{ gap: story ? 11 : 8 }}>
    <Text style={{ color: t.accent, fontFamily: font.heavy, fontSize: 11, letterSpacing: 1.5 }}>{invite ? 'FRIEND PASS' : challenge ? 'GUESS THE TOP 5' : 'TOP 5  /  MY SCORE'}</Text>
    <Text numberOfLines={2} style={{ fontFamily: font.heavy, fontSize: story ? 42 : 33, lineHeight: story ? 43 : 34, letterSpacing: -1.7, color: t.fg }}>
      {invite ? 'Do we like the\nsame music?' : challenge ? 'Can you guess\nthe order?' : 'Can you beat\nmy score?'}
    </Text>
    <View style={{ height: size * 1.25, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ position: 'absolute', right: 5 }}><Vinyl accent={t.accent} size={size * 1.22} /></View>
      {score !== undefined ? <View style={{ position: 'absolute', left: 5, backgroundColor: t.accent, borderRadius: 16, paddingHorizontal: 18, transform: [{ rotate: '-6deg' }] }}>
        <Text style={{ fontFamily: font.heavy, color: t.bg, fontSize: size * 0.66, lineHeight: size, letterSpacing: -5 }}>{score}/5</Text>
      </View> : items.length ? items.slice(0, 3).map((item, i) => <View key={item.id} style={{ position: 'absolute', left: 10 + i * 39, transform: [{ rotate: (i * 8 - 10) + 'deg' }], borderRadius: 9, borderColor: t.fg, borderWidth: 2, backgroundColor: t.bg }}>
        <View style={{ width: size, height: size, overflow: "hidden", borderRadius: 7, backgroundColor: ["#FF553A", "#8376FF", t.accent][i] }}>
          <Svg width={size} height={size} viewBox="0 0 120 120">
            {Array.from({ length: 17 }, (_, j) => <Circle key={j} cx={i === 1 ? 90 : 27} cy={89} r={5 + j * 6} fill="none" stroke={i === 2 ? t.bg : "#111"} strokeWidth={3} />)}
          </Svg>
          {i === Math.min(2, items.length - 1) && <Text numberOfLines={1} style={{ position: "absolute", top: 6, right: 6, maxWidth: size - 12, backgroundColor: i === 2 ? t.accent : "#fff", paddingHorizontal: 4, paddingVertical: 2, borderRadius: 3, textAlign: "right", fontFamily: font.heavy, fontSize: 12, color: i === 2 ? t.bg : "#111" }}>{item.title}</Text>}
        </View>
      </View>) : <View style={{ position: 'absolute', left: 14 }}><Vinyl accent={t.accent} size={size * 1.2} /></View>}
    </View>
    <Text numberOfLines={2} style={{ fontFamily: font.bold, fontSize: story ? 21 : 17, lineHeight: story ? 24 : 20, color: t.fg }}>{title}</Text>
    <Text style={{ fontFamily: font.medium, color: t.muted, fontSize: 13 }}>{invite ? 'Rate three songs each to see our match.' : 'Five picks. One order. Play without signing up.'}</Text>
  </View>;
}
