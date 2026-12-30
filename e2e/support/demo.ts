/**
 * E2E 依賴的示意資料（src/data/demo/venues.ts）與行政區代碼。
 * E2E 一律在 Mock 模式打包（沒有 Supabase 設定），所以這些資料是固定的；
 * 示意資料改版時只要改這一個檔案。
 */
import { CITY_STALL_GUIDES } from '../../src/constants/stallApplication';
import { ZONE_STALL_GUIDES } from '../../src/constants/zoneStallGuides';

/** 示意資料唯一有場地的縣市（13 個場地；ADR-0019 起 App 不分試點，看件數決定有沒有資料） */
export const DEMO_COUNTY = {
  code: '66000',
  name: '臺中市',
  /** 地圖上的縣市標籤用簡稱 */
  mapLabel: '台中',
  districtCount: 29,
} as const;

export const EAST_DISTRICT = { code: '66000020', name: '東區' } as const;

/** 同一棟市場有「早市」與「黃昏市場」兩個營業時段（session_type），兩個分類都要找得到它 */
export const EAST_MARKET = {
  id: '7b1c4a10-0001-4000-8000-000000000001',
  name: '【示意】東區公有零售市場',
  /** 有管理單位、沒有電話：場地頁照樣寫單位，不顯示「打電話」 */
  managerOrg: '【示意】市場管理委員會',
  /** 兩個攤位費方案（早市固定攤位、黃昏市場臨時攤）的備註一字不差：只在最後寫一次 */
  feePlanCount: 2,
  lastFeePlanLabel: '黃昏市場臨時攤',
  feeNote: '一戶限租一個攤位，要先加入市場自治會；公告的金額是空攤的使用費，之後可能已經租出去。',
} as const;

/** 和東區公有零售市場同一區的另一個場地（離線測試：清單上有、但詳情頁從沒打開過） */
export const EAST_FARMERS = {
  id: '7b1c4a10-0013-4000-8000-000000000013',
  name: '【示意】東區假日農夫市集',
} as const;

/**
 * 租金按檔計價（每檔 NT$1,500，農曆初一、十五）的廟會市集：保守規則下每營業日估算為 null，
 * 畫面要顯示原始租金「按檔 NT$1,500／檔」與「無法換算每營業日」（src/lib/fee.ts）
 */
export const DAJIA_TEMPLE = {
  id: '7b1c4a10-0006-4000-8000-000000000006',
  name: '【示意】大甲宮前廟會市集',
  district: { code: '66000110', name: '大甲區' },
  rawRent: '按檔 NT$1,500／檔',
  /** 營業時段列（週期與時間之間是全形空白） */
  scheduleText: '農曆每月初一、十五\u300008:00–17:00',
} as const;

/** 營業中、但只有位置和管理單位：沒有營業時間、攤位費、可擺類別（正式資料最常見的樣子） */
export const SHALU_BARE = {
  id: '7b1c4a10-0009-4000-8000-000000000009',
  name: '【示意】沙鹿黃昏市場',
  district: { code: '66000130', name: '沙鹿區' },
} as const;

/**
 * 有官方網站、社群專頁與主辦單位電話（示意號碼，含分機）的假日市集：場地頁三個外部按鈕都要出現、
 * 點了都要記 outbound_click；撥號網址只有號碼（分機不能放進 tel:，改在按鈕下方提示）。
 * 招商「招商中」到 2026-12-10 17:00 截止：底部行動列在截止前放「報名」、截止後換成「官網」，測試要固定瀏覽器時間。
 * 導航在網頁版開 Google 地圖（場地座標 24.1818, 120.6282）。
 */
export const XITUN_FAIR = {
  id: '7b1c4a10-0003-4000-8000-000000000003',
  name: '【示意】西屯假日創意市集',
  district: { code: '66000060', name: '西屯區' },
  address: '臺中市西屯區示意大道二段廣場',
  managerOrg: '【示意】文創市集主辦單位',
  /** 日租 NT$600；抽成 5–8% 與報名費 NT$200（一次）另列，不算進估算 */
  estimate: '約 NT$600／營業日',
  websiteUrl: 'https://example.com/demo-market',
  socialUrl: 'https://example.com/demo-social',
  phone: { number: '04-0000-0000', ext: '123', telUrl: 'tel:0400000000' },
  applyUrl: 'https://example.com/demo-apply',
  googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=24.1818,120.6282',
  /** 招商截止前、後各一個台灣時間（截止 2026-12-10 17:00） */
  beforeDeadline: new Date('2026-12-04T12:00:00+08:00'),
  afterDeadline: new Date('2026-12-11T09:00:00+08:00'),
  /** 截止時間那一行：截止前（12/04 中午）與截止後 */
  deadlineBefore: '12/10（四）17:00 截止，還剩 6 天',
  deadlineAfter: '12/10（四）17:00 截止（已截止）',
} as const;

