/**
 * 含數字的文字（日期、金額、時間）放大的規則：最多 FontScaleCap.number 倍，不然會從數字中間換行（DESIGN §3.1）。
 */
import type { ReactNode } from 'react';

import { FontScaleCap } from '@/constants/fontScale';

/**
 * 一段文字裡有沒有數字（AppText 的 `tabular` 用）：有數字的才套上限。
 * 同一個位置有時候是「2026/12/28 確認」、有時候是「尚未確認」：沒有數字就不會從數字中間換行，照樣完整放大。
 * 子元素不是純文字（例：巢狀的 <AppText>）時看不到裡面，當作有。
 */
export function hasDigits(children: ReactNode): boolean {
  if (children === null || children === undefined || typeof children === 'boolean') return false;
  if (typeof children === 'string') return /\d/.test(children);
  if (Array.isArray(children)) return children.some(hasDigits);
  return true;
}

/**
 * 含數字的文字放大後要多寬：排在欄名、類型旁邊的日期與時間，用這個當最小寬度，放不下就換到下一行。
 * @param width 一般字級（1 倍）時的寬度（pt）
 */
export function scaledNumberWidth(width: number, fontScale: number): number {
  return width * Math.min(fontScale, FontScaleCap.number);
}
