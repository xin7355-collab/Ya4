/**
 * 招商公告的清單頁怎麼拆、怎麼比（scripts/data/notices/notices.ts）。
 * 樣本照 2026-12-27 各網站的寫法（標題留一兩則）：四種寫法不一樣——連結的 title 有沒有字、日期在連結前面、裡面還是後面、
 * 中文寫成 &#數字; 的。網站改版後工具會說「一則公告都認不出來」，那時候照新的寫法改 NOTICE_SOURCES 和這裡的樣本。
 */
import { describe, expect, it, jest } from '@jest/globals';

import { NOTICE_SOURCES, compareNotices, markSeen, parseNotices, readPage, saysNone, type NoticeSource, type Seen } from '../notices';
import seenFile from '../seen.json';

const source = (id: string): NoticeSource => {
  const found = NOTICE_SOURCES.find((s) => s.id === id);
  if (!found) throw new Error(`沒有這個來源：${id}`);
  return found;
};

const TENDER = 'n=875016319A1752F6&sms=37203C57F803BCA7';
const taipeiRow = (id: string, date: string, title: string) =>
  `<tr> <td data-title="開標日期"><span>${date}</span></td><td data-title="案名"><span><a href="News_Content.aspx?${TENDER}&s=${id}" ` +
  `title="${title}" >${title}</a></span></td><td data-title="電子領標下載"><span><a href="https://www-ws.gov.taipei/Download.ashx?u=x&n=y" ` +
  `TARGET="_blank" title="招標文件.pdf">招標文件</a></span></td> </tr>`;
/** 選單、頁尾也有同一種連結，只是 n= 不一樣 */
const TAIPEI_MENU = '<ul><li><a href="News_Content.aspx?n=C9AF3C9F3D8D5EDF&sms=3444E44099E80E18&s=9FCEDB641686AF4D" title="隱私權">隱私權</a></li></ul>';

/** 2026-12-30 的樣子：標租全部截止下架，表頭還在，下面只剩「查無資料」 */
const taipeiTable = (rows: string) =>
  `<table><thead><tr><th>辦理情形</th><th>開標日期</th><th>案名</th><th>電子領標下載</th></tr></thead><tbody>${rows}</tbody></table>`;
const NO_ROWS = '<tr><td colspan="4"><span>查無資料</span></td></tr>';

const newTaipeiRow = (id: number, date: string, title: string) =>
  `<li role="rowgroup"> <a id="hlLink" class="row" href="EmptyContent.aspx?mid=59&amp;id=${id}&amp;chk=5D52A07C-2AB9&amp;param=pn%3d1%26mid%3d59">` +
  ` <div class="date" role="cell"> ${date} </div> <div role="cell"> ${title} </div> <!--<div class="click"> 707 </div>--> </a> </li>`;

const taoyuanRow = (id: number, date: string, title: string) =>
  `<tr> <td data-title="日期"><span>${date}</span></td><td data-title="主題"><span><a href="News_Content.aspx?n=3749&s=${id}" title="" >${title}</a></span></td> </tr>`;

const keelungRow = (id: number, date: string, title: string) =>
  `<li> <span class="num">1</span> <span class="list_title"><a href="https://www.klcg.gov.tw/tw/economy/2646-${id}.html" title=" ${title} "> ${title} </a></span>` +
  ` <time>${date}</time><span class="list_dep">市場及商業發展科</span> </li>`;

const keys = (id: string, html: string) => parseNotices(source(id), html).map((n) => n.key);
const seenWith = (id: string, seen: string[]): Seen => ({ [id]: { checkedOn: '2026-12-27', keys: seen } });

