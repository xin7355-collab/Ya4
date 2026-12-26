/** 含數字的文字放大的規則（numberText.ts）：有沒有數字決定要不要套上限；放大後多寬決定要不要換行 */
import { createElement } from 'react';
import { describe, expect, it } from '@jest/globals';

import { FontScaleCap } from '@/constants/fontScale';

import { hasDigits, scaledNumberWidth } from '../numberText';

describe('hasDigits', () => {
  it('日期、金額、時間、件數：有', () => {
    for (const t of ['2026/12/28', 'NT$4,500–6,000／月', '週一 06:00–12:00', '共 3 個場地']) expect(hasDigits(t)).toBe(true);
    expect(hasDigits(118)).toBe(true);
    expect(hasDigits(0)).toBe(true);
  });

  it('同一個位置換成沒有數字的說明：沒有', () => {
    for (const t of ['尚未確認', '營業日、營業時間還沒有資料', '尚無攤位費資料', '臺北市', '']) expect(hasDigits(t)).toBe(false);
  });

  it('JSX 拆成好幾段（「共 {n} 個」）：其中一段有就算', () => {
    expect(hasDigits(['來源：', '臺北市市場處', '・確認日期 2026/12/28'])).toBe(true);
    expect(hasDigits(['共 ', 12, ' 個'])).toBe(true);
    expect(hasDigits(['來源：', '未提供', '', null, false, undefined])).toBe(false);
    expect(hasDigits(['來源：', ['未提供', ['2026/12/28']]])).toBe(true);
  });

  it('沒有內容：沒有；看不到裡面的子元素：當作有（寧可套上限，也不要從數字中間換行）', () => {
    for (const t of [null, undefined, false, true]) expect(hasDigits(t)).toBe(false);
    expect(hasDigits(createElement('b', null, '臺北市'))).toBe(true);
  });
});

describe('scaledNumberWidth', () => {
  it('跟著字級放大，到上限為止：再大字也不會變寬，不必提早換行', () => {
    expect(scaledNumberWidth(100, 1)).toBe(100);
    expect(scaledNumberWidth(100, 1.353)).toBeCloseTo(135.3);
    expect(scaledNumberWidth(100, FontScaleCap.number)).toBe(100 * FontScaleCap.number);
    expect(scaledNumberWidth(100, 3.571)).toBe(100 * FontScaleCap.number);
  });

  it('字調小時跟著變窄：放得下就並排', () => {
    expect(scaledNumberWidth(100, 0.823)).toBeCloseTo(82.3);
  });
});
