/**
 * 各縣市的招商公告有沒有新的（npm run -s data:notices；docs/DATA_SOURCES.md「招商公告有沒有新的」）。
 *
 * 為什麼：招商是最趕的資料，受理常常只有一兩個星期，公告又分在 8 個縣市的網站。以前一個一個打開來看，看過哪些只記在
 * 暫存資料夾，換一台機器就不見，每次都要整份重看、再到文件和寫入包裡找有沒有寫過。
 *
 * 清單頁的 HTML → 編號、日期、標題、網址 → 和看過的（seen.json）比。輸出在 check.mjs。
 * 清單只有標題，截止日與空攤要打開公告讀過才寫進 App（docs/adr/0017-direct-data-writes.md）。
 */

interface NoticeList {
  /** 一則公告的連結；第一組括號是編號 */
  link: RegExp;
  /** 混著其他公告的清單：標題有和攤位有關的字才列 */
  mixed?: true;
  /** 編號不變、每個月換標題的公告：標題也要比 */
  retitled?: true;
  /** 清單上的日期不是公告日：寫出是什麼日期 */
  dateLabel?: string;
  /**
   * 過期就下架、會整份空掉的清單：網站自己寫「沒有公告」的字。連表頭一起比，改版了就比不到，不會把讀壞當成沒有公告。
   * 沒有這一項的清單會留著舊公告，空了就是讀壞了
   */
  none?: RegExp;
}
interface NoticePage {
  /** 只有一頁、改了會換日期的：第一組括號是更新時間 */
  updated: RegExp;
  title: string;
}
/** id 是 seen.json 的鍵：改掉的話，整份清單都會變成新的 */
export type NoticeSource = { id: string; name: string; url: string } & (NoticeList | NoticePage);

export interface Notice {
  key: string;
  /** YYYY-MM-DD；清單沒寫就是 null */
  date: string | null;
  title: string;
  url: string;
}

/** seen.json：每一份清單上次看的日期，和那時候清單上的編號 */
export type Seen = Record<string, { checkedOn: string; keys: string[] }>;

/** 能一次列 100 則的就列 100 則：隔一個月再看也不會漏 */
const PAGE_100 = '&page=1&PageSize=100';

export const NOTICE_SOURCES: readonly NoticeSource[] = [
  {
    id: 'taipei-tender',
    name: '臺北市市場處：公開標租',
    url: `https://www.tcma.gov.taipei/News.aspx?n=875016319A1752F6&sms=37203C57F803BCA7${PAGE_100}`,
    link: /News_Content\.aspx\?n=875016319A1752F6&sms=37203C57F803BCA7&s=([0-9A-F]{16})/,
    dateLabel: '開標',
    none: /開標日期 案名 電子領標下載 查無資料/,
  },
  {
    id: 'taipei-vacancy',
    name: '臺北市市場處：空攤明細表',
    url: 'https://www.tcma.gov.taipei/News_Content.aspx?n=C8C0234CA3FE2D1E&sms=49BD316F1261F897&s=7A8F1C7FB1A210E3',
    updated: /資料更新：\s*(\d{3}-\d{1,2}-\d{1,2} \d{1,2}:\d{2})/,
    title: '公有市（商）場空攤明細表',
  },
  {
    id: 'new-taipei',
    name: '新北市市場處：空攤',
    url: 'https://www.newtaipeimarket.ntpc.gov.tw/tc/Empty.aspx?mid=59',
    link: /EmptyContent\.aspx\?mid=59&id=(\d+)&/,
  },
  {
    id: 'keelung',
    name: '基隆市產業發展處：空攤一覽表',
    url: 'https://www.klcg.gov.tw/tw/economy/2646.html',
    link: /\/tw\/economy\/2646-(\d+)\.html/,
    mixed: true,
    retitled: true,
  },
  {
    id: 'taoyuan',
    name: '桃園市經濟發展局：最新消息',
    url: `https://edb.tycg.gov.tw/News.aspx?n=3749&sms=9954${PAGE_100}`,
    link: /News_Content\.aspx\?n=3749&(?:sms=\d+&)?s=(\d+)/,
    mixed: true,
  },
  {
    id: 'chiayi-city',
    name: '嘉義市建設處：市場管理科',
    url: 'https://economic.chiayi.gov.tw/News.aspx?n=8251&sms=13581',
    link: /News_Content\.aspx\?n=8251&(?:sms=\d+&)?s=(\d+)/,
  },
  {
    id: 'tainan',
    name: '臺南市市場處：攤位申請',
    url: `https://marketoffice.tainan.gov.tw/News.aspx?n=5465&sms=10212${PAGE_100}`,
    link: /News_Content\.aspx\?n=5465&(?:sms=\d+&)?s=(\d+)/,
  },
  {
    id: 'kaohsiung',
    name: '高雄市經濟發展局：公告',
    url: `https://edbkcg.kcg.gov.tw/News.aspx?n=9A7F03ABA05E4DEF&sms=BE8A73D3A0435784${PAGE_100}`,
    link: /News_Content\.aspx\?n=9A7F03ABA05E4DEF&sms=BE8A73D3A0435784&s=([0-9A-F]{16})/,
    mixed: true,
  },
  {
    id: 'hualien',
    name: '花蓮縣觀光處：最新消息',
    url: 'https://td.hl.gov.tw/List_sp/fun7',
    link: /\/Detail_sp\/([0-9a-f]{32})/,
    mixed: true,
  },
];

