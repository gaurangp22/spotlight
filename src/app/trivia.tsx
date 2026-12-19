import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import Animated, { FadeInDown, FadeInRight, ZoomIn } from 'react-native-reanimated';
import { api, ApiError } from '../lib/api';
import { shareLink } from '../lib/links';
import { useApp } from '../store/AppContext';
import { Loading, Screen } from '../ui/components';
import { useTask } from '../ui/forms';
import { haptic } from '../ui/haptics';
import { Artwork, Button, Card, EmptyState, Ionicons, T, Tap } from '../ui/primitives';
import { useRemote } from '../ui/remote';
import { radius, space, useTheme } from '../ui/theme';

type Question = { title: string; choices: string[]; correct: number; artwork: string };
type Round = { day: number; questions: Question[]; picks: number[] | null };

function Quiz({ round, reload }: { round: Round; reload: () => void }) {
  const { c } = useTheme();
  const { user, refresh, setNotice } = useApp();
  const { busy, run } = useTask();
  const [result, setResult] = useState<Round | null>(round.picks ? round : null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [selected, select] = useState<number>();
  const current = round.questions[answers.length];

  const advance = async () => {
    if (selected === undefined) return;
    const picks = [...answers, selected];
    if (picks.length < round.questions.length) {
      setAnswers(picks);
      select(undefined);
      return;
    }
    try {
      const saved = await api<Round>('/trivia', { method: 'POST', body: { day: round.day, picks } });
      setResult(saved);
      haptic.success();
      if (user) void refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) reload();
      throw error;
    }
  };

  if (result?.picks) {
    const score = result.questions.filter((q, i) => q.correct === result.picks?.[i]).length;
    return <Screen back title="Daily trivia" large footer={<Button label="Explore challenges" onPress={() => router.replace({ pathname: '/(tabs)/discover', params: { section: 'challenges' } })} />}>
      <Animated.View entering={ZoomIn.duration(300)} style={{ backgroundColor: '#151517', padding: space.xl, borderRadius: radius.lg, marginBottom: space.lg, gap: 6 }}>
        <T v="display" style={{ color: '#C6FF3D' }}>{score}/5</T>
        <T v="title2" tone="white">{score === 5 ? 'Perfect round!' : 'That’s a wrap.'}</T>
        <T v="subhead" style={{ color: '#D9D9DB' }}>{!user ? 'Guest round · Sign in before playing to earn profile badges.' : score === 5 ? 'You earned a perfect-round badge on your profile.' : 'A fresh set of songs arrives at midnight UTC.'}</T>
        <Button label="Challenge friends" icon="share-outline" size="md" style={{ marginTop: 10 }} disabled={busy} onPress={() => void run(async () => {
          const marks = result.questions.map((q, i) => q.correct === result.picks?.[i] ? '🟩' : '⬜').join('');
          const base = process.env.EXPO_PUBLIC_WEB_URL?.replace(/\/$/, '') || (Platform.OS === 'web' ? window.location.origin : 'riffs:/');
          const date = new Date(result.day * 86400000).toISOString().slice(0, 10);
          const message = 'Riffs trivia · ' + date + '\n' + marks + '  ' + score + '/5\nHow many artists can you name?';
          if (await shareLink(message, base + '/trivia') === 'copied') setNotice('Challenge copied.');
        })} />
      </Animated.View>
      {result.questions.map((q, i) => {
        const guess = result.picks![i];
        return <Animated.View key={q.title} entering={FadeInDown.delay(60 * i).duration(260)}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 }}>
            <Artwork item={{ kind: 'song', id: 'trivia-' + i, title: q.title, artist: q.choices[q.correct], artwork: q.artwork }} size={50} />
            <View style={{ flex: 1 }}>
              <T weight="bold" v="callout">{q.title}</T>
              <T v="subhead">{q.choices[q.correct]}</T>
              {guess !== q.correct && <T v="footnote" tone="secondary">You chose {q.choices[guess]}</T>}
            </View>
            <Ionicons name={guess === q.correct ? 'checkmark-circle' : 'close-circle-outline'} color={guess === q.correct ? c.accent : c.secondary} size={22} />
          </Card>
        </Animated.View>;
      })}
    </Screen>;
  }

  return <Screen back title="Daily trivia" large footer={<Button disabled={selected === undefined} loading={busy}
    label={answers.length === 4 ? 'See my score' : 'Next song'} iconRight="arrow-forward" onPress={() => void run(advance)} />}>
    <View style={{ flexDirection: 'row', gap: 6, marginBottom: 16 }}>{round.questions.map((q, i) =>
      <View key={q.title} style={{ flex: 1, backgroundColor: i <= answers.length ? c.accentFill : c.fillStrong, height: 6, borderRadius: 4 }} />)}</View>
    <Animated.View entering={FadeInRight.duration(225)} key={answers.length}>
      <View style={{ backgroundColor: '#151517', padding: 22, borderRadius: radius.lg, gap: 12, marginBottom: 16 }}>
        <T v="headline" style={{ color: '#C6FF3D' }}>Song {answers.length + 1} of 5</T>
        <T accessibilityLiveRegion="polite" tone="white" v="title1">Who performs “{current.title}”?</T>
      </View>
      {current.choices.map((name, i) => <Tap key={name} disabled={busy} accessibilityRole="radio" accessibilityState={{ checked: selected === i }}
        onPress={() => select(i)} style={{ flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: radius.md, gap: 12,
          backgroundColor: selected === i ? c.accentFill : c.surface, marginBottom: 10 }}>
        <T v="headline" tone={selected === i ? 'onAccent' : 'primary'} style={{ flex: 1 }}>{name}</T>
        <Ionicons name={selected === i ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={selected === i ? c.onAccent : c.secondary} />
      </Tap>)}
    </Animated.View>
    <T v="footnote" tone="secondary">{user ? 'One scored round per day. Get all five right for a profile badge.' : 'Guest practice · Sign in before playing to earn a badge.'}</T>
  </Screen>;
}

export default function Trivia() {
  const { user } = useApp();
  const { data, error, loading, reload } = useRemote<Round>('/trivia');
  if (!loading && data && !error) return <Quiz key={(user?.id || 'guest') + data.day} round={data} reload={reload} />;
  return <Screen back title="Daily trivia">{loading ? <Loading label="Choosing songs…" /> :
    <EmptyState icon="headset-outline" title="Trivia unavailable" text={error} action={<Button label="Try again" onPress={reload} />} />}</Screen>;
}
