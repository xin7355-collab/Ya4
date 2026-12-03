/**
 * 全形轉半形：一般情況用 NFKC；執行環境的 normalize 壞掉時，退路仍能處理全形英數、標點與全形空白。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { toHalfWidth } from '@/lib/halfWidth';

describe('toHalfWidth', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('全形數字、冒號、錢號、百分比、空白轉半形', () => {
    expect(toHalfWidth('１７：３０')).toBe('17:30');
    expect(toHalfWidth('ＮＴ＄３，０００')).toBe('NT$3,000');
    expect(toHalfWidth('５％')).toBe('5%');
    expect(toHalfWidth('臺中　第二市場')).toBe('臺中 第二市場');
  });

  it('中文字不變', () => {
    expect(toHalfWidth('攤位租金')).toBe('攤位租金');
  });

  it('normalize 不能用時走退路，結果一樣', () => {
    jest.spyOn(String.prototype, 'normalize').mockImplementation(() => {
      throw new RangeError('not supported');
    });
    expect(toHalfWidth('１７：３０')).toBe('17:30');
    expect(toHalfWidth('ＮＴ＄３，０００')).toBe('NT$3,000');
    expect(toHalfWidth('臺中　第二市場')).toBe('臺中 第二市場');
  });
});
