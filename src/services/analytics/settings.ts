/**
 * 「分享匿名使用統計」開關（ADR-0008 §4）：預設開啟；存在本機 kv 的 `vendorlife.analytics.enabled.v1`
 * （'0' = 關閉，其他或沒有 = 開啟）。只是一個偏好設定，不含個資。
 *
 * 預設開啟是否需要事前同意，待律師確認（個資法；ADR-0008 §4 待確認事項）。
 * 讀取完成前視為開啟，但追蹤器在讀取完成前不會送出任何東西（見 tracker.ts start()）。
 */
import type { KeyValueStore } from '@/services/storage/kvCore';

export const ANALYTICS_ENABLED_STORAGE_KEY = 'vendorlife.analytics.enabled.v1';

export interface AnalyticsSettings {
  readonly enabled: boolean;
  readonly loaded: boolean;
  load(): Promise<boolean>;
  set(enabled: boolean): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export function createAnalyticsSettings(kv: KeyValueStore): AnalyticsSettings {
  let enabled = true;
  let loaded = false;
  let loading: Promise<boolean> | null = null;
  /** 使用者在讀取完成前就切換了：以使用者的選擇為準，不被讀到的舊值蓋掉 */
  let touched = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  return {
    get enabled() {
      return enabled;
    },
    get loaded() {
      return loaded;
    },
    load() {
      if (loaded) return Promise.resolve(enabled);
      if (!loading) {
        loading = kv.getItem(ANALYTICS_ENABLED_STORAGE_KEY).then((raw) => {
          if (!touched) enabled = raw !== '0';
          loaded = true;
          notify();
          return enabled;
        });
      }
      return loading;
    },
    async set(value) {
      touched = true;
      enabled = value;
      notify();
      await kv.setItem(ANALYTICS_ENABLED_STORAGE_KEY, value ? '1' : '0');
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