/**
 * 跨午夜的夜市：每週三、六 17:30–翌日00:30。週四 00:20 還是週三那一場（營業中），週五 00:20 不是（週四沒開）。
 * 一般攤位日租 NT$700–900＋押金 NT$5,000（可退還）：押金另列，估算只算日租（算進去會變成好幾千）。
 */
export const DALI_NIGHT = {
  id: '7b1c4a10-0008-4000-8000-000000000008',
  name: '【示意】大里週三週六夜市',
  scheduleText: '每週三、六\u300017:30–翌日00:30',
  estimate: '約 NT$700–900／營業日',
  /** 攤位費方案最下面那一行：方案自己的來源（招商公告）＋確認日期（DESIGN.md「2026/11/02」寫法） */
  feeCaption: '來源：【示意】大里夜市 2026 年下半年招商公告・確認日期 2026/11/18',
} as const;

/**
 * 沒有招商資料的早市：招商區塊寫「尚無招商資訊。」，免責文字照樣要有。
 * 只知道是早市，哪幾天、幾點都還沒有資料（ADR-0017 補充三十八）：分類裡找得到、用星期篩選找不到。
 */
export const TAIPING_MORNING = {
  id: '7b1c4a10-0007-4000-8000-000000000007',
  name: '【示意】太平早市',
  district: { code: '66000270', name: '太平區' },
  scheduleText: '營業日、營業時間還沒有資料',
  sessionNote: '【示意】市場清單只寫「早市」，沒有寫哪幾天、幾點，請先向管理單位確認。',
} as const;

/**
 * 示意場地都在臺中市：公有市場沒有在招攤時（太平早市、沙鹿黃昏市場、霧峰公有市場），場地頁列臺中市的申請說明。
 * 內容是真的規定，直接讀程式裡那一份：規定每半年重查一次，改了不用再改這裡。
 */
const TAICHUNG = CITY_STALL_GUIDES['66000'];
export const TAICHUNG_STALL_GUIDE = {
  agency: TAICHUNG.agency,
  /** 一打開就看得到的「空攤公告」 */
  announce: TAICHUNG.announce,
  /** 一打開就看得到的「申請資格」（臺中市沒有自己寫，用零售市場管理條例的） */
  who: '已成年、設籍臺中市；一戶一攤為原則。',
  /** 按「看申請步驟」才看得到的「怎麼申請」 */
  how: TAICHUNG.how ?? '',
  link: TAICHUNG.links[0],
} as const;

/** 臺中市的攤販集中區、合法夜市也有自己的說明（和上面一樣直接讀程式裡那一份） */
export const TAICHUNG_ZONE_GUIDE = ZONE_STALL_GUIDES['66000']!;

/**
 * 合法性未查證、待驗證、2024-05-01 之後沒再確認的商圈：合法性是灰色的「合法性未查證」；
 * 場地資料 730 天以上沒確認（新鮮度「可能過時」），可信度是橘色的「資料可能過時」（APP_SPEC §5.3、§5.4）
 */
export const FENGYUAN_DISTRICT = {
  id: '7b1c4a10-0005-4000-8000-000000000005',
  name: '【示意】豐原廟東商圈',
} as const;

/** 合法夜市（合法性依據 licensed_night_market；示意資料裡唯一的一個，示意資料裡有的六種合法性類別都要點得開；民有市場沒有示意場地） */
export const NORTH_NIGHT = {
  id: '7b1c4a10-0002-4000-8000-000000000002',
  name: '【示意】北區學區夜市',
  managerOrg: '【示意】夜市自治會',
  /** 沿路擺的：地圖上的點是大概位置（示意資料的誤差是 176 公尺，往上進位到 10 公尺） */
  address: '臺中市北區示意街一段（示意路至示意東路）',
  rangeNote: '地圖上的點是大概位置，攤位可能在周圍約 180 公尺內。',
  /** 只有一個攤位費方案：備註寫在方案卡裡 */
  feeNote: '新攤要先登記候補，有空位才通知；自治會費每月初收，沒繳清不能續租。',
} as const;

/** 只在週一、四營業的夜市：篩「週六」時一定不能出現 */
export const BEITUN_WEEKDAY_NIGHT = { name: '【示意】北屯週間夜市' } as const;

/**
 * 社區回報、一年沒再確認的黃昏市場：攤位費方案同時有確認日期（timestamptz，台灣 2025/12/01）
 * 與觀察日期（全天性日期 2025-11-28），兩個日期同一種寫法（DESIGN.md「2026/11/02」）；沒有管理單位的資料
 */
