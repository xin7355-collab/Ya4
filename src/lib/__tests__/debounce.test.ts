/**
 * 尾端防抖（地圖停下 400ms 才回報範圍，APP_SPEC §4.3「地圖拖動時同時最多 1 個 bbox 請求」的第一關）。
 * 防的是：每停下一次就查一次（連續拖動、縮放時一秒好幾個 bbox 請求）、離開畫面後才回報範圍。
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { createTrailingDebounce } from '@/lib/debounce';

const MS = 400;

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('createTrailingDebounce', () => {
  it('連續停下 10 次、每次間隔都不到 400ms：只執行 1 次，用的是最後一次的參數', () => {
    const fn = jest.fn<(n: number) => void>();
    const d = createTrailingDebounce(fn, MS);
    for (let i = 1; i <= 10; i += 1) {
      d.call(i);
      jest.advanceTimersByTime(MS - 1);
    }
    expect(fn).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(10);
    jest.advanceTimersByTime(MS * 10);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('邊界：停下 399ms 還沒執行，滿 400ms 才執行', () => {
    const fn = jest.fn<(s: string) => void>();
    const d = createTrailingDebounce(fn, MS);
    d.call('a');
    jest.advanceTimersByTime(MS - 1);
    expect(fn).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledWith('a');
  });

  it('每次都停超過 400ms：每次都執行，順序不變', () => {
    const fn = jest.fn<(n: number) => void>();
    const d = createTrailingDebounce(fn, MS);
    for (const n of [1, 2, 3]) {
      d.call(n);
      jest.advanceTimersByTime(MS);
    }
    expect(fn.mock.calls).toEqual([[1], [2], [3]]);
  });

  it('cancel（離開畫面）：還沒執行的那次不再執行；之後再 call 照常計時', () => {
    const fn = jest.fn<(n: number) => void>();
    const d = createTrailingDebounce(fn, MS);
    d.call(1);
    jest.advanceTimersByTime(MS - 1);
    d.cancel();
    jest.advanceTimersByTime(MS * 5);
    expect(fn).not.toHaveBeenCalled();

    d.call(2);
    jest.advanceTimersByTime(MS);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(2);
  });

  it('沒有排程時 cancel 什麼都不做；已經執行過的不受影響', () => {
    const fn = jest.fn<() => void>();
    const d = createTrailingDebounce(fn, MS);
    d.cancel();
    d.call();
    jest.advanceTimersByTime(MS);
    d.cancel();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('多個參數照原樣傳過去', () => {
    const fn = jest.fn<(a: string, b: { x: number }) => void>();
    const d = createTrailingDebounce(fn, MS);
    const obj = { x: 1 };
    d.call('區域', obj);
    jest.advanceTimersByTime(MS);
    expect(fn).toHaveBeenCalledWith('區域', obj);
    expect(fn.mock.calls[0][1]).toBe(obj);
  });
});
