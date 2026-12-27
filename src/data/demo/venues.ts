/**
 * 【示意】臺中市的示意場地（虛構，僅供介面展示；上線前清除）。
 *
 * - 名稱一律以「【示意】」開頭、isDemo = true，UI 顯示「示意」徽章
 * - 座標為各區中心附近的小位移，不代表真實地點
 * - 涵蓋：同一公有市場同時有早市與黃昏市場、跨午夜夜市、月租/日租/季租/按檔、
 *   押金、電費按燈、抽成、招商（招商中/額滿/未公告/常態）、新鮮與過時的確認日期、
 *   暫停營業與已歇業（地圖與找攤位都不列，照名稱搜得到、標狀態；E2E 測場地頁橫幅、收藏與搜尋的標示）、
 *   照新聞報導標的已歇業（沒有人確認過：橫幅寫依據，不寫確認日期）
 */
import type {
  DataSourceRef,
  FeeComponentKind,
  FeeUnit,
  GoodsScope,
  IsoWeekday,
  LegalBasis,
  LocationMethod,
  Recruitment,
  Recurrence,
  SessionType,
  StallFeeComponent,
  StallFeePlan,
  VenueClosure,
  VenueKind,
  VenueSession,
  VerificationLevel,
} from '@/types/domain';

export const DEMO_SOURCE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'other',
  title: '示意資料（非真實）',
  publisher: '攤販人生',
  url: null,
  license: 'unknown',
  attributionText: '示意資料，僅供介面展示',
  retrievedAt: '2026-11-01T00:00:00+08:00',
};

/*
 * 其他示意來源（虛構，網址都在保留給文件用的 example.com）：讓場地頁「資料來源」區有多筆可以測（APP_SPEC §4.4）。
 * - 大里夜市：營業時段是電話確認（沒有網址）；攤位費與招商抄自同一份公告（只列一次，寫「用於：攤位費、招商」）。
 * - 東區市場：攤位費來自開放資料，網址是 http://（照樣列出標題與發布單位，但不給點；CLAUDE.md §6）。
 * - 霧峰市場：春節休市抄自市場公告（「用於：休市」）。
 * - 梧棲海堤夜市：場地本身的來源是一則新聞報導（照報導標的已歇業，橫幅寫「依據：新聞報導…」）。
 */
const DEMO_DALI_NOTICE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000002',
  kind: 'organizer_notice',
  title: '【示意】大里夜市 2026 年下半年招商公告',
  publisher: '【示意】夜市主辦單位',
  url: 'https://example.com/demo-dali-notice',
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-18T09:30:00+08:00',
};

const DEMO_DALI_PHONE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000003',
  kind: 'phone_call',
  title: '【示意】電話詢問主辦單位營業時間',
  publisher: '【示意】夜市主辦單位',
  url: null,
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-18T10:00:00+08:00',
};

const DEMO_EAST_FEE_TABLE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000004',
  kind: 'gov_open_data',
  title: '【示意】公有零售市場攤位使用費一覽表',
  publisher: '【示意】市場管理機關',
  url: 'http://example.com/demo-fee-table',
  license: 'ogdl_tw_v1',
  attributionText: '【示意】資料來源：市場管理機關（政府資料開放授權條款第1版）',
  retrievedAt: '2026-11-02T08:00:00+08:00',
};

/** 東區市場兩個方案共用的備註：場地頁只在最後寫一次（src/lib/fee.ts sharedPlanNote） */
const DEMO_EAST_FEE_NOTE = '一戶限租一個攤位，要先加入市場自治會；公告的金額是空攤的使用費，之後可能已經租出去。';

const DEMO_WUFENG_CLOSURE_NOTICE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000005',
  kind: 'organizer_notice',
  title: '【示意】霧峰公有市場 2027 年春節休市公告',
  publisher: '【示意】市場管理委員會',
  url: 'https://example.com/demo-wufeng-closure',
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-25T09:00:00+08:00',
};

/** 霧峰市場的清潔日：兩段同一句說明，場地頁只在最後寫一次（src/lib/closures.ts sharedClosureNote） */
const DEMO_WUFENG_CLEANING_NOTICE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000007',
  kind: 'official_site',
  title: '【示意】2027 年公有市場休市日',
  publisher: '【示意】市場管理機關',
  url: 'https://example.com/demo-market-closed-days',
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-25T09:00:00+08:00',
};
const DEMO_WUFENG_CLEANING_NOTE = '示意：市場管理機關公布的整年休市日，部分攤位略有不同，請先問市場管理委員會';

const DEMO_WUQI_CLOSURE_NEWS: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000006',
  kind: 'news',
  title: '【示意】梧棲海堤夜市本月底結束營業',
  publisher: '【示意】地方日報',
  url: 'https://example.com/demo-wuqi-closure',
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-20T09:00:00+08:00',
};

