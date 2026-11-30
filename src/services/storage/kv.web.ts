/**
 * 網頁版本機儲存：localStorage（與 kv.ts 同一介面）。
 * expo-sqlite 在網頁需要 wasm／SharedArrayBuffer，網頁版不打包它。
 * 快取（kvStorage）讀寫失敗就略過；收藏（favoritesStorage）讀寫失敗丟錯（ADV-01，見 favoritesCore.ts）。
 */
import { createWebFavorites, type FavoritesStorage } from './favoritesCore';
import { createWebStorageKv, type KeyValueStore } from './kvCore';

export type { KeyValueStore } from './kvCore';
export type { FavoritesStorage } from './favoritesCore';

export const KV_DATABASE_NAME = 'localStorage';

const getLocalStorage = () => (typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage);

export const kvStorage: KeyValueStore = createWebStorageKv(getLocalStorage);

export const favoritesStorage: FavoritesStorage = createWebFavorites(getLocalStorage);