/** 和攤位、市場招商有關的標題（只用在混著其他公告的清單） */
const STALL_TOPIC = /攤|[鋪舖]位|店[鋪舖]|招商|招租|標租|配租|進駐|市集|夜市|(?:公有|零售|黃昏|中繼)市場/;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** 只換清單頁用得到的；認不得的留原樣。&amp; 只換一次，換出來的字不再換 */
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 標籤之間的每一段文字 */
const texts = (html: string) => decode(html).split(/<[^>]*>/).map(squash).filter((t) => t !== '');
/** 拿掉看不到的：程式碼、樣式、註解 */
const visible = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, ' ');

/** 清單上的日期：2026-12-04、2026/12/04、115-12-04（民國） */
function isoDate(text: string): string | null {
  const m = /(?<!\d)(20\d\d|1\d\d)[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(text);
  if (!m) return null;
  const year = Number(m[1]) < 1911 ? Number(m[1]) + 1911 : Number(m[1]);
  return `${year}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/** 清單頁上的每一則公告，照網頁的順序；同一則連結出現兩次（圖片、標題各一個）只算一則 */
export function parseNotices(source: NoticeSource, html: string): Notice[] {
  const page = visible(html);
  if ('updated' in source) {
    const at = source.updated.exec(texts(page).join(' '))?.[1];
    return at === undefined ? [] : [{ key: at, date: isoDate(at), title: source.title, url: source.url }];
  }
  const found = new Map<string, Notice>();
  // 一則公告是表格的一列或清單的一項：日期寫在同一列，連結前面或後面都有
  for (const row of page.split(/<(?=(?:tr|li)[\s>])/i)) {
    for (const [, before, href, after, inner] of row.matchAll(/<a\b([^>]*?)\bhref=["']([^"']*)["']([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const link = decode(href);
      const id = source.link.exec(link)?.[1];
      if (id === undefined) continue;
      const named = squash(decode(/\btitle=["']([^"']+)["']/i.exec(`${before} ${after}`)?.[1] ?? ''));
      // 沒有 title 的清單把日期、標題、點閱數都放在連結裡：最長的那一段是標題
      const title = named || texts(inner).reduce((a, b) => (b.length > a.length ? b : a), '');
      const key = source.retitled ? `${id}｜${title}` : id;
      if (title === '') continue;
      found.set(key, { key, date: isoDate(texts(row).join(' ')), title, url: new URL(link, source.url).href });
    }
  }
  return [...found.values()];
}

/** 網站自己說現在一則公告都沒有（不是讀壞、也不是改版） */
export function saysNone(source: NoticeSource, html: string): boolean {
  return 'none' in source && source.none !== undefined && source.none.test(texts(visible(html)).join(' '));
}

export interface NoticeCheck {
  /** 沒看過、和攤位有關的 */
  fresh: Notice[];
  /** 一整頁都沒看過：中間可能有幾則已經被擠到下一頁 */
  gap: boolean;
}

/** 清單一頁最少列幾則。不到這麼多就是全部了，沒有下一頁可以漏（臺北的標租公告過期就下架，常常整頁都是新的） */
const SMALLEST_PAGE = 10;

export function compareNotices(source: NoticeSource, notices: readonly Notice[], seen: Seen): NoticeCheck {
  const known = new Set(seen[source.id]?.keys);
  const unseen = notices.filter((n) => !known.has(n.key));
  return {
    fresh: 'mixed' in source && source.mixed ? unseen.filter((n) => STALL_TOPIC.test(n.title)) : unseen,
    gap: known.size > 0 && notices.length >= SMALLEST_PAGE && unseen.length === notices.length,
  };
}

/** 把這次讀到的記成看過。只留現在清單上的：下架的公告不會再回來，檔案才不會一直變大 */
export function markSeen(seen: Seen, source: NoticeSource, notices: readonly Notice[], checkedOn: string): Seen {
  return { ...seen, [source.id]: { checkedOn, keys: notices.map((n) => n.key).sort() } };
}

/** 只宣告用得到的部分：全域 fetch 的型別在這台機器和 GitHub 上不一樣（docs/DEVELOPMENT.md §7.3） */
type GetPage = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

const TRIES = 3;

/** 讀一頁。斷線、逾時、429、5xx 才重試，等 1、2 秒；其他 4xx（擋下、下架）馬上回報原因 */
export async function readPage(
  url: string,
  get: GetPage,
  wait: (ms: number) => Promise<unknown>,
): Promise<{ html: string } | { problem: string }> {
  for (let attempt = 1; ; attempt += 1) {
    let problem: string;
    try {
      const res = await get(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; open-data-check/1.0)', 'accept-language': 'zh-TW' },
        signal: AbortSignal.timeout(40_000),
      });
      if (res.ok) return { html: await res.text() };
      problem = `HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) return { problem };
    } catch (error) {
      problem = error instanceof Error && error.name === 'TimeoutError' ? '等了 40 秒沒有回應' : '連不上';
    }
    if (attempt === TRIES) return { problem };
    await wait(1000 * 2 ** (attempt - 1));
  }
}