/** 示意場地的原始紀錄（縣市/區名稱由 Mock repository 依代碼從地圖資產補上） */
export interface DemoVenueRecord {
  id: string;
  shortId: string;
  name: string;
  aliases: string[];
  venueKind: VenueKind;
  /** 合法性依據（示意；多數為已查證類別，至少一筆 unknown 用來測灰色徽章與「只看合法性已查證」） */
  legalBasis: LegalBasis;
  districtCode: string;
  address: string;
  lng: number;
  lat: number;
  locationMethod: LocationMethod;
  /** 位置誤差（公尺）；沒寫＝沒有（沿路擺的夜市才有） */
  locationAccuracyM?: number;
  description: string;
  managerOrg: string | null;
  websiteUrl: string | null;
  socialUrl: string | null;
  /**
   * 管理或主辦單位的電話（統一寫法）；沒寫＝沒有電話。示意資料只用不存在的號碼：
   * 臺灣市話區碼後面的用戶號碼不會以 0 開頭（04-0000-0000 撥不通，不會打到真的人）。
   */
  contactPhone?: string;
  verificationLevel: VerificationLevel;
  verifiedAt: string | null;
  /** 場地本身的來源；沒寫＝「示意資料（非真實）」（DEMO_SOURCE） */
  source?: DataSourceRef;
  sessions: VenueSession[];
  /** 例外休市（春節、整修…）；沒寫＝沒有 */
  closures?: VenueClosure[];
  feePlans: StallFeePlan[];
  recruitments: Recruitment[];
  goods: string[];
  /**
   * 營業狀態；沒寫＝營業中（published）。示意資料沒有草稿與已合併：匿名者讀不到草稿，
   * Mock 只模擬匿名者看得到的資料。
   */
  status?: 'published' | 'temporarily_closed' | 'permanently_closed';
}

// ---------- 小工具：讓下方資料好讀 ----------

let seq = 0;
const uid = (prefix: string) => {
  seq += 1;
  return `${prefix}-${String(seq).padStart(4, '0')}`;
};

const weekly = (...byday: IsoWeekday[]): Recurrence => ({ kind: 'weekly', byday });
const daily = (...exceptByday: IsoWeekday[]): Recurrence => ({ kind: 'daily', exceptByday });
const lunar = (...days: number[]): Recurrence => ({ kind: 'lunar_monthly', days });

function session(
  sessionType: SessionType,
  recurrence: Recurrence,
  opensAt: string | null,
  closesAt: string | null,
  extra: Partial<VenueSession> = {},
): VenueSession {
  return {
    id: uid('ses'),
    sessionType,
    recurrence,
    opensAt,
    closesAt,
    closesNextDay: false,
    validFrom: null,
    validUntil: null,
    note: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-15T10:00:00+08:00',
    source: DEMO_SOURCE,
    version: 1,
    ...extra,
  };
}

function money(
  component: FeeComponentKind,
  amountMin: number,
  amountMax: number | null,
  unit: FeeUnit,
  extra: Partial<StallFeeComponent> = {},
): StallFeeComponent {
  return {
    id: uid('fee'),
    component,
    amountMin,
    amountMax: amountMax ?? amountMin,
    pctMin: null,
    pctMax: null,
    unit,
    refundable: component === 'deposit',
    note: null,
    ...extra,
  };
}

function pct(pctMin: number, pctMax: number, note: string | null = null): StallFeeComponent {
  return {
    id: uid('fee'),
    component: 'commission',
    amountMin: null,
    amountMax: null,
    pctMin,
    pctMax,
    unit: 'per_month',
    refundable: false,
    note,
  };
}

function plan(
  venueId: string,
  planLabel: string,
  components: StallFeeComponent[],
  extra: Partial<StallFeePlan> & { goodsScope?: GoodsScope } = {},
): StallFeePlan {
  return {
    id: uid('plan'),
    venueId,
    planLabel,
    locationTier: 'standard',
    goodsScope: 'any',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    validFrom: '2026-01-01',
    validUntil: null,
    observedAt: null,
    verifiedAt: '2026-11-20T10:00:00+08:00',
    verificationLevel: 'staff_verified',
    source: DEMO_SOURCE,
    note: null,
    // 預設「不知道」：與正式資料庫新欄位的預設相同，示意資料要有值時在 extra 明寫
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    components,
    version: 1,
    ...extra,
  };
}

function recruitment(venueId: string, r: Partial<Recruitment> & Pick<Recruitment, 'status'>): Recruitment {
  return {
    id: uid('rec'),
    venueId,
    applyFrom: null,
    applyUntil: null,
    applyMethod: null,
    applyUrl: null,
    selection: null,
    quota: null,
    goodsRestrictions: null,
    foodSafetyReq: null,
    requiredDocuments: [],
    contactNote: null,
    deadlineAt: null,
    resultAnnounceAt: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-20T10:00:00+08:00',
    source: DEMO_SOURCE,
    version: 1,
    ...r,
  };
}

