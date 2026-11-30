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
 *
 * 網頁預覽的子路徑（GitHub Pages 專案頁 https://<帳號>.github.io/Ya4/）：
 * - 只有 `.github/workflows/pages.yml` 會設定 `EXPO_BASE_URL=/Ya4`，寫入 `experiments.baseUrl`，
 *   讓打包出的 JS／圖片網址與 Expo Router 路由都加上 `/Ya4` 前綴。
 * - 本機開發、Expo Go、CI 的 web 打包都不設定，行為與原本完全相同。
 */
import type { ConfigContext, ExpoConfig } from 'expo/config';

/** 只接受 `/片段` 或 `/片段/片段`（英數、`.`、`_`、`-`），不接受結尾斜線、`..`、網址或空白。 */
const BASE_URL_PATTERN = /^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

function readBaseUrl(): string | undefined {
  const raw = process.env.EXPO_BASE_URL?.trim();
  if (!raw) return undefined;
  if (!BASE_URL_PATTERN.test(raw) || raw.includes('..')) {
    throw new Error(`EXPO_BASE_URL 格式錯誤：「${raw}」。請用 /Ya4 這種以斜線開頭、結尾不加斜線的路徑。`);
  }
  return raw;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  let base = config as ExpoConfig;

  const baseUrl = readBaseUrl();
  if (baseUrl) {
    base = { ...base, experiments: { ...base.experiments, baseUrl } };
  }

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
