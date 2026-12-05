/**
 * 讀 zip 目錄（zipDirectory.ts），以及 CSV 匯入怎麼分辨開頭是 PK 的檔案（csvFile.ts 的 decodeCsvBytes）。
 *
 * 2026-12-06 創辦人選到 Claude 給的壓縮檔（.zip），App 卻說是 Excel 活頁簿、叫他用 Numbers 匯出（照做也不會好）。
 * 這裡的 zip 大多由 buildZip 現場組出來（不壓縮、可以故意弄壞）；另外兩個是真實工具做的檔案，
 * 確認不是只有「照自己理解的格式組出來的檔案」才讀得懂：
 * - fixtures/zip/info-zip.zip：Linux 的 zip 指令。每個項目都有額外欄位、有資料夾項目，還放了 __MACOSX/ 的檔案
 *   （`zip -r info-zip.zip 匯入 __MACOSX`，內容是示意文字）
 * - fixtures/zip/libreoffice.xlsx：LibreOffice 把兩列的示意 CSV 轉成 Excel。deflate 壓縮、用資料描述區、
 *   [Content_Types].xml 在目錄最後（`soffice --headless --convert-to xlsx 市場.csv`）
 */
import { describe, expect, it, jest } from '@jest/globals';

import { CSV_FILE_MESSAGES, decodeCsvBytes, ZIP_CSV_LIST_MAX, zipCsvMessage } from '@/lib/csvFile';
import { readZipEntryNames, ZIP_MAX_ENTRIES } from '@/lib/zipDirectory';

// 讀測試檔（作法同 contactPhone.test.ts：不載入 @types/node，只宣告用到的最小介面）
declare const __dirname: string;
const { readFileSync } = jest.requireActual<{ readFileSync(path: string): Uint8Array }>('node:fs');
const fixture = (name: string) => new Uint8Array(readFileSync(`${__dirname}/fixtures/zip/${name}`));

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(b);

