import { useEffect, useRef, type RefObject } from 'react';

/** 用得到的只有這一個方法（FlashListRef 有） */
interface ScrollableList {
  scrollToTop: (params?: { animated?: boolean }) => void;
}

/**
 * 條件換了，清單就回到最上面：換條件＝另一份清單，停在上一份捲到的地方會漏看最前面的幾筆
 * （「只看招商中」最前面的是快截止的）。第一次畫出來、同一組條件重新整理、載入更多都不動。
 *
 * 一換條件就捲（清單暫時還是上一組的，頂端寫「更新中…」），不等新資料：等的話，資料晚回來時會把正在看的人往上拉。
 */
export function useScrollTopOnChange(listRef: RefObject<ScrollableList | null>, conditionKey: string): void {
  const last = useRef(conditionKey);
  useEffect(() => {
    if (last.current === conditionKey) return;
    last.current = conditionKey;
    listRef.current?.scrollToTop({ animated: false });
  }, [conditionKey, listRef]);
}
