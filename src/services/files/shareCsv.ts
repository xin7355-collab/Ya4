/**
 * 分享 CSV（匯入範本、有問題的列、CSV 匯出）。只給 iOS／Android 的管理畫面使用。
 *
 * - iOS：寫成暫存檔再用系統分享表單分享「檔案」（可以存到「檔案」App、傳 LINE、用 Numbers 打開）。
 *   開頭加 UTF-8 BOM：Excel 打開 CSV 時看到 BOM 才會用 UTF-8 讀，不然中文變亂碼（「CSV 匯入場地」讀檔時會拿掉 BOM）。
 *   只帶 url、不帶 title／message：同時帶文字時，有些 App 只收文字、把檔案丟掉。
 * - Android：React Native 的 Share 不能分享檔案，改成分享 CSV 文字（可以貼到記事本或傳訊息）。
 * - 暫存檔放 cache（手機空間不足時系統會清）。範本與有問題的列檔名固定、每次覆蓋；
 *   匯出的檔名有日期（存到「檔案」後看得出是哪一天的備份），同一天再匯出一次會覆蓋。
 */
import { File, Paths } from 'expo-file-system';
import { Platform, Share } from 'react-native';

import { ExportProblem, type ExportSink } from '@/lib/adminExport';

const UTF8_BOM = '﻿';

export async function shareCsv(fileName: string, csvText: string): Promise<void> {
  if (Platform.OS === 'ios') {
    const file = new File(Paths.cache, fileName);
    await file.write(UTF8_BOM + csvText);
    await Share.share({ url: file.uri });
    return;
  }
  await Share.share({ message: csvText });
}

/**
 * Android 分享文字的上限（字數）：分享內容要經過 Android 的跨程式傳遞，太大（約 1 MB）會直接失敗；
 * 一個中文字佔 2 bytes，留一半的空間。超過就停下來請他用 iPhone（iPhone 是存成檔案，沒有這個限制）。
 */
export const ANDROID_SHARE_MAX_CHARS = 200_000;

/** CSV 匯出：一頁一頁寫進去，匯出完成後分享（可以重複分享，不用重新讀） */
export interface CsvExportFile extends ExportSink {
  share(): Promise<void>;
}

export function createCsvExportFile(fileName: string): CsvExportFile {
  if (Platform.OS === 'ios') {
    // 一頁一頁接在檔案後面：整份資料不會同時留在記憶體
    const file = new File(Paths.cache, fileName);
    const write = async (content: string, append: boolean) => {
      try {
        await file.write(content, { append });
      } catch {
        throw new ExportProblem('writeFailed');
      }
    };
    return {
      begin: (text) => write(UTF8_BOM + text, false),
      append: (text) => write(text, true),
      share: async () => {
        await Share.share({ url: file.uri });
      },
    };
  }
  let content = '';
  const add = (text: string) => {
    if (content.length + text.length > ANDROID_SHARE_MAX_CHARS) {
      content = '';
      throw new ExportProblem('tooLargeForText');
    }
    content += text;
  };
  return {
    begin: async (text) => {
      content = '';
      add(text);
    },
    append: async (text) => {
      add(text);
    },
    share: async () => {
      await Share.share({ message: content });
    },
  };
}
