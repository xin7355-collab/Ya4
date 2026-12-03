/**
 * 選 CSV 檔與分享 CSV：用假的 expo-file-system 驗證大小先檢查、讀不到的說明、編碼問題的說明，
 * 以及 iOS 分享檔案（加 BOM、不帶文字）／Android 分享文字。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Platform, Share } from 'react-native';

import { CSV_FILE_MESSAGES, CSV_MAX_BYTES } from '@/lib/csvFile';
import { CSV_READ_FAILED_MESSAGE, pickCsvFile } from '@/services/files/csvPicker';
import { shareCsv } from '@/services/files/shareCsv';

interface FakeFile {
  name: string;
  size: number;
  uri: string;
  bytes: () => Promise<Uint8Array>;
}

const mockFs = {
  pickResult: { canceled: true, result: null } as { canceled: boolean; result: FakeFile | null },
  pickOptions: [] as unknown[],
  bytesCalls: 0,
  written: [] as { path: string; content: string }[],
};

jest.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    async write(content: string) {
      mockFs.written.push({ path: this.uri, content });
    }
    static async pickFileAsync(options: unknown) {
      mockFs.pickOptions.push(options);
      return mockFs.pickResult;
    }
  }
  return { File: MockFile, Paths: { cache: { uri: 'file:///cache' } } };
});

const enc = (s: string) => new TextEncoder().encode(s);

function picked(bytes: Uint8Array | Error, size: number = bytes instanceof Error ? 10 : bytes.length, name = '公有市場.csv') {
  mockFs.pickResult = {
    canceled: false,
    result: {
      name,
      size,
      uri: `file:///tmp/${name}`,
      bytes: () => {
        mockFs.bytesCalls += 1;
        return bytes instanceof Error ? Promise.reject(bytes) : Promise.resolve(bytes);
      },
    },
  };
}

beforeEach(() => {
  mockFs.pickResult = { canceled: true, result: null };
  mockFs.pickOptions = [];
  mockFs.bytesCalls = 0;
  mockFs.written = [];
});

describe('pickCsvFile', () => {
  it('接受所有檔案類型（iPhone 對 CSV 的類型判斷不準）；取消 → canceled', async () => {
    expect(await pickCsvFile()).toEqual({ status: 'canceled' });
    expect(mockFs.pickOptions).toEqual([{ mimeTypes: ['*/*'] }]);
  });

  it('UTF-8（含 BOM）→ 文字與檔名', async () => {
    picked(Uint8Array.from([0xef, 0xbb, 0xbf, ...enc('名稱,經度,緯度\r\n第二市場,120.6844,24.1477\r\n')]));
    expect(await pickCsvFile()).toEqual({
      status: 'ok',
      fileName: '公有市場.csv',
      text: '名稱,經度,緯度\r\n第二市場,120.6844,24.1477\r\n',
    });
  });

  it('超過 2 MB：不讀內容就擋下（不把大檔讀進記憶體）', async () => {
    picked(enc('x'), CSV_MAX_BYTES + 1);
    expect(await pickCsvFile()).toEqual({ status: 'problem', message: CSV_FILE_MESSAGES.tooLarge });
    expect(mockFs.bytesCalls).toBe(0);
  });

  it('大小是 0（可能是讀不到）→ 還是讀讀看；真的是空的 → 說沒有資料', async () => {
    picked(new Uint8Array(0), 0);
    expect(await pickCsvFile()).toEqual({ status: 'problem', message: CSV_FILE_MESSAGES.empty });
    expect(mockFs.bytesCalls).toBe(1);
    picked(enc('名稱\n市場\n'), 0);
    expect(await pickCsvFile()).toMatchObject({ status: 'ok', text: '名稱\n市場\n' });
  });

  it('讀不到（雲端硬碟還沒下載）→ 說明怎麼辦', async () => {
    picked(new Error('Unable to read file'));
    expect(await pickCsvFile()).toEqual({ status: 'problem', message: CSV_READ_FAILED_MESSAGE });
  });

  it('Excel 活頁簿、Big5 → 說明怎麼另存（含只有手機的做法）', async () => {
    picked(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]), 6, '市場.xlsx');
    expect(await pickCsvFile()).toEqual({ status: 'problem', message: CSV_FILE_MESSAGES.xlsx });
    picked(Uint8Array.from([0xa6, 0x57, 0xba, 0xd9, 0x0d, 0x0a]));
    expect(await pickCsvFile()).toEqual({ status: 'problem', message: CSV_FILE_MESSAGES.notUtf8 });
  });

  it('沒有檔名 → null', async () => {
    picked(enc('名稱\n市場\n'), 10, '');
    expect(await pickCsvFile()).toMatchObject({ status: 'ok', fileName: null });
  });
});

describe('shareCsv', () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const original = Platform.OS;
  const setOS = (os: typeof Platform.OS) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true });

  beforeEach(() => {
    share.mockClear();
  });

  it('iOS：寫成暫存檔（開頭加 BOM，Excel 才會用 UTF-8 讀）再分享檔案；不帶標題與文字', async () => {
    setOS('ios');
    try {
      await shareCsv('import-issues.csv', '列號,名稱,原因\r\n3,舊市場,名稱不能空白\r\n');
    } finally {
      setOS(original);
    }
    expect(mockFs.written).toEqual([
      { path: 'file:///cache/import-issues.csv', content: '\uFEFF列號,名稱,原因\r\n3,舊市場,名稱不能空白\r\n' },
    ]);
    expect(share).toHaveBeenCalledWith({ url: 'file:///cache/import-issues.csv' });
  });

  it('Android：不能分享檔案，分享 CSV 文字', async () => {
    setOS('android');
    try {
      await shareCsv('import-issues.csv', '列號,名稱,原因\r\n');
    } finally {
      setOS(original);
    }
    expect(mockFs.written).toEqual([]);
    expect(share).toHaveBeenCalledWith({ message: '列號,名稱,原因\r\n' });
  });
});
