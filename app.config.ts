/**
 * 動態 App 設定：以 app.json 為主（{ config } 就是 app.json 的 expo 區塊），這裡只做「建置時注入」。
 *
 * Android Google Maps SDK key（ADR-0001、CLAUDE.md §6）：
 * - 這是本專案**唯一允許出現在客戶端的 key**（Google 設計上就是內嵌在 App 裡的 key）。
 * - 必須在 Google Cloud Console 限制：Android 應用程式（package name `tw.vendorlife.app`＋簽章 SHA-1），
 *   API 只開「Maps SDK for Android」，其他 API 一律不開。
 * - 只透過 EAS 環境變數 `GOOGLE_MAPS_ANDROID_API_KEY` 提供（eas env:create … --visibility sensitive），
 *   **絕不**寫進 app.json、.env.example 或任何進版控的檔案。
 * - 未設定時不注入（iOS 用 Apple 地圖免 key；Expo Go／網頁不需要）。
 */
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const base = config as ExpoConfig;
  const googleMapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  if (!googleMapsKey) return base;
  return {
    ...base,
    android: {
      ...base.android,
      config: {
        ...base.android?.config,
        googleMaps: { apiKey: googleMapsKey },
      },
    },
  };
};