/** 示意場地的 id（攤位清單 src/data/demo/stallLists.ts 也用這組） */
export const DEMO_VENUE_IDS = {
  eastMarket: '7b1c4a10-0001-4000-8000-000000000001',
  northNight: '7b1c4a10-0002-4000-8000-000000000002',
  xitunFair: '7b1c4a10-0003-4000-8000-000000000003',
  nantunEvening: '7b1c4a10-0004-4000-8000-000000000004',
  fengyuanDistrict: '7b1c4a10-0005-4000-8000-000000000005',
  dajiaTemple: '7b1c4a10-0006-4000-8000-000000000006',
  taipingMorning: '7b1c4a10-0007-4000-8000-000000000007',
  daliNight: '7b1c4a10-0008-4000-8000-000000000008',
  shaluEvening: '7b1c4a10-0009-4000-8000-000000000009',
  centralCraft: '7b1c4a10-0010-4000-8000-000000000010',
  wufengMarket: '7b1c4a10-0011-4000-8000-000000000011',
  beitunNight: '7b1c4a10-0012-4000-8000-000000000012',
  eastFarmers: '7b1c4a10-0013-4000-8000-000000000013',
  wuriPaused: '7b1c4a10-0014-4000-8000-000000000014',
  qingshuiClosed: '7b1c4a10-0015-4000-8000-000000000015',
  wuqiClosedByNews: '7b1c4a10-0016-4000-8000-000000000016',
} as const;
const V = DEMO_VENUE_IDS;

const DEMO_MANAGER = '【示意】市場管理委員會';

