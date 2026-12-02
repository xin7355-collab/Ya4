/**
 * LargeSecureStore：加解密往返、密文不含明文、每次換金鑰、壞資料當成沒登入並清掉。
 */
import { beforeEach, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

import { largeSecureStore } from '@/services/auth/largeSecureStore';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 4, // 測試只需要「有傳這個常數」；實際值由原生模組決定
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});
jest.mock('expo-crypto', () => ({
  // Node 的 Web Crypto（CI 用 Node 22）：測試也要用真的密碼學亂數，才測得出「每次換金鑰」
  getRandomBytes: (n: number) => globalThis.crypto.getRandomValues(new Uint8Array(n)),
}));

const keychain = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const KEY = 'sb-abcdefghijklmnopqrst-auth-token';
const SESSION = JSON.stringify({ access_token: 'eyJ.secret-access-token.sig', refresh_token: 'refresh-123', user: { id: 'u1' } });

beforeEach(async () => {
  keychain.clear();
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

it('寫入後讀得回原本的 session', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  expect(await largeSecureStore.getItem(KEY)).toBe(SESSION);
});

it('AsyncStorage 裡只有密文（有版本前綴、看不到 token）', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  const stored = (await AsyncStorage.getItem(KEY)) ?? '';
  expect(stored.startsWith('v1:')).toBe(true);
  expect(stored).not.toContain('secret-access-token');
  expect(stored).not.toContain('refresh-123');
});

it('金鑰放鑰匙圈：256 位元、不隨備份搬到別支手機', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  expect(keychain.get(KEY)).toMatch(/^[0-9a-f]{64}$/);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(KEY, expect.any(String), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
});

it('每次寫入都換新金鑰，同樣內容的密文也不同', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  const first = { key: keychain.get(KEY), data: await AsyncStorage.getItem(KEY) };
  await largeSecureStore.setItem(KEY, SESSION);
  expect(keychain.get(KEY)).not.toBe(first.key);
  expect(await AsyncStorage.getItem(KEY)).not.toBe(first.data);
  expect(await largeSecureStore.getItem(KEY)).toBe(SESSION);
});

it('SecureStore 不接受的字元會被換掉（key 一致即可讀回）', async () => {
  await largeSecureStore.setItem('weird key/with:chars', SESSION);
  expect([...keychain.keys()]).toEqual(['weird_key_with_chars']);
  expect(await largeSecureStore.getItem('weird key/with:chars')).toBe(SESSION);
});

it('沒有存過 → null', async () => {
  expect(await largeSecureStore.getItem(KEY)).toBeNull();
});

it('鑰匙圈的金鑰不見了 → 當成沒登入，並清掉密文', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  keychain.clear();
  expect(await largeSecureStore.getItem(KEY)).toBeNull();
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
});

it('密文被改過 → 當成沒登入，並清掉兩邊', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  const stored = (await AsyncStorage.getItem(KEY)) as string;
  const flipped = stored.slice(0, 3) + (stored[3] === '0' ? '1' : '0') + stored.slice(4);
  await AsyncStorage.setItem(KEY, flipped);
  expect(await largeSecureStore.getItem(KEY)).toBeNull();
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
  expect(keychain.has(KEY)).toBe(false);
});

it('舊格式（沒有版本前綴的明文）→ 不採用，當成沒登入並清掉', async () => {
  await AsyncStorage.setItem(KEY, SESSION);
  keychain.set(KEY, 'ab'.repeat(32));
  expect(await largeSecureStore.getItem(KEY)).toBeNull();
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
});

it('removeItem 兩邊都清', async () => {
  await largeSecureStore.setItem(KEY, SESSION);
  await largeSecureStore.removeItem(KEY);
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
  expect(keychain.has(KEY)).toBe(false);
});