export const NANTUN_EVENING = {
  id: '7b1c4a10-0004-4000-8000-000000000004',
  name: '【示意】南屯黃昏市場',
  area: '臺中市南屯區',
  /** 從名稱看不出來的別名：用它搜，結果列要寫「又稱「…」」；場地頁寫「又稱：…」 */
  alias: '示意樹下市場',
  /** 場地說明很短：卡片、收藏、搜尋結果都寫全文（不寫結尾的句號，src/lib/cardNote.ts） */
  cardNote: '社區型黃昏市場。攤位費資料已超過半年未確認',
  feeCaption: '來源：示意資料（非真實）・確認日期 2025/12/01・觀察日期 2025/11/28',
} as const;

/**
 * 暫停營業（APP_SPEC §4.4「狀態處理」）：地圖、清單、找攤位都不列，照名稱搜得到（標狀態）或用 id 打開；
 * 場地頁最上面橫幅、不標營業中；招商（常態、附報名網址）上面加提醒，報名按鈕保留
 */
export const WURI_PAUSED = {
  id: '7b1c4a10-0014-4000-8000-000000000014',
  shortId: 'tc-u01',
  name: '【示意】烏日河濱假日市集',
  district: { code: '66000230', name: '烏日區' },
  confirmedLine: '2026/11/28 確認暫停營業',
} as const;

/** 已歇業：同上，但招商只剩歷史紀錄，「前往報名頁面」不顯示 */
export const QINGSHUI_CLOSED = {
  id: '7b1c4a10-0015-4000-8000-000000000015',
  name: '【示意】清水港區夜市',
  district: { code: '66000120', name: '清水區' },
  confirmedLine: '2026/11/25 確認已歇業',
} as const;

/** 照新聞報導標的已歇業：沒有人打電話或到現場確認過，橫幅寫憑哪一份報導、不寫確認日期 */
export const WUQI_CLOSED_BY_NEWS = {
  id: '7b1c4a10-0016-4000-8000-000000000016',
  name: '【示意】梧棲海堤夜市',
  district: { code: '66000140', name: '梧棲區' },
  basisLine:
    '依據：新聞報導「【示意】梧棲海堤夜市本月底結束營業」（【示意】地方日報）。還沒有人打電話或到現場確認。',
  source: {
    title: '【示意】梧棲海堤夜市本月底結束營業',
    kindLine: '新聞報導・【示意】地方日報',
    retrieved: '擷取日期：2026/11/20',
  },
} as const;

/**
 * 有例外休市的公有市場（venue_closures；APP_SPEC §4.4「未來 60 天內的休市」）：每天（週一公休）06:00–13:00。
 * 休市五筆：2026 春節（已結束）、2027/01/20 清潔消毒（沒有記錄來源）、2027/02/05–02/09 春節（有來源，「用於：休市」）、
 * 2027/05/12 與 05/26 清潔日（同一份公告、說明一字不差）。
 */
export const WUFENG_MARKET = {
  id: '7b1c4a10-0011-4000-8000-000000000011',
  name: '【示意】霧峰公有市場',
  district: { code: '66000260', name: '霧峰區' },
  /** 場地說明：場地頁寫全文；卡片只寫開頭約兩行（src/lib/cardNote.ts） */
  description:
    '這裡是市場改建期間的中繼市場，2025 年 9 月搬過來，預計 2028 年搬回新大樓。攤位按季繳費；搬回去以後攤位怎麼分配，管理單位還沒公告，想長期擺攤請先打電話問清楚。',
  cardNote: '這裡是市場改建期間的中繼市場，2025 年 9 月搬過來，預計 2028 年搬回新大樓…',
  scheduleText: '每天（週一公休）\u300006:00–13:00',
  cleaning: {
    note: '示意：全場清潔消毒，隔天照常營業',
    /** 不是今年（從 2026 年看）寫年份 */
    textOtherYear: '2027/01/20（三） 休市',
    textSameYear: '1/20（三） 休市',
    spoken: '休市，2027 年 1 月 20 日，示意：全場清潔消毒，隔天照常營業',
  },
  lunarNewYear: {
    note: '示意：除夕到初四休市，初五起照常營業',
    text: '2/5（五）–2/9（二） 春節休市',
    /** 去年年底看：日期前面多年份 */
    textOtherYear: '2027/02/05（五）–02/09（二） 春節休市',
    /** textOtherYear 裡不能拆成兩行的幾段字 */
    unbroken: ['2027/02/05（五）–', '02/09（二）', '春節休市'],
    spoken: '春節休市，2027 年 2 月 5 日到 2027 年 2 月 9 日，示意：除夕到初四休市，初五起照常營業',
  },
  /** 說明一樣的兩段：說明只在最後寫一次，每一段念的不含說明 */
  cleaningDays: {
    note: '示意：市場管理機關公布的整年休市日，部分攤位略有不同，請先問市場管理委員會',
    texts: ['5/12（三） 休市', '5/26（三） 休市'],
    spoken: ['休市，2027 年 5 月 12 日', '休市，2027 年 5 月 26 日'],
  },
} as const;