describe('從清單頁拆出每一則公告', () => {
  it('臺北：連結上有標題，日期（開標日）在前一格；選單與招標文件的連結不算', () => {
    const html = TAIPEI_MENU + taipeiRow('473127B3CCE7A464', '115-12-29', '公告「水源市場2樓80號攤位公開標租」開標日期及地點。');
    expect(parseNotices(source('taipei-tender'), html)).toEqual([
      {
        key: '473127B3CCE7A464',
        date: '2026-12-29',
        title: '公告「水源市場2樓80號攤位公開標租」開標日期及地點。',
        url: `https://www.tcma.gov.taipei/News_Content.aspx?${TENDER}&s=473127B3CCE7A464`,
      },
    ]);
  });

  it('新北：日期和標題都在連結裡、網址寫成 &amp;；註解裡的點閱數不算標題', () => {
    const [first, ...rest] = parseNotices(source('new-taipei'), newTaipeiRow(206, '2026-12-02', '115年12月份未使用攤(鋪)位招募公告'));
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ key: '206', date: '2026-12-02', title: '115年12月份未使用攤(鋪)位招募公告' });
    expect(first.url).toBe('https://www.newtaipeimarket.ntpc.gov.tw/tc/EmptyContent.aspx?mid=59&id=206&chk=5D52A07C-2AB9&param=pn%3d1%26mid%3d59');
  });

  it('桃園：連結的 title 是空的，用連結裡的字', () => {
    expect(parseNotices(source('taoyuan'), taoyuanRow(1525358, '115-01-05', '忠貞市場空攤受理申請'))).toMatchObject([
      { key: '1525358', date: '2026-01-05', title: '忠貞市場空攤受理申請' },
    ]);
  });

  it('花蓮：中文寫成 &#數字;，日期在後一格', () => {
    const html =
      '<tr> <td data-title="標題"> <a href="/Detail_sp/0293641b962e47d0aa74da12aed0e521" title="&#26481;&#22823;&#38272;">&#26481;&#22823;&#38272;</a> </td>' +
      ' <td data-title="上線日期"><span>2026/12/03</span></td> </tr>';
    expect(parseNotices(source('hualien'), html)).toEqual([
      {
        key: '0293641b962e47d0aa74da12aed0e521',
        date: '2026-12-03',
        title: '東大門',
        url: 'https://td.hl.gov.tw/Detail_sp/0293641b962e47d0aa74da12aed0e521',
      },
    ]);
  });

  it('基隆：每個月同一個編號、換標題 → 標題也算進編號，換了月份就是新的', () => {
    const december = keys('keelung', keelungRow(325641, '2026/12/14', '公有零售市場及攤販集中場12月空攤一覽表'));
    const january = keys('keelung', keelungRow(325641, '2027/01/12', '公有零售市場及攤販集中場1月空攤一覽表'));
    expect(december).toEqual(['325641｜公有零售市場及攤販集中場12月空攤一覽表']);
    expect(january).not.toEqual(december);
  });

  it('臺北空攤明細表：只有一頁，更新時間變了就是新的', () => {
    const html = '<div><span>資料更新：</span><span>115-12-03 10:47</span></div><footer>更新日期：115-12-27</footer>';
    expect(parseNotices(source('taipei-vacancy'), html)).toMatchObject([{ key: '115-12-03 10:47', date: '2026-12-03' }]);
  });

  it('每一則配自己那一列的日期', () => {
    const html = taoyuanRow(2, '115-12-23', '空攤公告') + taoyuanRow(1, '115-01-05', '忠貞市場空攤受理申請');
    expect(parseNotices(source('taoyuan'), html).map((n) => [n.key, n.date])).toEqual([
      ['2', '2026-12-23'],
      ['1', '2026-01-05'],
    ]);
  });

  it('標題前面還有圖片的連結（沒有字）：用有字的那一個', () => {
    const image = '<li><a href="News_Content.aspx?n=3749&s=1525358"><img src="a.png"></a></li>';
    const row = taoyuanRow(1525358, '115-01-05', '忠貞市場空攤受理申請');
    expect(parseNotices(source('taoyuan'), image + row)).toMatchObject([{ key: '1525358', title: '忠貞市場空攤受理申請' }]);
    expect(parseNotices(source('taoyuan'), image)).toEqual([]);
  });

  it('同一則出現兩次只算一則；程式碼、註解裡的連結不算', () => {
    const row = taoyuanRow(1525358, '115-01-05', '忠貞市場空攤受理申請');
    const script = `<script>var x = '${taoyuanRow(9, '115-01-05', '不是公告').replace(/'/g, '"')}';</script>`;
    expect(keys('taoyuan', script + row + row + `<!-- ${taoyuanRow(8, '115-01-05', '撤下的公告')} -->`)).toEqual(['1525358']);
  });

  it.each(['', '案號 11151-05-06', '案號 115-05-066'])('日期那一格寫「%s」：照樣列出來，日期不亂猜', (cell) => {
    expect(parseNotices(source('taoyuan'), taoyuanRow(1, cell, '空攤公告'))).toMatchObject([{ key: '1', date: null }]);
  });

  it.each(NOTICE_SOURCES.map((s) => [s.id]))('%s：網站改版或錯誤頁 → 一則都沒有（工具會請人打開看）', (id) => {
    expect(parseNotices(source(id), '<html><body><ul><li><a href="/error">系統維護中</a></li></ul></body></html>')).toEqual([]);
  });
});