export const DEMO_VENUES: readonly DemoVenueRecord[] = [
  {
    id: V.eastMarket,
    shortId: 'tc-e01',
    name: '【示意】東區公有零售市場',
    aliases: ['東區市場'],
    venueKind: 'public_market',
    legalBasis: 'public_market',
    districtCode: '66000020',
    address: '臺中市東區示意路 100 號',
    lng: 120.6982,
    lat: 24.1381,
    locationMethod: 'pin',
    description: '同一棟市場早上是早市、傍晚是黃昏市場，兩個時段的攤位分開出租。',
    managerOrg: DEMO_MANAGER,
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'official_confirmed',
    verifiedAt: '2026-11-20T10:00:00+08:00',
    sessions: [
      session('morning_market', daily(1), '06:00', '12:00', { verificationLevel: 'official_confirmed' }),
      session('evening_market', daily(1), '15:30', '19:00', {
        verificationLevel: 'official_confirmed',
        note: '週一全日休市',
      }),
    ],
    feePlans: [
      plan(
        V.eastMarket,
        '早市固定攤位',
        [
          money('rent', 4500, 6000, 'per_month', { note: '依攤位位置不同' }),
          money('management', 500, 500, 'per_month'),
          money('electricity', 30, 30, 'per_lamp', { note: '每燈每營業日' }),
          money('deposit', 10000, 10000, 'one_time', { note: '退租時無息退還' }),
        ],
        {
          stallWidthM: 2,
          stallDepthM: 1.5,
          verificationLevel: 'official_confirmed',
          source: DEMO_EAST_FEE_TABLE,
          powerAvailable: true,
          waterAvailable: true,
          restrictions: '攤位內不可使用桶裝瓦斯',
          note: DEMO_EAST_FEE_NOTE,
        },
      ),
      plan(
        V.eastMarket,
        '黃昏市場臨時攤',
        [money('rent', 300, 400, 'per_operating_day'), money('cleaning', 50, 50, 'per_operating_day')],
        {
          goodsScope: 'food',
          verificationLevel: 'official_confirmed',
          source: DEMO_EAST_FEE_TABLE,
          powerAvailable: true,
          waterAvailable: false,
          note: DEMO_EAST_FEE_NOTE,
        },
      ),
    ],
    recruitments: [
      recruitment(V.eastMarket, {
        status: 'open',
        applyFrom: '2026-11-15',
        applyUntil: '2027-01-01',
        deadlineAt: '2026-12-31T12:00:00+08:00',
        applyMethod: 'onsite',
        selection: 'lottery',
        quota: 6,
        goodsRestrictions: '黃昏市場優先熟食、蔬果',
        foodSafetyReq: '熟食攤需備妥食品業者登錄字號',
        requiredDocuments: ['身分證影本', '食品業者登錄字號（熟食）'],
        contactNote: '洽市場管理委員會辦公室',
        verificationLevel: 'official_confirmed',
      }),
    ],
    goods: ['agri_produce', 'food_staple', 'food_snack', 'daily_goods'],
  },
  {
    id: V.eastFarmers,
    shortId: 'tc-e02',
    name: '【示意】東區假日農夫市集',
    aliases: ['東區農夫市集'],
    venueKind: 'fair_ground',
    legalBasis: 'event_permit',
    districtCode: '66000020',
    address: '臺中市東區示意公園旁廣場',
    lng: 120.6948,
    lat: 24.1352,
    locationMethod: 'pin',
    description: '小農與手作攤為主的週六上午市集。',
    managerOrg: '【示意】農夫市集籌備會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-02T10:00:00+08:00',
    sessions: [session('weekend_fair', weekly(6), '08:00', '12:00')],
    feePlans: [
      plan(V.eastFarmers, '小農攤', [money('rent', 350, 350, 'per_operating_day')], {
        goodsScope: 'other',
        stallWidthM: 2,
        stallDepthM: 2,
        sizeNote: '自備帳篷',
        powerAvailable: false,
        restrictions: '不可用明火；需自備發電機者請先告知主辦',
      }),
    ],
    recruitments: [
      recruitment(V.eastFarmers, {
        status: 'always_open',
        applyMethod: 'online_form',
        selection: 'review',
        goodsRestrictions: '限自產農產品與手作商品',
      }),
    ],
    goods: ['agri_produce', 'agri_flowers', 'crafts_handmade'],
  },
  {
    id: V.northNight,
    shortId: 'tc-n01',
    name: '【示意】北區學區夜市',
    aliases: ['北區夜市'],
    venueKind: 'night_market',
    legalBasis: 'licensed_night_market',
    districtCode: '66000050',
    address: '臺中市北區示意街一段（示意路至示意東路）',
    lng: 120.6815,
    lat: 24.1601,
    locationMethod: 'geocode',
    locationAccuracyM: 176,
    description: '學生客群為主，營業到午夜過後。',
    managerOrg: '【示意】夜市自治會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-09-30T10:00:00+08:00',
    sessions: [
      session('night_market', daily(), '17:00', '01:00', {
        closesNextDay: true,
        verifiedAt: '2026-09-30T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(
        V.northNight,
        '一般攤位',
        [
          money('rent', 800, 1200, 'per_operating_day', { note: '主街較高' }),
          money('cleaning', 100, 100, 'per_operating_day'),
          money('electricity', 50, 50, 'per_lamp', { note: '每燈每晚' }),
          money('association_dues', 1000, 1000, 'per_month'),
          money('deposit', 20000, 20000, 'one_time'),
        ],
        {
          verifiedAt: '2026-10-01T10:00:00+08:00',
          stallWidthM: 2.5,
          stallDepthM: 2,
          note: '新攤要先登記候補，有空位才通知；自治會費每月初收，沒繳清不能續租。',
        },
      ),
    ],
    recruitments: [
      recruitment(V.northNight, {
        status: 'full',
        selection: 'first_come',
        contactNote: '候補登記請洽自治會',
        verifiedAt: '2026-10-01T10:00:00+08:00',
      }),
    ],
    goods: ['food_fried', 'food_grill', 'food_snack', 'drink_tea', 'games'],
  },
  {
    id: V.xitunFair,
    shortId: 'tc-x01',
    name: '【示意】西屯假日創意市集',
    aliases: ['西屯創意市集'],
    venueKind: 'fair_ground',
    legalBasis: 'event_permit',
    districtCode: '66000060',
    address: '臺中市西屯區示意大道二段廣場',
    lng: 120.6282,
    lat: 24.1818,
    locationMethod: 'pin',
    description: '週末文創市集，每月報名、抽籤分配攤位。',
    managerOrg: '【示意】文創市集主辦單位',
    websiteUrl: 'https://example.com/demo-market',
    socialUrl: 'https://example.com/demo-social',
    contactPhone: '04-0000-0000 轉 123',
    verificationLevel: 'official_confirmed',
    verifiedAt: '2026-11-25T10:00:00+08:00',
    sessions: [
      session('weekend_fair', weekly(6, 7), '14:00', '21:00', {
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-11-25T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(
        V.xitunFair,
        '標準攤位（2×2 公尺）',
        [
          money('rent', 600, 600, 'per_operating_day'),
          money('application', 200, 200, 'one_time', { note: '每月報名一次' }),
          pct(5, 8, '依當日營業額'),
        ],
        {
          goodsScope: 'non_food',
          stallWidthM: 2,
          stallDepthM: 2,
          verificationLevel: 'official_confirmed',
          verifiedAt: '2026-11-25T10:00:00+08:00',
        },
      ),
    ],
    recruitments: [
      recruitment(V.xitunFair, {
        status: 'open',
        applyFrom: '2026-11-20',
        applyUntil: '2026-12-11',
        deadlineAt: '2026-12-10T17:00:00+08:00',
        resultAnnounceAt: '2026-12-15T12:00:00+08:00',
        applyMethod: 'online_form',
        applyUrl: 'https://example.com/demo-apply',
        selection: 'lottery',
        quota: 40,
        goodsRestrictions: '不收食品攤',
        requiredDocuments: ['商品照片 3 張'],
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-11-25T10:00:00+08:00',
      }),
    ],
    goods: ['crafts_creative', 'crafts_handmade', 'apparel_accessories'],
  },
  {
    id: V.nantunEvening,
    shortId: 'tc-s01',
    name: '【示意】南屯黃昏市場',
    // 從名稱看不出來的別名（正式資料很常見：名冊寫路名、大家叫另一個名字）：搜尋結果與場地頁的「又稱」靠這一筆測
    aliases: ['示意樹下市場'],
    venueKind: 'public_market',
    legalBasis: 'unknown',
    districtCode: '66000070',
    address: '臺中市南屯區示意路 50 號',
    lng: 120.6195,
    lat: 24.1402,
    locationMethod: 'pin',
    description: '社區型黃昏市場。攤位費資料已超過半年未確認。',
    managerOrg: null,
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'community_reported',
    verifiedAt: '2025-12-01T10:00:00+08:00',
    sessions: [
      session('evening_market', daily(7), '15:00', '19:30', {
        verificationLevel: 'community_reported',
        verifiedAt: '2025-12-01T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(V.nantunEvening, '固定攤', [money('rent', 3000, 3000, 'per_month')], {
        verificationLevel: 'community_reported',
        verifiedAt: '2025-12-01T10:00:00+08:00',
        observedAt: '2025-11-28',
      }),
    ],
    recruitments: [],
    goods: ['agri_produce', 'food_snack'],
  },
  {
    id: V.fengyuanDistrict,
    shortId: 'tc-f01',
    name: '【示意】豐原廟東商圈',
    aliases: ['廟東商圈'],
    venueKind: 'shopping_district',
    legalBasis: 'unknown',
    districtCode: '66000090',
    address: '臺中市豐原區示意街',
    lng: 120.7388,
    lat: 24.2512,
    locationMethod: 'pin',
    description: '商圈騎樓攤位，抽成制。資料已超過一年未確認。',
    managerOrg: '【示意】商圈發展協會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'unverified',
    verifiedAt: '2024-05-01T10:00:00+08:00',
    sessions: [
      session('daytime_market', daily(), '10:00', '22:00', {
        verificationLevel: 'unverified',
        verifiedAt: '2024-05-01T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(
        V.fengyuanDistrict,
        '騎樓攤位',
        [money('management', 2000, 2000, 'per_month'), pct(10, 15)],
        { verificationLevel: 'unverified', verifiedAt: '2024-05-01T10:00:00+08:00' },
      ),
    ],
    recruitments: [
      recruitment(V.fengyuanDistrict, {
        status: 'not_announced',
        verificationLevel: 'unverified',
        verifiedAt: '2024-05-01T10:00:00+08:00',
      }),
    ],
    goods: ['food_snack', 'food_dessert', 'drink_tea'],
  },
  {
    id: V.dajiaTemple,
    shortId: 'tc-d01',
    name: '【示意】大甲宮前廟會市集',
    aliases: [],
    venueKind: 'temple',
    legalBasis: 'private_land',
    districtCode: '66000110',
    address: '臺中市大甲區示意路宮前廣場',
    lng: 120.6252,
    lat: 24.3462,
    locationMethod: 'pin',
    description: '農曆初一、十五在廟前廣場擺攤，按檔收費。',
    managerOrg: '【示意】宮廟管理委員會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-08-15T10:00:00+08:00',
    sessions: [
      session('temple_fair', lunar(1, 15), '08:00', '17:00', { verifiedAt: '2026-08-15T10:00:00+08:00' }),
    ],
    feePlans: [
      plan(V.dajiaTemple, '廟埕攤位', [money('rent', 1500, 1500, 'per_event')], {
        verifiedAt: '2026-08-15T10:00:00+08:00',
      }),
    ],
    recruitments: [
      recruitment(V.dajiaTemple, {
        status: 'not_announced',
        contactNote: '大型慶典前約一個月公告',
        verifiedAt: '2026-08-15T10:00:00+08:00',
      }),
    ],
    goods: ['food_snack', 'games', 'other'],
  },
  {
    id: V.taipingMorning,
    shortId: 'tc-t01',
    name: '【示意】太平早市',
    aliases: [],
    venueKind: 'public_market',
    legalBasis: 'public_market',
    districtCode: '66000270',
    address: '臺中市太平區示意路 8 號',
    lng: 120.7709,
    lat: 24.1265,
    locationMethod: 'pin',
    description: '市場清單只寫「早市」，哪幾天、幾點開市還沒有查到。',
    managerOrg: DEMO_MANAGER,
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-10T10:00:00+08:00',
    // 只知道是早市，不知道哪幾天、幾點：正式資料有四百多個場地是這樣（名冊只寫「早市」「夜市」；ADR-0017 補充三十八）。
    // 分類裡找得到、用星期篩選找不到、攤位費換算不成每營業日，三種情況都要走得到。不要補時間進來
    sessions: [
      session('morning_market', { kind: 'unknown' }, null, null, {
        verificationLevel: 'unverified',
        verifiedAt: null,
        note: '【示意】市場清單只寫「早市」，沒有寫哪幾天、幾點，請先向管理單位確認。',
      }),
    ],
    feePlans: [
      plan(V.taipingMorning, '週租攤位', [money('rent', 1200, 1500, 'per_week')], {
        verifiedAt: '2026-11-10T10:00:00+08:00',
      }),
    ],
    recruitments: [],
    goods: ['agri_produce', 'food_staple'],
  },
  {
    id: V.daliNight,
    shortId: 'tc-l01',
    name: '【示意】大里週三週六夜市',
    aliases: ['大里夜市'],
    venueKind: 'night_market',
    legalBasis: 'vendor_zone',
    districtCode: '66000280',
    address: '臺中市大里區示意路空地（夜市專用區）',
    lng: 120.6942,
    lat: 24.0982,
    locationMethod: 'pin',
    description: '每週三、六營業的流動夜市。',
    managerOrg: '【示意】夜市主辦單位',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-18T10:00:00+08:00',
    sessions: [
      session('night_market', weekly(3, 6), '17:30', '00:30', {
        closesNextDay: true,
        verifiedAt: '2026-11-18T10:00:00+08:00',
        source: DEMO_DALI_PHONE,
      }),
    ],
    feePlans: [
      plan(
        V.daliNight,
        '一般攤位',
        [money('rent', 700, 900, 'per_operating_day'), money('deposit', 5000, 5000, 'one_time')],
        { verifiedAt: '2026-11-18T10:00:00+08:00', source: DEMO_DALI_NOTICE },
      ),
    ],
    recruitments: [
      recruitment(V.daliNight, {
        status: 'open',
        applyMethod: 'phone',
        selection: 'first_come',
        quota: 10,
        contactNote: '電話洽主辦單位',
        verifiedAt: '2026-11-18T10:00:00+08:00',
        source: DEMO_DALI_NOTICE,
      }),
    ],
    goods: ['food_fried', 'food_grill', 'games', 'apparel_clothing'],
  },
  {
    id: V.shaluEvening,
    shortId: 'tc-h01',
    name: '【示意】沙鹿黃昏市場',
    aliases: [],
    venueKind: 'public_market',
    legalBasis: 'public_market',
    districtCode: '66000130',
    address: '臺中市沙鹿區示意路 20 號',
    lng: 120.5851,
    lat: 24.2351,
    locationMethod: 'pin',
    description: '名稱看得出是黃昏市場，但營業時間與攤位費還沒有查到。',
    managerOrg: DEMO_MANAGER,
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-10-20T10:00:00+08:00',
    // 只有位置和管理單位，沒有營業時間、攤位費、可擺類別：正式資料最常見的樣子（2026-12-25：1,153 個場地裡
    // 651 個沒有營業時間、1,071 個沒有攤位費、沒有一個登記類別）。示意資料原本每個營業中的場地三樣都有，
    // 分類磚漏算、設了條件就消失、卡片寫「攤位費見詳情」點進去卻沒有，網頁預覽和 e2e 都走不到。不要補資料進來
    sessions: [],
    feePlans: [],
    recruitments: [],
    goods: [],
  },
  {
    id: V.centralCraft,
    shortId: 'tc-c01',
    name: '【示意】中區綠川文創市集',
    aliases: ['綠川市集'],
    venueKind: 'fair_ground',
    legalBasis: 'event_permit',
    districtCode: '66000010',
    address: '臺中市中區示意河岸步道',
    lng: 120.6812,
    lat: 24.1409,
    locationMethod: 'pin',
    description: '週末河岸文創市集，週五白天另有平日場。',
    managerOrg: '【示意】文創市集主辦單位',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'official_confirmed',
    verifiedAt: '2026-11-28T10:00:00+08:00',
    // 兩個營業時段都屬於「其他」分類磚（假日市集＋日間市場）：「其他」磚要以不重複場地計數，
    // 中區的「其他」是 1 不是 2（APP_SPEC §4.3；e2e/county-districts.spec.ts 驗磚數＝點磚後的清單筆數）。
    // 刻意不用 session_type「其他」：示意資料要留一個沒有任何縣市的時段，首頁 e2e 才驗得到「標記消失並說明」
    sessions: [
      session('weekend_fair', weekly(6, 7), '11:00', '19:00', {
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-11-28T10:00:00+08:00',
      }),
      session('daytime_market', weekly(5), '11:00', '17:00', {
        note: '週五平日場',
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-11-28T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(
        V.centralCraft,
        '文創攤位',
        [money('rent', 500, 500, 'per_operating_day'), money('deposit', 2000, 2000, 'one_time')],
        { goodsScope: 'non_food', verificationLevel: 'official_confirmed', verifiedAt: '2026-11-28T10:00:00+08:00' },
      ),
    ],
    recruitments: [
      recruitment(V.centralCraft, {
        status: 'always_open',
        applyMethod: 'online_form',
        applyUrl: 'https://example.com/demo-craft',
        selection: 'review',
        verificationLevel: 'official_confirmed',
        verifiedAt: '2026-11-28T10:00:00+08:00',
      }),
    ],
    goods: ['crafts_creative', 'crafts_handmade', 'apparel_accessories'],
  },
  {
    id: V.wufengMarket,
    shortId: 'tc-w01',
    name: '【示意】霧峰公有市場',
    aliases: [],
    venueKind: 'public_market',
    legalBasis: 'public_market',
    districtCode: '66000260',
    address: '臺中市霧峰區示意路 3 號',
    lng: 120.7015,
    lat: 24.0612,
    locationMethod: 'pin',
    description:
      '這裡是市場改建期間的中繼市場，2025 年 9 月搬過來，預計 2028 年搬回新大樓。攤位按季繳費；搬回去以後攤位怎麼分配，管理單位還沒公告，想長期擺攤請先打電話問清楚。',
    managerOrg: DEMO_MANAGER,
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-03-01T10:00:00+08:00',
    sessions: [session('morning_market', daily(1), '06:00', '13:00', { verifiedAt: '2026-03-01T10:00:00+08:00' })],
    // 休市（APP_SPEC §4.4：場地頁列今天起 60 天內的）：去年春節（已結束，不列）、一天的清潔消毒（沒有記錄來源）、
    // 今年春節（除夕到初四；與 seed 03 的示意休市同一段日期）、5 月兩天清潔日（說明一字不差，場地頁只寫一次）
    closures: [
      {
        id: '7b1c4a10-0011-4000-8000-0000000c0001',
        from: '2026-02-16',
        until: '2026-02-21',
        reason: 'lunar_new_year',
        note: '示意：除夕到初四休市',
        source: DEMO_SOURCE,
      },
      {
        id: '7b1c4a10-0011-4000-8000-0000000c0002',
        from: '2027-01-20',
        until: '2027-01-21',
        reason: 'other',
        note: '示意：全場清潔消毒，隔天照常營業',
        source: null,
      },
      {
        id: '7b1c4a10-0011-4000-8000-0000000c0003',
        from: '2027-02-05',
        until: '2027-02-10',
        reason: 'lunar_new_year',
        note: '示意：除夕到初四休市，初五起照常營業',
        source: DEMO_WUFENG_CLOSURE_NOTICE,
      },
      {
        id: '7b1c4a10-0011-4000-8000-0000000c0004',
        from: '2027-05-12',
        until: '2027-05-13',
        reason: 'other',
        note: DEMO_WUFENG_CLEANING_NOTE,
        source: DEMO_WUFENG_CLEANING_NOTICE,
      },
      {
        id: '7b1c4a10-0011-4000-8000-0000000c0005',
        from: '2027-05-26',
        until: '2027-05-27',
        reason: 'other',
        note: DEMO_WUFENG_CLEANING_NOTE,
        source: DEMO_WUFENG_CLEANING_NOTICE,
      },
    ],
    feePlans: [
      plan(V.wufengMarket, '季租攤位', [money('rent', 9000, 9000, 'per_quarter')], {
        verifiedAt: '2026-03-01T10:00:00+08:00',
      }),
    ],
    recruitments: [],
    goods: ['agri_produce', 'food_staple', 'daily_goods'],
  },
  {
    id: V.beitunNight,
    shortId: 'tc-b01',
    name: '【示意】北屯週間夜市',
    aliases: [],
    venueKind: 'night_market',
    legalBasis: 'licensed_night_market',
    districtCode: '66000080',
    address: '臺中市北屯區示意路夜市專用區',
    lng: 120.7215,
    lat: 24.1803,
    locationMethod: 'pin',
    description: '每週一、四營業的夜市。',
    managerOrg: '【示意】夜市自治會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-05T10:00:00+08:00',
    sessions: [
      session('night_market', weekly(1, 4), '17:00', '00:00', {
        closesNextDay: true,
        verifiedAt: '2026-11-05T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(
        V.beitunNight,
        '一般攤位',
        [money('rent', 650, 850, 'per_operating_day'), money('electricity', 40, 40, 'per_lamp')],
        { verifiedAt: '2026-11-05T10:00:00+08:00' },
      ),
    ],
    recruitments: [
      recruitment(V.beitunNight, {
        status: 'open',
        applyMethod: 'line',
        selection: 'first_come',
        contactNote: '加入自治會官方帳號詢問（示意）',
        verifiedAt: '2026-11-05T10:00:00+08:00',
      }),
    ],
    goods: ['food_fried', 'food_snack', 'drink', 'games'],
  },
  // ---- 暫停營業／已歇業（APP_SPEC §4.4「狀態處理」）：地圖、找攤位、各區數量都不列，
  //      照名稱搜得到（標狀態、排最後），也能從收藏或連結打開。招商附報名網址：暫停營業保留「前往報名頁面」但加提醒，
  //      已歇業不顯示（E2E：e2e/venue-closure.spec.ts） ----
  {
    id: V.wuriPaused,
    shortId: 'tc-u01',
    name: '【示意】烏日河濱假日市集',
    aliases: [],
    venueKind: 'fair_ground',
    legalBasis: 'event_permit',
    districtCode: '66000230',
    address: '臺中市烏日區示意路河濱公園',
    lng: 120.6235,
    lat: 24.1047,
    locationMethod: 'pin',
    description: '週六、日營業的河濱市集；示意「暫停營業」的場地（例：場地整修）。',
    managerOrg: '【示意】河濱市集籌備會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'staff_verified',
    verifiedAt: '2026-11-28T10:00:00+08:00',
    status: 'temporarily_closed',
    sessions: [session('weekend_fair', weekly(6, 7), '10:00', '18:00')],
    feePlans: [
      plan(V.wuriPaused, '假日攤位', [money('rent', 600, 600, 'per_operating_day')], {
        verifiedAt: '2026-10-01T10:00:00+08:00',
      }),
    ],
    recruitments: [
      recruitment(V.wuriPaused, {
        status: 'always_open',
        applyMethod: 'online_form',
        applyUrl: 'https://example.com/demo-riverside',
        selection: 'review',
        verifiedAt: '2026-10-01T10:00:00+08:00',
      }),
    ],
    goods: ['food_snack', 'drink', 'crafts_handmade'],
  },
  {
    id: V.qingshuiClosed,
    shortId: 'tc-q01',
    name: '【示意】清水港區夜市',
    aliases: [],
    venueKind: 'night_market',
    legalBasis: 'licensed_night_market',
    districtCode: '66000120',
    address: '臺中市清水區示意路港區廣場',
    lng: 120.5689,
    lat: 24.2654,
    locationMethod: 'pin',
    description: '示意「已歇業」的夜市：資料保留作歷史參考。',
    managerOrg: '【示意】夜市自治會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'official_confirmed',
    verifiedAt: '2026-11-25T10:00:00+08:00',
    status: 'permanently_closed',
    sessions: [
      session('night_market', weekly(3, 6), '17:00', '00:00', {
        closesNextDay: true,
        verifiedAt: '2026-09-01T10:00:00+08:00',
      }),
    ],
    feePlans: [
      plan(V.qingshuiClosed, '一般攤位', [money('rent', 700, 900, 'per_operating_day')], {
        verifiedAt: '2026-09-01T10:00:00+08:00',
      }),
    ],
    recruitments: [
      recruitment(V.qingshuiClosed, {
        status: 'always_open',
        applyMethod: 'online_form',
        applyUrl: 'https://example.com/demo-harbor',
        selection: 'first_come',
        verifiedAt: '2026-09-01T10:00:00+08:00',
      }),
    ],
    goods: ['food_fried', 'food_snack', 'drink'],
  },
  // ---- 照新聞報導標的已歇業（寫入包的歇業註記，ADR-0017 補充二十六）：沒有人打電話或到現場確認過，
  //      橫幅最後一行寫依據、不寫確認日期（E2E：e2e/venue-closure.spec.ts） ----
  {
    id: V.wuqiClosedByNews,
    shortId: 'tc-q02',
    name: '【示意】梧棲海堤夜市',
    aliases: [],
    venueKind: 'night_market',
    legalBasis: 'licensed_night_market',
    districtCode: '66000140',
    address: '臺中市梧棲區示意路海堤旁',
    lng: 120.5268,
    lat: 24.2503,
    // 已歇業又是大概位置：場地頁不該再寫「攤位可能在周圍…」
    locationMethod: 'geocode',
    locationAccuracyM: 200,
    description: '示意「照新聞報導標成已歇業」的夜市：還沒有人打電話或到現場確認。',
    managerOrg: '【示意】夜市自治會',
    websiteUrl: null,
    socialUrl: null,
    verificationLevel: 'unverified',
    verifiedAt: null,
    source: DEMO_WUQI_CLOSURE_NEWS,
    status: 'permanently_closed',
    sessions: [session('night_market', weekly(5), '17:00', '23:00', { verificationLevel: 'unverified', verifiedAt: null })],
    feePlans: [],
    recruitments: [],
    goods: ['food_snack', 'drink'],
  },
];
