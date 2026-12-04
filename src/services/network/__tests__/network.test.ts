/**
 * 連線狀態接到 TanStack Query 的 onlineManager（ADR-0016）。
 * expo-network 換成手動控制的假模組：測試決定目前狀態，事件由 emit 送出。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { onlineManager } from '@tanstack/react-query';
import { AccessibilityInfo, Platform } from 'react-native';

import { createConnectivity, type NetworkStateLike } from '@/lib/connectivity';
import {
  OFFLINE_ANNOUNCEMENT,
  ONLINE_ANNOUNCEMENT,
  announceConnectivity,
  bindOnlineManager,
  connectivity,
  startNetworkMonitoring,
} from '@/services/network';

// jest.mock 會被提到檔案最上面；factory 只能用 mock 開頭的變數，而且要等真的被呼叫時才讀（模組載入時不讀）
const mockExpoNetwork = {
  state: { isConnected: true, isInternetReachable: true } as NetworkStateLike,
  listeners: new Set<(s: NetworkStateLike) => void>(),
  subscribeCalls: 0,
  emit(state: NetworkStateLike) {
    this.state = state;
    for (const l of [...this.listeners]) l(state);
  },
};

jest.mock('expo-network', () => ({
  getNetworkStateAsync: async () => mockExpoNetwork.state,
  addNetworkStateListener: (listener: (s: NetworkStateLike) => void) => {
    mockExpoNetwork.subscribeCalls += 1;
    mockExpoNetwork.listeners.add(listener);
    return { remove: () => mockExpoNetwork.listeners.delete(listener) };
  },
}));

const OFFLINE: NetworkStateLike = { isConnected: false, isInternetReachable: false };
const ONLINE: NetworkStateLike = { isConnected: true, isInternetReachable: true };

/** 測試自己控制的連線來源（不碰模組層級的 connectivity） */
function manualSource() {
  let listener: ((s: NetworkStateLike) => void) | null = null;
  const source = createConnectivity({
    getState: async () => null,
    subscribe: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  });
  return { source, emit: (s: NetworkStateLike) => listener?.(s) };
}

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('bindOnlineManager', () => {
  it('開始監聽、先同步目前狀態，之後每次改變都交給 setOnline', () => {
    const { source, emit } = manualSource();
    const calls: boolean[] = [];
    let cleanup: (() => void) | undefined;
    bindOnlineManager(
      {
        setEventListener: (setup) => {
          cleanup = setup((online) => calls.push(online)) ?? undefined;
        },
      },
      source,
    );
    expect(calls).toEqual([true]);
    emit(OFFLINE);
    emit(OFFLINE); // 沒變不通知
    emit(ONLINE);
    expect(calls).toEqual([true, false, true]);
    // onlineManager 換掉監聽或沒人訂閱時會呼叫 cleanup：之後的改變不再送
    cleanup?.();
    emit(OFFLINE);
    expect(calls).toEqual([true, false, true]);
  });

  it('接上真的 onlineManager：離線時 isOnline() 是 false，恢復後是 true', () => {
    const { source, emit } = manualSource();
    bindOnlineManager(onlineManager, source);
    expect(onlineManager.isOnline()).toBe(true);
    emit(OFFLINE);
    expect(onlineManager.isOnline()).toBe(false);
    emit(ONLINE);
    expect(onlineManager.isOnline()).toBe(true);
  });
});

describe('announceConnectivity（VoiceOver 唸出連線狀態）', () => {
  it('每改變一次唸一次；重複的事件不唸', () => {
    const { source, emit } = manualSource();
    source.start();
    const said: string[] = [];
    const stop = announceConnectivity(source, (t) => said.push(t));
    emit(OFFLINE);
    emit(OFFLINE);
    emit(ONLINE);
    expect(said).toEqual([OFFLINE_ANNOUNCEMENT, ONLINE_ANNOUNCEMENT]);
    expect([OFFLINE_ANNOUNCEMENT, ONLINE_ANNOUNCEMENT]).toEqual(['目前離線', '已恢復連線']);
    stop();
    emit(OFFLINE);
    expect(said).toHaveLength(2);
  });
});

describe('startNetworkMonitoring（App 啟動時呼叫）', () => {
  beforeEach(() => {
    mockExpoNetwork.state = ONLINE;
  });

  it('接上 expo-network：系統說離線 → onlineManager 離線；重複呼叫只訂閱一次；iOS 唸一次', async () => {
    expect(Platform.OS).toBe('ios'); // jest-expo 預設 iOS
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);

    startNetworkMonitoring();
    startNetworkMonitoring();
    await flush();
    expect(mockExpoNetwork.subscribeCalls).toBe(1);
    expect(onlineManager.isOnline()).toBe(true);
    expect(connectivity.isOnline()).toBe(true);

    mockExpoNetwork.emit(OFFLINE);
    expect(onlineManager.isOnline()).toBe(false);
    expect(announce).toHaveBeenLastCalledWith(OFFLINE_ANNOUNCEMENT);

    mockExpoNetwork.emit(ONLINE);
    expect(onlineManager.isOnline()).toBe(true);
    expect(announce).toHaveBeenLastCalledWith(ONLINE_ANNOUNCEMENT);
    expect(announce).toHaveBeenCalledTimes(2);

    // 「重試」按鈕：重查一次（系統事件還沒來時，以查到的為準）
    mockExpoNetwork.state = OFFLINE;
    expect(await connectivity.refresh()).toBe(false);
    expect(onlineManager.isOnline()).toBe(false);
    announce.mockRestore();
  });
});