describe('網站自己說沒有公告', () => {
  const tender = source('taipei-tender');
  const oneLeft = taipeiTable(taipeiRow('473127B3CCE7A464', '115-12-29', '公告「水源市場2樓80號攤位公開標租」'));

  it('臺北的標租全部過期下架：算讀到，不是讀壞', () => {
    const empty = TAIPEI_MENU + taipeiTable(NO_ROWS);
    expect(parseNotices(tender, empty)).toEqual([]);
    expect(saysNone(tender, empty)).toBe(true);
  });

  it.each([
    ['還有一則公告', oneLeft],
    ['表頭換了（改版）', `<table><tr><th>標題</th></tr>${NO_ROWS}</table>`],
    ['字在別的地方（站內搜尋）', `${taipeiTable('')}<footer>站內搜尋</footer><p>查無資料</p>`],
    ['字在註解裡', taipeiTable(`<!-- ${NO_ROWS} -->`)],
    ['下架頁', '<p>抱歉！找不到您要找的頁面。</p>'],
  ])('%s：不能說沒有公告', (_, html) => {
    expect(saysNone(tender, html)).toBe(false);
  });

  it('其他清單會留著舊公告，空了就是讀壞：同樣的畫面也要請人打開看', () => {
    const others = NOTICE_SOURCES.filter((s) => s.id !== 'taipei-tender');
    expect(others).toHaveLength(8);
    expect(others.filter((s) => saysNone(s, taipeiTable(NO_ROWS)))).toEqual([]);
  });

  it('空的時候記成看過，之後貼出來的每一則都是新的', () => {
    const after = markSeen(seenWith('taipei-tender', ['5C6AEF5400D7DAFC']), tender, [], '2026-12-30');
    expect(after).toEqual({ 'taipei-tender': { checkedOn: '2026-12-30', keys: [] } });
    expect(compareNotices(tender, parseNotices(tender, oneLeft), after)).toMatchObject({ fresh: [{ key: '473127B3CCE7A464' }], gap: false });
  });
});