/** 收藏裡有、資料庫讀不到的場地（刪除或改回草稿）：收藏清單標「已下架」 */
export const GONE_VENUE = {
  id: '7b1c4a10-9999-4000-8000-000000009999',
  name: '【示意】已刪除的測試市集',
} as const;

/** 沒有示意資料的縣市：屏東縣（33 個鄉鎮市），畫面上不能出現「0」 */
export const EMPTY_COUNTY = { code: '10013', name: '屏東縣', districtCount: 33 } as const;

/**
 * 場地頁「資料來源」區的示意來源（src/data/demo/venues.ts；虛構，網址都在 example.com）。
 * kindLine＝類型・發布單位；retrieved＝擷取日期（台灣日期、2026/11/18 格式）；url 只有 https:// 才有按鈕。
 */
export const DEMO_SOURCES = {
  /** 每個示意場地的「場地基本資料」來源（大多數場地的時段、攤位費、招商也是這一筆） */
  demo: {
    title: '示意資料（非真實）',
    kindLine: '其他・攤販人生',
    retrieved: '擷取日期：2026/11/01',
    attribution: '示意資料，僅供介面展示',
  },
  /** 大里夜市的營業時段：電話確認，沒有網址 */
  daliPhone: {
    title: '【示意】電話詢問主辦單位營業時間',
    kindLine: '電話確認・【示意】夜市主辦單位',
    retrieved: '擷取日期：2026/11/18',
  },
  /** 大里夜市的攤位費與招商：同一份公告（只列一次），https:// 網址 */
  daliNotice: {
    title: '【示意】大里夜市 2026 年下半年招商公告',
    kindLine: '主辦單位公告・【示意】夜市主辦單位',
    retrieved: '擷取日期：2026/11/18',
    url: 'https://example.com/demo-dali-notice',
  },
  /** 霧峰市場 2027 年春節休市：主辦單位公告，https:// 網址（「用於：休市」） */
  wufengClosure: {
    title: '【示意】霧峰公有市場 2027 年春節休市公告',
    kindLine: '主辦單位公告・【示意】市場管理委員會',
    retrieved: '擷取日期：2026/11/25',
    url: 'https://example.com/demo-wufeng-closure',
  },
  /** 霧峰市場 2027 年 5 月兩天清潔日：同一份公告（只列一次） */
  wufengCleaningDays: {
    title: '【示意】2027 年公有市場休市日',
    kindLine: '官方網站・【示意】市場管理機關',
    retrieved: '擷取日期：2026/11/25',
    url: 'https://example.com/demo-market-closed-days',
  },
  /** 東區市場的攤位費：開放資料，網址是 http://（列出來但不給點） */
  eastFeeTable: {
    title: '【示意】公有零售市場攤位使用費一覽表',
    kindLine: '政府開放資料・【示意】市場管理機關',
    retrieved: '擷取日期：2026/11/02',
    attribution: '【示意】資料來源：市場管理機關（政府資料開放授權條款第1版）',
  },
} as const;

/**
 * 攤位清單（src/data/demo/stallLists.ts；ADR-0020）：搜「地瓜球」剛好分成四種情況。
 * 可以查的示意場地＝已發佈 13 個＋暫停營業 1 個；其中 4 個有清單（都在臺中市），其餘 10 個還沒有清單。
 */
export const STALL_SEARCH_DEMO = {
  query: '地瓜球',
  summary: '「地瓜球」：1 個場地的清冊上有人賣、1 個沒有寫到、2 個看不出來。',
  /** 有人賣：北區學區夜市（地瓜球 2 攤＋黃金地瓜球 1 攤） */
  soldMatched: '清冊上寫：地瓜球 2 攤、黃金地瓜球 1 攤',
  soldLine: '3 攤有賣（清單上共 12 攤，空攤 1 攤）',
  /** 沒有寫到：南屯黃昏市場（完整的逐攤清單 13 項、27 攤） */
  notListedLine: '清單上 27 攤都沒有寫到，空攤 2 攤',
  noDataLine: '另有 10 個場地還沒有攤位清單。目前有攤位清單的：臺中市 4 個場地。',
  /** 南屯黃昏市場的清單：場地頁先列 10 項，按「顯示全部 13 項」才列完 */
  nantunItems: 13,
} as const;
