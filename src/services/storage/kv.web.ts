/**
 * 網頁版本機 key-value 儲存：localStorage（與 kv.ts 同一介面）。
 * expo-sqlite 在網頁需要 wasm／SharedArrayBuffer，網頁版不打包它。
 */
import { createWebStorageKv, type KeyValueStore } from './kvCore';

export type { KeyValueStore } from './kvCore';

export const KV_DATABASE_NAME = 'localStorage';

export const kvStorage: KeyValueStore = createWebStorageKv(() =>
  typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage,
);