/** 一個一個位元組寫進去（不用 push(...大陣列)：幾萬個參數會超過呼叫堆疊上限） */
class Writer {
  private readonly out: number[] = [];
  get length() {
    return this.out.length;
  }
  bytes(b: ArrayLike<number>) {
    for (let i = 0; i < b.length; i += 1) this.out.push(b[i]);
    return this;
  }
  u16(n: number) {
    return this.bytes([n & 0xff, (n >>> 8) & 0xff]);
  }
  u32(n: number) {
    return this.bytes([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
  }
  done() {
    return Uint8Array.from(this.out);
  }
}

interface Entry {
  name: string | Uint8Array;
  data?: string | Uint8Array;
  /** 額外欄位的長度（內容填 0） */
  extra?: number;
  comment?: string;
}

interface ZipOptions {
  /** 整個檔案的註解（接在目錄結尾後面） */
  comment?: string | Uint8Array;
  /** 覆蓋目錄結尾的欄位（故意弄壞） */
  eocd?: Partial<{ thisDisk: number; directoryDisk: number; count: number; size: number; offset: number }>;
  /** 接在最後面的多餘位元組 */
  trailing?: number[];
}

/** 組一個不壓縮（stored）的 zip：本機標頭＋資料、中央目錄、目錄結尾 */
function buildZip(entries: Entry[], opts: ZipOptions = {}): Uint8Array {
  const w = new Writer();
  const central = new Writer();
  for (const e of entries) {
    const name = typeof e.name === 'string' ? enc(e.name) : e.name;
    const data = typeof e.data === 'string' ? enc(e.data) : (e.data ?? new Uint8Array(0));
    const extra = new Uint8Array(e.extra ?? 0);
    const comment = enc(e.comment ?? '');
    const offset = w.length;
    w.bytes([0x50, 0x4b, 0x03, 0x04]).u16(20).u16(0x800).u16(0).u16(0).u16(0).u32(0);
    w.u32(data.length).u32(data.length).u16(name.length).u16(extra.length).bytes(name).bytes(extra).bytes(data);
    central.bytes([0x50, 0x4b, 0x01, 0x02]).u16(0x031e).u16(20).u16(0x800).u16(0).u16(0).u16(0).u32(0);
    central.u32(data.length).u32(data.length).u16(name.length).u16(extra.length).u16(comment.length);
    central.u16(0).u16(0).u32(0).u32(offset).bytes(name).bytes(extra).bytes(comment);
  }
  const directory = central.done();
  const e = { thisDisk: 0, directoryDisk: 0, count: entries.length, size: directory.length, offset: w.length, ...opts.eocd };
  w.bytes(directory);
  const comment = typeof opts.comment === 'string' ? enc(opts.comment) : (opts.comment ?? new Uint8Array(0));
  w.bytes([0x50, 0x4b, 0x05, 0x06]).u16(e.thisDisk).u16(e.directoryDisk).u16(e.count).u16(e.count);
  w.u32(e.size).u32(e.offset).u16(comment.length).bytes(comment).bytes(opts.trailing ?? []);
  return w.done();
}

const names = (b: Uint8Array) => readZipEntryNames(b)?.map(dec) ?? null;

describe('readZipEntryNames：讀 zip 目錄裡的檔名', () => {
  it('照目錄順序回傳每個項目的檔名（含資料夾、中文檔名）', () => {
    const zip = buildZip([{ name: 'a.csv', data: 'x,y\n' }, { name: '資料夾/' }, { name: '資料夾/市場.csv', data: '名稱\n' }]);
    expect(names(zip)).toEqual(['a.csv', '資料夾/', '資料夾/市場.csv']);
  });

  it('跳過額外欄位、項目註解；整個檔案有註解也找得到目錄結尾', () => {
    const zip = buildZip(
      [
        { name: 'a.csv', extra: 24, comment: '第一個' },
        { name: 'b.csv', extra: 9 },
      ],
      { comment: '整個檔案的註解' },
    );
    expect(names(zip)).toEqual(['a.csv', 'b.csv']);
  });

  it('真實工具做的檔案：zip 指令（額外欄位、資料夾、__MACOSX/）與 LibreOffice 的 Excel 活頁簿', () => {
    expect(names(fixture('info-zip.zip'))).toEqual([
      '匯入/',
      '匯入/說明.txt',
      '匯入/1 場地/',
      '匯入/1 場地/公有市場.csv',
      '__MACOSX/',
      '__MACOSX/匯入/',
      '__MACOSX/匯入/1 場地/',
      '__MACOSX/匯入/1 場地/._公有市場.csv',
    ]);
    const xlsx = names(fixture('libreoffice.xlsx'));
    expect(xlsx).toContain('xl/workbook.xml');
    expect(xlsx?.[xlsx.length - 1]).toBe('[Content_Types].xml');
  });

  it('註解最長 65535 bytes：目錄結尾在離檔尾 65557 bytes 的地方也找得到', () => {
    const longest = buildZip([{ name: 'a.csv' }], { comment: new Uint8Array(0xffff).fill(0x20) });
    expect(names(longest)).toEqual(['a.csv']);
  });

  it('資料或註解裡剛好有目錄結尾的簽章：註解長度接不到檔尾的不算', () => {
    // 資料裡有一段長得像目錄結尾的位元組
    const inData = buildZip([{ name: 'a.csv', data: Uint8Array.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]) }]);
    expect(names(inData)).toEqual(['a.csv']);
    // 註解裡藏一個假的目錄結尾（說自己沒有註解，但後面還有 5 個位元組）：要往前找到真的那個
    const fake = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, ...new Array(16).fill(0), 0, 0, 1, 2, 3, 4, 5]);
    expect(names(buildZip([{ name: 'a.csv' }], { comment: fake }))).toEqual(['a.csv']);
  });

  it('剛好 ZIP_MAX_ENTRIES 個項目可以；多一個就不讀（壞掉或惡意的檔案不會讓手機卡住）', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `${i}.csv` }));
    expect(readZipEntryNames(buildZip(many(ZIP_MAX_ENTRIES)))).toHaveLength(ZIP_MAX_ENTRIES);
    expect(readZipEntryNames(buildZip(many(ZIP_MAX_ENTRIES + 1)))).toBeNull();
  });

  describe('壞掉、被截斷或不支援的檔案 → null（不丟例外）', () => {
    const good = buildZip([{ name: 'a.csv', data: '名稱\n' }, { name: 'b.csv' }]);

    it('空的、太短、只有開頭', () => {
      expect(readZipEntryNames(new Uint8Array(0))).toBeNull();
      expect(readZipEntryNames(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toBeNull();
      expect(readZipEntryNames(good.subarray(0, 21))).toBeNull();
    });

    it('少了最後一個位元組、後面多了東西、只剩後半段', () => {
      expect(readZipEntryNames(good.subarray(0, good.length - 1))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { trailing: [0x00] }))).toBeNull();
      // 前面被切掉：目錄的位置對不上
      expect(readZipEntryNames(good.subarray(30))).toBeNull();
    });

    it('目錄結尾說的項目數比實際多、目錄大小少算、目錄位置超過目錄結尾', () => {
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { count: 2 } }))).toBeNull();
      // 目錄裡每個項目 46 bytes＋檔名 5 bytes；少算 1 byte，第二個項目的檔名就超出目錄範圍
      const directorySize = 2 * (46 + 5);
      const two = [{ name: 'a.csv' }, { name: 'b.csv' }];
      expect(names(buildZip(two, { eocd: { size: directorySize } }))).toEqual(['a.csv', 'b.csv']);
      expect(readZipEntryNames(buildZip(two, { eocd: { size: directorySize - 1 } }))).toBeNull();
      // 多算 1 byte：目錄會蓋到目錄結尾
      expect(readZipEntryNames(buildZip(two, { eocd: { size: directorySize + 1 } }))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { offset: 1000 } }))).toBeNull();
      // 位置指到本機標頭（不是目錄的簽章）
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { offset: 0 } }))).toBeNull();
    });

    it('目錄裡的簽章壞掉', () => {
      const broken = buildZip([{ name: 'a.csv' }]);
      const at = 30 + 5; // 本機標頭 30 + 檔名 5 之後就是目錄
      broken[at + 3] = 0x00;
      expect(readZipEntryNames(broken)).toBeNull();
    });

    it('ZIP64（欄位放 0xFFFF／0xFFFFFFFF）與分割成好幾個檔的壓縮檔', () => {
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { count: 0xffff } }))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { size: 0xffffffff } }))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { offset: 0xffffffff } }))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { thisDisk: 1 } }))).toBeNull();
      expect(readZipEntryNames(buildZip([{ name: 'a.csv' }], { eocd: { directoryDisk: 1 } }))).toBeNull();
    });
  });
});

