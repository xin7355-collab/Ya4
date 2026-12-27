/**
 * 把一段文字交給手機的分享表單（LINE、訊息、拷貝…）。文字由 src/lib/shareText.ts 產生。
 *
 * - iPhone／Android：React Native 的 Share。關掉表單、沒有選 App 都不算錯，不用說什麼（iOS 也分不出有沒有真的送出去）。
 * - 網頁版：瀏覽器有分享功能（navigator.share）就用；沒有（多數電腦瀏覽器）或被擋下時改成拷貝到剪貼簿。
 *   那時畫面不會跳出任何東西，一定要說「已拷貝」，不然看起來像按了沒反應。
 */
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';

export const SHARE_COPIED_NOTE = '已拷貝，可以貼到 LINE 或其他地方。';
export const SHARE_FAILED_NOTE = '分享和拷貝都沒有成功，請再按一次；還是不行的話，可以先截圖。';

/** 回傳要顯示在按鈕旁邊的話；分享表單打開過就不用說（null） */
export async function shareText(message: string): Promise<string | null> {
  try {
    await Share.share({ message });
    return null;
  } catch (error) {
    // 網頁版：使用者自己關掉分享表單也會丟錯（AbortError），不是壞掉
    if ((error as { name?: unknown } | null)?.name === 'AbortError') return null;
  }
  try {
    return (await Clipboard.setStringAsync(message)) ? SHARE_COPIED_NOTE : SHARE_FAILED_NOTE;
  } catch {
    return SHARE_FAILED_NOTE;
  }
}
