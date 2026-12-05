/**
 * 選一個 CSV 檔並讀成文字（CSV 匯入，APP_SPEC §4.10 第 7 項）。只給 iOS／Android 的管理畫面使用。
 *
 * - 選檔器接受所有檔案：iPhone 的「檔案」App 對 CSV 的類型判斷不一定準（Numbers 匯出的、從 LINE 存的常被當成
 *   別的類型），限制類型反而選不到；選錯的（壓縮檔、Excel 活頁簿、Numbers、Big5、亂碼）由 decodeCsvBytes 說明怎麼改
 * - 先看檔案大小，超過 2 MB 不讀（不把大檔整個讀進記憶體，CLAUDE.md 低記憶體原則）；
 *   大小是 0 可能是讀不到（expo-file-system 讀不到也回 0），讀完再由 decodeCsvBytes 檢查
 * - 不刪選到的檔案：iOS 給的是暫存複本（系統會清），Android 可能就是原本的檔案
 * - 選檔器的錯誤（例如已經開著一個）在 expo-file-system 裡也算「取消」：畫面不跳錯誤，選檔按鈕在選檔時要停用
 */
import { File } from 'expo-file-system';

import { csvSizeProblem, CSV_FILE_MESSAGES, decodeCsvBytes } from '@/lib/csvFile';

export type PickedCsv =
  | { status: 'canceled' }
  | { status: 'ok'; fileName: string | null; text: string }
  | { status: 'problem'; message: string };

export const CSV_READ_FAILED_MESSAGE =
  '讀不到這個檔案。如果檔案在雲端硬碟（iCloud、Google 雲端硬碟），請先在「檔案」App 打開一次讓它下載到手機，再選一次。';

export async function pickCsvFile(): Promise<PickedCsv> {
  const picked = await File.pickFileAsync({ mimeTypes: ['*/*'] });
  if (picked.canceled) return { status: 'canceled' };
  const file = picked.result;
  const sizeProblem = file.size > 0 ? csvSizeProblem(file.size) : null;
  if (sizeProblem) return { status: 'problem', message: CSV_FILE_MESSAGES[sizeProblem] };
  let bytes: Uint8Array;
  try {
    bytes = await file.bytes();
  } catch {
    return { status: 'problem', message: CSV_READ_FAILED_MESSAGE };
  }
  const decoded = decodeCsvBytes(bytes);
  if (!decoded.ok) return { status: 'problem', message: decoded.message };
  return { status: 'ok', fileName: file.name || null, text: decoded.text };
}