describe('和看過的比', () => {
  const page = [1, 2, 3].map((id) => taoyuanRow(id, '115-12-01', id === 2 ? '忠貞市場空攤受理申請' : '商圈聖誕活動')).join('');

  it('只列沒看過的；混著其他公告的清單，標題要和攤位有關', () => {
    const notices = parseNotices(source('taoyuan'), page);
    expect(compareNotices(source('taoyuan'), notices, {}).fresh.map((n) => n.key)).toEqual(['2']);
    expect(compareNotices(source('taoyuan'), notices, seenWith('taoyuan', ['2'])).fresh).toEqual([]);
  });

  it('專門放攤位公告的清單，標題寫什麼都列', () => {
    const notices = parseNotices(source('taipei-tender'), taipeiRow('473127B3CCE7A464', '115-12-29', '更正公告'));
    expect(compareNotices(source('taipei-tender'), notices, {}).fresh).toHaveLength(1);
  });

  it('一整頁都沒看過才說可能漏了；第一次看、清單很短、有一則看過的都不說', () => {
    const list = (n: number) => parseNotices(source('new-taipei'), Array.from({ length: n }, (_, i) => newTaipeiRow(300 + i, '2027-03-01', '空攤公告')).join(''));
    const gap = (n: number, seen: Seen) => compareNotices(source('new-taipei'), list(n), seen).gap;
    expect(gap(10, seenWith('new-taipei', ['207']))).toBe(true);
    expect(gap(10, {})).toBe(false);
    expect(gap(5, seenWith('new-taipei', ['207']))).toBe(false);
    expect(gap(10, seenWith('new-taipei', ['309']))).toBe(false);
  });

  it('記成看過：只留現在清單上的，別的來源不動', () => {
    const before: Seen = { ...seenWith('taoyuan', ['9']), ...seenWith('tainan', ['8852142']) };
    const after = markSeen(before, source('taoyuan'), parseNotices(source('taoyuan'), page), '2027-01-07');
    expect(after).toEqual({ taoyuan: { checkedOn: '2027-01-07', keys: ['1', '2', '3'] }, tainan: before.tainan });
    expect(compareNotices(source('taoyuan'), parseNotices(source('taoyuan'), page), after)).toEqual({ fresh: [], gap: false });
  });
});

describe('讀一頁', () => {
  const ok = { ok: true, status: 200, text: async () => '<html></html>' };
  const status = (code: number) => ({ ok: false, status: code, text: async () => '' });
  const run = async (...answers: (typeof ok | Error)[]) => {
    const get = jest.fn(async () => {
      const next = answers.shift() ?? ok;
      if (next instanceof Error) throw next;
      return next;
    });
    const wait = jest.fn(async (_ms: number) => undefined);
    const result = await readPage('https://example.gov.tw/', get, wait);
    return { result, asked: get.mock.calls.length, waited: wait.mock.calls.map(([ms]) => ms) };
  };

  it('伺服器忙、斷線：等 1、2 秒再試，讀到就好', async () => {
    expect(await run(status(503), new TypeError('fetch failed'), ok)).toEqual({ result: { html: '<html></html>' }, asked: 3, waited: [1000, 2000] });
    expect((await run(status(429), ok)).asked).toBe(2);
  });

  it('擋下（403）、下架（404）：不重試，說出原因', async () => {
    expect(await run(status(403))).toEqual({ result: { problem: 'HTTP 403' }, asked: 1, waited: [] });
    expect((await run(status(404))).result).toEqual({ problem: 'HTTP 404' });
  });

  it('試 3 次都不行：回報最後一次的原因，不當成沒有公告', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    expect(await run(timeout, timeout, timeout)).toEqual({ result: { problem: '等了 40 秒沒有回應' }, asked: 3, waited: [1000, 2000] });
    expect((await run(status(500), status(500), new TypeError('fetch failed'))).result).toEqual({ problem: '連不上' });
  });
});

describe('設定與紀錄', () => {
  it('每一份清單：代號不重複、都是 https、代號就是 seen.json 的鍵', () => {
    const ids = NOTICE_SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(NOTICE_SOURCES.filter((s) => !s.url.startsWith('https://'))).toEqual([]);
    expect(Object.keys(seenFile).sort()).toEqual([...ids].sort());
  });

  it('看過的紀錄：每一份都有日期；編號只有會整份空掉的清單可以沒有', () => {
    const entries = Object.entries(seenFile as Seen);
    for (const [id, { checkedOn }] of entries) expect(`${id} ${checkedOn}`).toMatch(/ \d{4}-\d{2}-\d{2}$/);
    expect(entries.filter(([id, { keys: seenKeys }]) => seenKeys.length === 0 && !('none' in source(id)))).toEqual([]);
  });
});
