import { describe, expect, it } from '@jest/globals';

import {
  CSV_MAX_COLUMNS,
  csvCell,
  csvParseProblemMessage,
  parseCsv,
  restoreCsvCell,
  toCsvText,
  type CsvParseResult,
} from '@/lib/csvParse';

function ok(r: CsvParseResult) {
  if (!r.ok) throw new Error(`解析失敗：${r.problem}`);
  return r;
}

describe('parseCsv：換行與格子', () => {
  it('CRLF（Excel）、LF（Numbers、Google 試算表）、CR（舊 Mac）結果一樣；檔尾的換行不算多一列', () => {
    const expected = {
      ok: true,
      header: ['名稱', '經度', '緯度'],
      rows: [
        { rowNo: 2, cells: ['第二市場', '120.6844', '24.1477'] },
        { rowNo: 3, cells: ['忠孝夜市', '120.6896', '24.1325'] },
      ],
    };
    for (const nl of ['\r\n', '\n', '\r']) {
      const body = ['名稱,經度,緯度', '第二市場,120.6844,24.1477', '忠孝夜市,120.6896,24.1325'].join(nl);
      expect(parseCsv(body, 1000)).toEqual(expected);
      expect(parseCsv(body + nl, 1000)).toEqual(expected);
    }
  });
  it('同一個檔案混用換行也可以', () => {
    expect(ok(parseCsv('a,b\r\n1,2\n3,4\r5,6', 10)).rows.map((r) => r.cells)).toEqual([
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
  });
  it('空的格子與結尾的逗號都算一格', () => {
    expect(ok(parseCsv('a,b,c\n1,,\n,,3\nx,', 10)).rows).toEqual([
      { rowNo: 2, cells: ['1', '', ''] },
      { rowNo: 3, cells: ['', '', '3'] },
      { rowNo: 4, cells: ['x', ''] },
    ]);
  });
  it('格子前後的空白照原樣保留（要不要去掉由欄位檢查決定）', () => {
    expect(ok(parseCsv('a\n  第二市場 \n', 10)).rows[0].cells).toEqual(['  第二市場 ']);
  });
});

describe('parseCsv：雙引號', () => {
  it('引號裡可以有逗號、換行；兩個雙引號代表一個雙引號', () => {
    const r = ok(parseCsv('名稱,別名\r\n"第二市場","二市, 舊名"\r\n"說""明""","第一行\r\n第二行"\r\n', 10));
    expect(r.rows).toEqual([
      { rowNo: 2, cells: ['第二市場', '二市, 舊名'] },
      { rowNo: 3, cells: ['說"明"', '第一行\r\n第二行'] },
    ]);
  });
  it('空的引號＝空字串；檔案最後一格有引號、沒有換行', () => {
    expect(ok(parseCsv('a,b\n"",x\n"y"', 10)).rows).toEqual([
      { rowNo: 2, cells: ['', 'x'] },
      { rowNo: 3, cells: ['y'] },
    ]);
  });
  it('寬鬆：沒有引號的格子中間有引號、結尾引號後面還有字，都照字面保留', () => {
    expect(ok(parseCsv('a,b\n5"大,"台"中\n', 10)).rows[0].cells).toEqual(['5"大', '台中']);
  });
  it('引號沒有成對（檔案被截斷）→ 報出是哪一列', () => {
    expect(parseCsv('名稱\n第二市場\n"忠孝夜市\n第三市場\n', 10)).toEqual({
      ok: false,
      problem: 'unterminatedQuote',
      rowNo: 3,
    });
    expect(parseCsv('"名稱', 10)).toEqual({ ok: false, problem: 'unterminatedQuote', rowNo: 1 });
  });
});

describe('parseCsv：列號＝試算表上的列號', () => {
  it('空白列佔一個列號但不算資料；一格裡有換行仍算一列', () => {
    const text = '名稱,說明\n第二市場,"兩\n行"\n\n,  \n忠孝夜市,x\n';
    expect(ok(parseCsv(text, 10)).rows).toEqual([
      { rowNo: 2, cells: ['第二市場', '兩\n行'] },
      { rowNo: 5, cells: ['忠孝夜市', 'x'] },
    ]);
  });
});

describe('parseCsv：整個檔案的問題', () => {
  it('第 1 列空白 → 沒有標題', () => {
    expect(parseCsv('', 10)).toEqual({ ok: false, problem: 'noHeader' });
    expect(parseCsv('\n名稱\n第二市場\n', 10)).toEqual({ ok: false, problem: 'noHeader' });
    expect(parseCsv(' , \n名稱\n', 10)).toEqual({ ok: false, problem: 'noHeader' });
  });
  it('只有標題（後面都是空白列也一樣）→ 沒有資料', () => {
    expect(parseCsv('名稱,經度\r\n', 10)).toEqual({ ok: false, problem: 'noData' });
    expect(parseCsv('名稱,經度\r\n,\r\n\r\n', 10)).toEqual({ ok: false, problem: 'noData' });
  });
  it('資料列剛好上限可以，多出來就回報總列數（空白列不算）', () => {
    const file = (k: number) => ['名稱', ...Array.from({ length: k }, (_, i) => `市場${i + 1}`)].join('\n');
    expect(ok(parseCsv(file(3), 3)).rows).toHaveLength(3);
    expect(ok(parseCsv(`${file(3)}\n\n\n,\n`, 3)).rows).toHaveLength(3);
    expect(parseCsv(file(5), 3)).toEqual({ ok: false, problem: 'tooManyRows', dataRows: 5, max: 3 });
  });
  it(`一列最多 ${CSV_MAX_COLUMNS} 欄（防一整行逗號變成上百萬格）`, () => {
    const line = (k: number) => Array.from({ length: k }, (_, i) => `c${i}`).join(',');
    expect(ok(parseCsv(`${line(CSV_MAX_COLUMNS)}\n${line(CSV_MAX_COLUMNS)}`, 10)).header).toHaveLength(CSV_MAX_COLUMNS);
    expect(parseCsv(`名稱\n第二市場\n${line(CSV_MAX_COLUMNS + 1)}\n`, 10)).toEqual({
      ok: false,
      problem: 'tooManyColumns',
      rowNo: 3,
      max: CSV_MAX_COLUMNS,
    });
    expect(parseCsv(','.repeat(2 * 1024 * 1024), 10)).toEqual({
      ok: false,
      problem: 'tooManyColumns',
      rowNo: 1,
      max: CSV_MAX_COLUMNS,
    });
  });
});

describe('csvParseProblemMessage', () => {
  it('每種問題都有白話說明（含列號與數字）', () => {
    expect(csvParseProblemMessage({ ok: false, problem: 'noHeader' })).toContain('第 1 列要是欄位名稱');
    expect(csvParseProblemMessage({ ok: false, problem: 'noData' })).toBe('檔案沒有資料（只有標題列）。');
    expect(csvParseProblemMessage({ ok: false, problem: 'unterminatedQuote', rowNo: 7 })).toContain('第 7 列有一個雙引號');
    expect(csvParseProblemMessage({ ok: false, problem: 'tooManyRows', dataRows: 1234, max: 1000 })).toBe(
      '一次最多匯入 1,000 列，這個檔案有 1,234 列。請把資料分成幾個檔案。',
    );
    expect(csvParseProblemMessage({ ok: false, problem: 'tooManyColumns', rowNo: 3, max: 100 })).toBe(
      '第 3 列超過 100 欄，看起來不是場地資料的 CSV。',
    );
  });
});

describe('csvCell：分享出去的 CSV 不會被 Excel 當成公式', () => {
  it.each([
    ['第二市場', '第二市場'],
    ['', ''],
    ['a=b', 'a=b'],
    ['=HYPERLINK("http://x")', `"'=HYPERLINK(""http://x"")"`],
    ['+886-4-1234', "'+886-4-1234"],
    ['-1', "'-1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['  =1+1', "'  =1+1"],
    ['\t=1', "'\t=1"],
    ['\rabc', `"'\rabc"`],
    ['二市, 舊名', '"二市, 舊名"'],
    ['說"明"', '"說""明"""'],
    ['兩\n行', '"兩\n行"'],
    // 本來就以 ' 開頭：後面接著公式字元才再加一個（還原時只拿掉一個，值才不會少掉 '）
    ["'=1", "''=1"],
    ["''+1", "'''+1"],
    ["' -1", "'' -1"],
    ["'abc", "'abc"],
    ["'", "'"],
  ])('%j → %j', (input, expected) => {
    expect(csvCell(input)).toBe(expected);
  });
});

describe('restoreCsvCell：匯入時拿掉匯出加的 \'', () => {
  it.each([
    ["'=HYPERLINK(\"http://x\")", '=HYPERLINK("http://x")'],
    ["'+886-4-1234", '+886-4-1234'],
    ["'-1", '-1'],
    ["'@SUM(A1)", '@SUM(A1)'],
    ["'  =1+1", '  =1+1'],
    ["'\t=1", '\t=1'],
    ["'\rabc", '\rabc'],
    ["''=1", "'=1"],
    ["'''+1", "''+1"],
    // 不是匯出加的：原樣
    ["'abc", "'abc"],
    ["'", "'"],
    ["''", "''"],
    ["' 第二市場", "' 第二市場"],
    ['=1', '=1'],
    ['第二市場', '第二市場'],
    ['', ''],
  ])('%j → %j', (input, expected) => {
    expect(restoreCsvCell(input)).toBe(expected);
  });

  it('parseCsv 每一格都還原（標題與資料列、有沒有雙引號都一樣）', () => {
    const r = ok(parseCsv(`名稱,電話\r\n'=SUM(A1),"'+886, 4"\r\n'abc,'-5\r\n`, 10));
    expect(r.rows.map((x) => x.cells)).toEqual([
      ['=SUM(A1)', '+886, 4'],
      ["'abc", '-5'],
    ]);
  });
});

describe('toCsvText', () => {
  it('CRLF 換行（Excel 的預設），檔尾有換行', () => {
    expect(
      toCsvText([
        ['列號', '名稱'],
        ['2', '第二市場'],
      ]),
    ).toBe('列號,名稱\r\n2,第二市場\r\n');
  });
  it('輸出再解析回來一模一樣（隨機內容含逗號、雙引號、換行、emoji）', () => {
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const pieces = ['a', '臺', ',', '"', '\n', '\r\n', ' ', '1', '🍜', '""'];
    // 每格以 x 開頭：不會是空白列，也不會被加上防公式的 '
    const cell = () => `x${Array.from({ length: rand(6) }, () => pieces[rand(pieces.length)]).join('')}`;
    for (let t = 0; t < 300; t += 1) {
      const width = 1 + rand(4);
      const table = Array.from({ length: 2 + rand(5) }, () => Array.from({ length: width }, cell));
      expect(parseCsv(toCsvText(table), 100)).toEqual({
        ok: true,
        header: table[0],
        rows: table.slice(1).map((cells, i) => ({ rowNo: i + 2, cells })),
      });
    }
  });
  it('開頭像公式、本來就有 \' 的格子：輸出再解析回來也一模一樣（匯出後不改值再匯入，內容相同）', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const heads = ['', "'", "''", ' ', '\t', '\r', '=', '+', '-', '@', "'=", "' +", "''-", '　'];
    const pieces = ['a', '臺', ',', '"', '\n', "'", '=', '1', '🍜', ' '];
    const cell = () => heads[rand(heads.length)] + Array.from({ length: rand(5) }, () => pieces[rand(pieces.length)]).join('');
    for (let t = 0; t < 500; t += 1) {
      const width = 1 + rand(4);
      // 第一格以 x 開頭：整列不會是空白列（空白列不算資料）
      const row = () => [`x${cell()}`, ...Array.from({ length: width - 1 }, cell)];
      const table = Array.from({ length: 2 + rand(5) }, row);
      expect(parseCsv(toCsvText(table), 100)).toEqual({
        ok: true,
        header: table[0],
        rows: table.slice(1).map((cells, i) => ({ rowNo: i + 2, cells })),
      });
    }
  });
});
