/**
 * 系統字級倍率（iPhone「更大的文字」；1＝預設大小，最大的輔助字級約 3.6）。
 * 給「版面要跟著字級算」的地方用：分頁列高度、縣市標記的大小、「附近」按鈕放哪裡、欄名與內容並排或換行。
 * 文字放大、換行就夠的地方不需要：AppText 自己會放大，版面寫 flexWrap 就會跟著換行。
 *
 * 網頁版拿不到系統字級（react-native-web 的 fontScale 永遠是 1）。e2e 在頁面載入前放
 * `globalThis.__VENDORLIFE_FONT_SCALE_E2E__ = 3.571`，網頁版就照那個倍率算，iPhone 上才會出現的版面才驗得到
 * （e2e/support/fontScale.ts `installFontScale`）。沒放就是 1；iPhone 版不看這個變數。
 */
import { Platform, useWindowDimensions } from 'react-native';

export const FONT_SCALE_KEY = '__VENDORLIFE_FONT_SCALE_E2E__';

function emulatedFontScale(): number | null {
  if (Platform.OS !== 'web') return null;
  const value = (globalThis as Record<string, unknown>)[FONT_SCALE_KEY];
  return typeof value === 'number' && value > 0 ? value : null;
}

export function useFontScale(): number {
  const { fontScale } = useWindowDimensions();
  return emulatedFontScale() ?? fontScale;
}
