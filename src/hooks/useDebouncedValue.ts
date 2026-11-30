import { useEffect, useState } from 'react';

/** 值停止變動 delayMs 毫秒後才更新（搜尋 350ms、地圖 400ms，ADR-0006 §5） */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}
