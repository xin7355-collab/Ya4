/**
 * 選 CSV 檔與分享 CSV：用假的 expo-file-system 驗證大小先檢查、讀不到的說明、編碼問題的說明，
 * iOS 分享檔案（加 BOM、不帶文字）／Android 分享文字，以及 CSV 匯出的一頁一頁寫檔（iOS 接在檔案後面、
 * Android 超過上限停下來）。
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Platform, Share } from 'react-native';

import { EXPORT_PROBLEM_MESSAGES, ExportProblem } from '@/lib/adminExport';
import { CSV_FILE_MESSAGES, CSV_MAX_BYTES } from '@/lib/csvFile';
import { CSV_READ_FAILED_MESSAGE, pickCsvFile } from '@/services/files/csvPicker';
import { ANDROID_SHARE_MAX_CHARS, createCsvExportFile, shareCsv } from '@/services/files/shareCsv';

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
  written: [] as { path: string; content: string; append?: boolean }[],
  /** 假的檔案內容（write 覆蓋或接在後面） */
  files: new Map<string, string>(),
  /** 第幾次 write 起失敗（手機空間不夠）；null＝不失敗 */
  failFromWrite: null as number | null,
};

jest.mock('expo-file-system', () => {
  class MockFile {
    readonly uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    async write(content: string, options?: { append?: boolean }) {
      if (mockFs.failFromWrite !== null && mockFs.written.length + 1 >= mockFs.failFromWrite) {
        throw new Error('No space left on device');
      }
      mockFs.written.push(options ? { path: this.uri, content, append: options.append } : { path: this.uri, content });
      const before = options?.append ? (mockFs.files.get(this.uri) ?? '') : '';
      mockFs.files.set(this.uri, before + content);
    }
    static async pickFileAsync(options: unknown) {
      mockFs.pickOptions.push(options);
      return mockFs.pickResult;
    }
  }
  return { File: MockFile, Paths: { cache: { uri: 'file:///cache' } } };
});

const enc = (s: string) => new TextEncoder().encode(s);

// 真實工具做的 zip／Excel 檔（說明見 src/lib/__tests__/zipDirectory.test.ts；不載入 @types/node）
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string): Uint8Array }>('node:fs');
const fixture = (name: string) =>
  new Uint8Array(readFileSync(`${__dirname}/../../../lib/__tests__/fixtures/zip/${name}`));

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
  mockFs.files = new Map();
  mockFs.failFromWrite = null;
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

  it('選錯檔（壓縮檔、Excel 活頁簿、Big5）→ 說明怎麼改（含只有手機的做法）', async () => {
    // 壓縮檔：說明裡列出裡面的 CSV（2026-12-06 創辦人選到壓縮檔，原本被說成 Excel）
    const zip = fixture('info-zip.zip');
    picked(zip, zip.length, '臺中市場地草稿.zip');
    const fromZip = await pickCsvFile();
    expect(fromZip.status).toBe('problem');
    expect(fromZip.status === 'problem' ? fromZip.message : '').toContain('・匯入 › 1 場地 › 公有市場.csv');
    const xlsx = fixture('libreoffice.xlsx');
    picked(xlsx, xlsx.length, '市場.xlsx');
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

describe('createCsvExportFile（CSV 匯出）', () => {
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  const original = Platform.OS;
  const setOS = (os: typeof Platform.OS) => Object.defineProperty(Platform, 'OS', { value: os, configurable: true });

  beforeEach(() => {
    share.mockClear();
  });

  async function onPlatform<T>(os: typeof Platform.OS, fn: () => Promise<T>): Promise<T> {
    setOS(os);
    try {
      return await fn();
    } finally {
      setOS(original);
    }
  }

  it('iOS：標題列蓋掉上一次的檔案（加 BOM），每一頁接在後面（整份資料不留在記憶體）；分享檔案，可以再分享一次', async () => {
    mockFs.files.set('file:///cache/venues-2026-12-04.csv', '上一次匯出的舊內容');
    await onPlatform('ios', async () => {
      const file = createCsvExportFile('venues-2026-12-04.csv');
      await file.begin('名稱,類型\r\n');
      await file.append('第一市場,公有市場\r\n');
      await file.append('第二市場,夜市\r\n');
      await file.share();
      await file.share();
    });
    expect(mockFs.written.map((w) => w.append)).toEqual([false, true, true]);
    expect(mockFs.files.get('file:///cache/venues-2026-12-04.csv')).toBe(
      '\uFEFF名稱,類型\r\n第一市場,公有市場\r\n第二市場,夜市\r\n',
    );
    expect(share).toHaveBeenCalledTimes(2);
    expect(share).toHaveBeenCalledWith({ url: 'file:///cache/venues-2026-12-04.csv' });
  });

  it('iOS：寫檔失敗（空間不夠）→ ExportProblem writeFailed', async () => {
    mockFs.failFromWrite = 2;
    const e = await onPlatform('ios', async () => {
      const file = createCsvExportFile('fees-2026-12-04.csv');
      await file.begin('方案\r\n');
      return file.append('固定攤\r\n').then(
        () => null,
        (err: unknown) => err,
      );
    });
    expect(e).toBeInstanceOf(ExportProblem);
    expect((e as ExportProblem).message).toBe(EXPORT_PROBLEM_MESSAGES.writeFailed);
    expect(share).not.toHaveBeenCalled();
  });

  it('Android：累積成文字分享（不寫檔）；超過上限 → 停下來請他用 iPhone', async () => {
    await onPlatform('android', async () => {
      const file = createCsvExportFile('sessions-2026-12-04.csv');
      await file.begin('場地代碼\r\n');
      await file.append('k7m2q9xa\r\n');
      await file.share();
    });
    expect(mockFs.written).toEqual([]);
    expect(share).toHaveBeenCalledWith({ message: '場地代碼\r\nk7m2q9xa\r\n' });

    const e = await onPlatform('android', async () => {
      const file = createCsvExportFile('sessions-2026-12-04.csv');
      await file.begin('場地代碼\r\n');
      return file.append('x'.repeat(ANDROID_SHARE_MAX_CHARS)).then(
        () => null,
        (err: unknown) => err,
      );
    });
    expect((e as ExportProblem).reason).toBe('tooLargeForText');
  });
});