describe('decodeCsvBytes：開頭是 PK（zip 格式）的檔案看目錄分辨', () => {
  const result = (b: Uint8Array) => {
    const r = decodeCsvBytes(b);
    if (r.ok) throw new Error('應該要擋下');
    return r;
  };

  it('創辦人選到的壓縮檔：說是壓縮檔，依路徑排序列出裡面的 CSV，教怎麼在「檔案」App 解壓縮', () => {
    const zip = buildZip([
      { name: '臺中市場地草稿/' },
      { name: '臺中市場地草稿/審核清單.html' },
      { name: '臺中市場地草稿/要手動新增的場地.csv' },
      { name: '臺中市場地草稿/1 場地/' },
      { name: '臺中市場地草稿/1 場地/臺中市優良市集獲獎名單.csv' },
      { name: '臺中市場地草稿/1 場地/臺中市公有市場委託經營清冊.csv' },
      { name: '臺中市場地草稿/1 場地/臺中市公有零售市場地址及聯絡電話.csv' },
      { name: '臺中市場地草稿/2 營業時段/臺中市優良市集獲獎名單.csv' },
      { name: '臺中市場地草稿/3 手動新增場地之後的營業時段/臺中市優良市集獲獎名單.csv' },
    ]);
    const r = result(zip);
    expect(r.problem).toBe('zip');
    expect(r.message).toBe(
      [
        '這是壓縮檔（.zip），不是 CSV。App 沒辦法直接讀壓縮檔裡面的檔案，要先解壓縮。',
        '裡面有 6 個 CSV 檔：',
        '・臺中市場地草稿 › 1 場地 › 臺中市優良市集獲獎名單.csv',
        '・臺中市場地草稿 › 1 場地 › 臺中市公有市場委託經營清冊.csv',
        '・臺中市場地草稿 › 1 場地 › 臺中市公有零售市場地址及聯絡電話.csv',
        '・臺中市場地草稿 › 2 營業時段 › 臺中市優良市集獲獎名單.csv',
        '・臺中市場地草稿 › 3 手動新增場地之後的營業時段 › 臺中市優良市集獲獎名單.csv',
        '・臺中市場地草稿 › 要手動新增的場地.csv',
        '怎麼做：先到「檔案」App 點一下這個壓縮檔，同一個位置會多出一個資料夾，裡面就是這些檔案；' +
          '再回來按下面的按鈕，打開那個資料夾，一次選一個 CSV 檔。',
      ].join('\n'),
    );
  });

  it('真實的 zip 指令做的壓縮檔：資料夾與 __MACOSX/ 的檔案不列', () => {
    const r = result(fixture('info-zip.zip'));
    expect(r.problem).toBe('zip');
    expect(r.message).toContain('裡面有 1 個 CSV 檔：\n・匯入 › 1 場地 › 公有市場.csv\n怎麼做：');
  });

  it('副檔名不分大小寫；資料夾、「._」開頭的檔案（Mac 的 __MACOSX/ 裡都是）不算 CSV', () => {
    const r = result(
      buildZip([
        { name: '資料/市場.CSV' },
        { name: '__MACOSX/資料/._市場.CSV' },
        { name: '資料/._備份.csv' },
        { name: '._最上層.csv' },
        { name: '資料/舊.csv/' },
        { name: '資料/說明.txt' },
        { name: 'csv' },
      ]),
    );
    expect(r.message).toContain('裡面有 1 個 CSV 檔：\n・資料 › 市場.CSV\n怎麼做：');
  });

  it(`最多列 ${ZIP_CSV_LIST_MAX} 個，其他的只說還有幾個`, () => {
    const files = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `檔案${String(n - i).padStart(2, '0')}.csv` }));
    const ten = result(buildZip(files(10))).message.split('\n');
    expect(ten.filter((l) => l.startsWith('・'))).toEqual(
      ['01', '02', '03', '04', '05', '06', '07', '08'].map((n) => `・檔案${n}.csv`),
    );
    expect(ten).toContain('裡面有 10 個 CSV 檔：');
    expect(ten).toContain('…還有 2 個');
    const eight = result(buildZip(files(ZIP_CSV_LIST_MAX))).message;
    expect(eight).not.toContain('還有');
    expect(eight.split('\n').filter((l) => l.startsWith('・'))).toHaveLength(ZIP_CSV_LIST_MAX);
  });

  it('檔名解不出來（Big5）、有換行或控制字元、有亂碼：算進數量但不列', () => {
    const big5 = Uint8Array.from([0xa5, 0xab, 0xb3, 0xf5, ...enc('.csv')]);
    const mixed = result(
      buildZip([{ name: big5 }, { name: '甲.csv' }, { name: '換\n行.csv' }, { name: '\u0001.csv' }, { name: 'x�.csv' }]),
    ).message;
    expect(mixed).toContain('裡面有 5 個 CSV 檔：\n・甲.csv\n…還有 4 個\n怎麼做：');
    const none = result(buildZip([{ name: big5 }, { name: 'a\tb.csv' }])).message;
    expect(none).toContain('裡面有 2 個 CSV 檔。\n怎麼做：');
    expect(none).not.toContain('・');
  });

  it('很長的路徑只留結尾 80 個字（含開頭的「…」）；剛好 80 個字不截；表情符號不會被切一半', () => {
    const long = result(buildZip([{ name: `${'甲'.repeat(200)}/乙.csv` }])).message.split('\n')[2];
    // 「…」＋最後 79 個字：「 › 乙.csv」8 個字，前面留 71 個「甲」
    expect(long).toBe(`・…${'甲'.repeat(71)} › 乙.csv`);
    const exact = `${'丙'.repeat(76)}.csv`;
    expect(result(buildZip([{ name: exact }])).message.split('\n')[2]).toBe(`・${exact}`);
    const emoji = result(buildZip([{ name: `${'😀'.repeat(100)}.csv` }])).message.split('\n')[2];
    expect(Array.from(emoji.slice(1))).toHaveLength(80);
    expect(emoji).toBe(`・…${'😀'.repeat(75)}.csv`);
  });

  it('路徑裡的「./」與重複的斜線不顯示', () => {
    expect(result(buildZip([{ name: './資料//市場.csv' }])).message).toContain('・資料 › 市場.csv\n');
  });

  it('Excel 活頁簿：要同時有 [Content_Types].xml 與 xl/（真實的 LibreOffice 檔案也認得）', () => {
    expect(result(fixture('libreoffice.xlsx')).problem).toBe('xlsx');
    const xlsx = result(buildZip([{ name: 'xl/workbook.xml' }, { name: 'docProps/app.xml' }, { name: '[Content_Types].xml' }]));
    expect(xlsx).toEqual({ ok: false, problem: 'xlsx', message: CSV_FILE_MESSAGES.xlsx });
    // 活頁簿裡就算有 .csv 名稱的項目，也還是活頁簿
    expect(result(buildZip([{ name: '[Content_Types].xml' }, { name: 'xl/a.csv' }])).problem).toBe('xlsx');
    // 只有其中一個：Word 文件（word/）、剛好有個叫 xl 的資料夾 → 不是活頁簿
    expect(result(buildZip([{ name: '[Content_Types].xml' }, { name: 'word/document.xml' }])).problem).toBe('zipNoCsv');
    const folder = result(buildZip([{ name: 'xl/資料.csv' }]));
    expect(folder.problem).toBe('zip');
    expect(folder.message).toContain('・xl › 資料.csv');
  });

  it('Numbers（iWork）：Index/ 底下的 .iwa，或 iCloud 版本的 Index.zip', () => {
    const numbers = [
      buildZip([{ name: 'Index/Document.iwa' }, { name: 'Metadata/Properties.plist' }, { name: 'preview.jpg' }]),
      buildZip([{ name: 'Index.zip' }, { name: 'Metadata/Properties.plist' }]),
    ];
    for (const zip of numbers) expect(result(zip)).toEqual({ ok: false, problem: 'numbers', message: CSV_FILE_MESSAGES.numbers });
    // 名字像但不是：不在最上層、不是 .iwa、大小寫不同
    for (const name of ['我的/Index/Document.iwa', 'Index/說明.txt', 'index/Document.iwa', 'Index.zip/']) {
      expect(result(buildZip([{ name }])).problem).toBe('zipNoCsv');
    }
  });

  it('裡面沒有 CSV → 說明不是 CSV 檔', () => {
    expect(result(buildZip([{ name: '照片.jpg' }, { name: '資料/' }]))).toEqual({
      ok: false,
      problem: 'zipNoCsv',
      message: CSV_FILE_MESSAGES.zipNoCsv,
    });
  });

  it('讀不出目錄 → 說明同時涵蓋壓縮檔與 Excel／Numbers 的做法', () => {
    const r = result(Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x00]));
    expect(r).toEqual({ ok: false, problem: 'zipUnknown', message: CSV_FILE_MESSAGES.zipUnknown });
    expect(r.message).toContain('「檔案」App');
    expect(r.message).toContain('Numbers');
    expect(r.message).toContain('只有手機');
  });

  it('不列清單的版本（zipCsvMessage 沒有 CSV）只有說明與做法', () => {
    expect(CSV_FILE_MESSAGES.zip).toBe(zipCsvMessage([], 0));
    expect(CSV_FILE_MESSAGES.zip.split('\n')).toHaveLength(2);
    expect(CSV_FILE_MESSAGES.zip).toContain('「檔案」App');
    expect(CSV_FILE_MESSAGES.zip).toContain('解壓縮');
  });
});
