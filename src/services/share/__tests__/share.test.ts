/**
 * 把文字交給手機的分享表單（src/services/share）：打開過就不用說什麼；沒有分享功能、被擋下時改成拷貝，並說「已拷貝」。
 * 真的瀏覽器裡按一次：e2e `share.spec.ts`。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';

import { SHARE_COPIED_NOTE, SHARE_FAILED_NOTE, shareText } from '@/services/share';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));

const share = jest.spyOn(Share, 'share');
const copy = jest.mocked(Clipboard.setStringAsync);
const MESSAGE = '水源市場（臺北市中正區）\nhttps://example.com/notice';

function abortError(): Error {
  const error = new Error('Share canceled');
  error.name = 'AbortError';
  return error;
}

describe('shareText', () => {
  beforeEach(() => {
    share.mockReset();
    copy.mockReset();
    copy.mockResolvedValue(true);
  });

  it('分享表單打開了：整段文字原樣交出去，不用說什麼，也不動剪貼簿', async () => {
    share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    expect(await shareText(MESSAGE)).toBeNull();
    expect(share.mock.calls).toEqual([[{ message: MESSAGE }]]);
    expect(copy).not.toHaveBeenCalled();
  });

  it('自己關掉分享表單不算錯：iPhone 照樣回來、網頁版丟 AbortError，都不拷貝、不說話', async () => {
    share.mockResolvedValueOnce({ action: Share.dismissedAction, activityType: undefined });
    expect(await shareText(MESSAGE)).toBeNull();
    share.mockRejectedValueOnce(abortError());
    expect(await shareText(MESSAGE)).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  });

  it('瀏覽器沒有分享功能、或被擋下：拷貝到剪貼簿，並說已拷貝', async () => {
    const blocked = new Error('Must be handling a user gesture');
    blocked.name = 'NotAllowedError';
    for (const error of [new Error('Share is not supported in this browser'), blocked, null]) {
      share.mockRejectedValueOnce(error);
      expect(await shareText(MESSAGE)).toBe(SHARE_COPIED_NOTE);
      expect(copy).toHaveBeenLastCalledWith(MESSAGE);
    }
  });

  it('連拷貝都不行（回 false 或丟錯）：照實說沒有成功，不說已拷貝', async () => {
    share.mockRejectedValue(new Error('Share is not supported in this browser'));
    copy.mockResolvedValueOnce(false);
    expect(await shareText(MESSAGE)).toBe(SHARE_FAILED_NOTE);
    copy.mockRejectedValueOnce(new Error('denied'));
    expect(await shareText(MESSAGE)).toBe(SHARE_FAILED_NOTE);
  });
});
