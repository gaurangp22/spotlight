import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold, useFonts } from '@expo-google-fonts/inter';
import { DarkTheme, DefaultTheme, ErrorBoundaryProps, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '../store/AppContext';
import { usePushNotifications } from '../lib/push';
import { Toast } from '../ui/components';
import { PreviewProvider } from '../ui/preview';
import { Button, Ionicons, T } from '../ui/primitives';
import { AppThemeProvider, space, useTheme } from '../ui/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ duration: 250, fade: true });
function PushNavigation() { usePushNotifications(); return null; }

function RootShell() {
  const { c, dark } = useTheme();
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold });
  const fontsReady = fontsLoaded || !!fontError;
  useEffect(() => { SystemUI.setBackgroundColorAsync(c.bg).catch(() => {}); }, [c.bg]);

  const navTheme = useMemo(() => {
    const base = dark ? DarkTheme : DefaultTheme;
    return { ...base, colors: { ...base.colors, background: c.bg, card: c.bg, text: c.text, border: c.hairline, primary: c.accent } };
  }, [dark, c.bg, c.text, c.hairline, c.accent]);

  // Mount AppProvider immediately so SecureStore + AsyncStorage hydrate in parallel with font loading.
  return (
    <SafeAreaProvider>
      <ThemeProvider value={navTheme}>
        <AppProvider fontsReady={fontsReady}>
          <PushNavigation />
          <PreviewProvider>
            <StatusBar style={dark ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: 'slide_from_right', gestureEnabled: true }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="auth" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="share/[id]" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="battle" options={{ presentation: 'fullScreenModal', animation: 'fade_from_bottom', gestureEnabled: false }} />
              <Stack.Screen name="countdown" options={{ presentation: 'fullScreenModal', animation: 'fade_from_bottom', gestureEnabled: false }} />
              <Stack.Screen name="rate" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="album-rate" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="share/top" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
              <Stack.Screen name="video" options={{ presentation: 'fullScreenModal', animation: 'fade_from_bottom', gestureEnabled: false }} />
            </Stack>
            <Toast />
          </PreviewProvider>
        </AppProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default function RootLayout() {
  return (
    <AppThemeProvider>
      <RootShell />
    </AppThemeProvider>
  );
}

/** Last-resort recovery screen: a render error never leaves the user on a blank page. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const { c } = useTheme();
  return <View style={{ flex: 1, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.md }}>
    <Ionicons name="musical-note" size={40} color={c.accent} />
    <T v="title2" center>Something skipped a beat.</T>
    <T v="subhead" tone="secondary" center>Riffs hit an unexpected problem. Your drafts are saved on this device.</T>
    {__DEV__ && <T v="footnote" tone="tertiary" center>{error.message}</T>}
    <Button label="Try again" onPress={() => void retry()} inline style={{ marginTop: space.md }} />
  </View>;
}
