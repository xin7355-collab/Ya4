/**
 * 分享 CSV（匯入範本、有問題的列）。只給 iOS／Android 的管理畫面使用。
 *
 * - iOS：寫成暫存檔再用系統分享表單分享「檔案」（可以存到「檔案」App、傳 LINE、用 Numbers 打開）。
 *   開頭加 UTF-8 BOM：Excel 打開 CSV 時看到 BOM 才會用 UTF-8 讀，不然中文變亂碼。
 *   只帶 url、不帶 title／message：同時帶文字時，有些 App 只收文字、把檔案丟掉。
 * - Android：React Native 的 Share 不能分享檔案，改成分享 CSV 文字（可以貼到記事本或傳訊息）。
 * - 暫存檔放 cache（手機空間不足時系統會清），檔名固定、每次覆蓋，不會越積越多。
 */
import { File, Paths } from 'expo-file-system';
import { Platform, Share } from 'react-native';

const UTF8_BOM = '\uFEFF';

export async function shareCsv(fileName: string, csvText: string): Promise<void> {
  if (Platform.OS === 'ios') {
    const file = new File(Paths.cache, fileName);
    await file.write(UTF8_BOM + csvText);
    await Share.share({ url: file.uri });
    return;
  }
  await Share.share({ message: csvText });
}
