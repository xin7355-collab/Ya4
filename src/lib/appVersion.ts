/**
 * App 版本的顯示文字（「我的」最底部與「關於」頁共用，APP_SPEC §4.9）。
 * 版本號來自 app.json（expo-constants 的 expoConfig.version）；讀不到時顯示「—」，不顯示「undefined」。
 * 「（P1）」標出目前的階段：攤販回報問題時，看截圖就知道是哪一版的功能範圍。
 */
export function appVersionLabel(version: string | null | undefined): string {
  const v = version?.trim();
  return `攤販人生 ${v ? v : '—'}（P1）`;
}
