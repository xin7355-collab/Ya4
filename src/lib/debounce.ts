/**
 * 尾端防抖（給事件回呼用；「值」的防抖用 src/hooks/useDebouncedValue）。
 *
 * 地圖每停下一次就觸發一次 onRegionChangeComplete：連續拖動、縮放時，只在最後一次停下 ms 毫秒後才回報範圍
 * （ADR-0006 §5：地圖 400ms）。再加上查詢鍵一換就取消舊請求、repository 的 bbox 只保留最新一個，
 * 拖動地圖時同時最多只有 1 個 bbox 請求（APP_SPEC §4.3）。
 *
 * cancel()：畫面卸載時取消還沒送出的那一次，避免離開畫面後才更新狀態、多發一個請求。
 */
export interface TrailingDebounce<A extends unknown[]> {
  /** 重新計時；停下 ms 毫秒後用「最後一次」的參數執行 */
  call: (...args: A) => void;
  /** 取消還沒執行的那一次（沒有排程時什麼都不做） */
  cancel: () => void;
}

export function createTrailingDebounce<A extends unknown[]>(
  fn: (...args: A) => void,
  ms: number,
): TrailingDebounce<A> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    call: (...args: A) => {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, ms);
    },
    cancel,
  };
}
