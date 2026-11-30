/**
 * 根 Stack＋Providers：GestureHandlerRootView、SafeAreaProvider、
 * PersistQueryClientProvider（SQLite kv，白名單查詢保留 7 天）、ThemeProvider（深淺色）。
 */
import { focusManager } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { AppState, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppTheme } from '@/hooks/useAppTheme';
import { createQueryClient, persistOptions } from '@/services/query/queryClient';

const queryClient = createQueryClient();

/** App 回到前景時讓 TanStack Query 視為 focus（重新整理過期資料） */
function useAppStateFocus() {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));
    return () => sub.remove();
  }, []);
}

export default function RootLayout() {
  const { colors, isDark } = useAppTheme();
  useAppStateFocus();

  const navTheme = useMemo<Theme>(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.tint,
        background: colors.background,
        card: colors.card,
        text: colors.text,
        border: colors.border,
        notification: colors.primary,
      },
    };
  }, [colors, isDark]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <PersistQueryClientProvider
          client={queryClient}
          persistOptions={persistOptions}>
          <ThemeProvider value={navTheme}>
            <StatusBar style={isDark ? 'light' : 'dark'} />
            <Stack
              screenOptions={{
                headerBackButtonDisplayMode: 'minimal',
                headerTintColor: colors.tint,
                headerTitleStyle: { fontSize: 17, fontWeight: '600', color: colors.text },
                headerStyle: { backgroundColor: colors.background },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: colors.background },
              }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false, title: '攤販人生' }} />
              <Stack.Screen name="county/[code]" options={{ title: '縣市' }} />
              <Stack.Screen name="district/[code]" options={{ title: '鄉鎮市區' }} />
              <Stack.Screen name="venue/[id]" options={{ title: '場地資訊' }} />
              <Stack.Screen name="search" options={{ presentation: 'modal', title: '搜尋' }} />
              <Stack.Screen name="about" options={{ title: '資料來源與授權' }} />
              <Stack.Screen name="event/[id]" options={{ title: '活動' }} />
              <Stack.Screen name="vendor/[id]" options={{ title: '攤商' }} />
            </Stack>
          </ThemeProvider>
        </PersistQueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
