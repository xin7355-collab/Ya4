import { describe, expect, it } from '@jest/globals';

import { appVersionLabel } from '@/lib/appVersion';

describe('appVersionLabel', () => {
  it('有版本號：「攤販人生 1.0.0（P1）」', () => {
    expect(appVersionLabel('1.0.0')).toBe('攤販人生 1.0.0（P1）');
  });

  it.each([undefined, null, '', '   '])('讀不到版本號（%p）顯示「—」，不顯示 undefined 或空白', (v) => {
    expect(appVersionLabel(v)).toBe('攤販人生 —（P1）');
  });

  it('前後空白去掉', () => {
    expect(appVersionLabel(' 1.2.3 ')).toBe('攤販人生 1.2.3（P1）');
  });
});
