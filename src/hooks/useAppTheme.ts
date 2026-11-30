/**
 * 目前配色（跟隨系統深淺色）。
 */
import { useColorScheme } from 'react-native';

import { Colors, type ColorSchemeName, type ThemeColors } from '@/constants/theme';

export interface AppTheme {
  scheme: ColorSchemeName;
  isDark: boolean;
  colors: ThemeColors;
}

export function useAppTheme(): AppTheme {
  const scheme: ColorSchemeName = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { scheme, isDark: scheme === 'dark', colors: Colors[scheme] };
}
