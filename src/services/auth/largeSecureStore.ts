/**
 * 管理員登入 session 的加密儲存（ADR-0004「LargeSecureStore」，Supabase 官方 React Native 範例的做法）。
 *
 * 為什麼這樣做：
 * - session（access token＋refresh token＋使用者資料）常超過 2 KB，expo-secure-store 單值放不下；
 *   所以只把「這次加密用的 AES 金鑰」放 iPhone 鑰匙圈（SecureStore），加密後的 session 放 AsyncStorage。
 * - 每次寫入都產生全新的 256 位元金鑰（expo-crypto 密碼學亂數），CTR 計數器固定從 1 開始也不會重複使用同一組金鑰串流。
 * - 鑰匙圈用 AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY：開機解鎖過一次後背景也能更新 token；不會隨 iCloud 備份還原到別支手機。
 * - 讀不回來（金鑰不見、內容損壞、格式不對）一律當成「沒有登入」並清掉殘留，不讓 App 因為壞資料當掉；
 *   代價只是要重新登入一次。
 * - **不可**把 session 明文存進 AsyncStorage 或快取用的 SQLite（ADR-0004、ADR-0006）。
 * 只在 iOS／Android 使用；網頁版不顯示管理員登入、不保存 session（ADR-0003）。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as aesjs from 'aes-js';
import { getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const KEYCHAIN: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
/** 加密後內容的前綴：格式日後要改時，舊資料可以被認出來並安全地丟掉 */
const FORMAT = 'v1:';

/** SecureStore 的 key 只允許英數、「.」「-」「_」；Supabase 的 storage key（sb-<ref>-auth-token）本來就符合，這裡再保險一次 */
function keychainKey(key: string): string {
  return key.replace(/[^\w.-]/g, '_');
}

export const largeSecureStore = {
  async getItem(key: string): Promise<string | null> {
    const stored = await AsyncStorage.getItem(key);
    if (!stored) return null;
    try {
      const hexKey = await SecureStore.getItemAsync(keychainKey(key), KEYCHAIN);
      if (!hexKey || !stored.startsWith(FORMAT)) throw new Error('missing key or unknown format');
      const cipher = new aesjs.ModeOfOperation.ctr(aesjs.utils.hex.toBytes(hexKey), new aesjs.Counter(1));
      const plain = aesjs.utils.utf8.fromBytes(cipher.decrypt(aesjs.utils.hex.toBytes(stored.slice(FORMAT.length))));
      // 金鑰對不上時解出來會是亂碼；session 一定是 JSON，不是就當成壞資料
      JSON.parse(plain);
      return plain;
    } catch {
      await this.removeItem(key);
      return null;
    }
  },

  async setItem(key: string, value: string): Promise<void> {
    const encryptionKey = getRandomBytes(32);
    const cipher = new aesjs.ModeOfOperation.ctr(encryptionKey, new aesjs.Counter(1));
    const encrypted = cipher.encrypt(aesjs.utils.utf8.toBytes(value));
    // 兩個寫入不是原子操作：中途失敗時金鑰與密文會對不上，getItem 會當成「沒有登入」並清掉，只要重新登入，不會當掉
    await SecureStore.setItemAsync(keychainKey(key), aesjs.utils.hex.fromBytes(encryptionKey), KEYCHAIN);
    await AsyncStorage.setItem(key, FORMAT + aesjs.utils.hex.fromBytes(encrypted));
  },

  async removeItem(key: string): Promise<void> {
    await AsyncStorage.removeItem(key);
    await SecureStore.deleteItemAsync(keychainKey(key), KEYCHAIN);
  },
};
