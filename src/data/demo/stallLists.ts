/**
 * 【示意】攤位清單（ADR-0020；虛構，僅供介面展示，上線前清除）。
 *
 * 與 supabase/seed/03_demo_taichung.sql 的四份清單是同一組內容（種類、是否完整、資料日期、攤數、營業項目；
 * src/services/repositories/__tests__/stallLists.test.ts 會比對），「我要賣地瓜球」剛好分成四種情況：
 *   清冊上有人賣：北區學區夜市（完整的逐攤清單：地瓜球 2 攤＋黃金地瓜球 1 攤；臺式香腸可測台／臺互通）
 *   清冊上沒有寫到：南屯黃昏市場（完整的逐攤清單；13 項，超過場地頁先列的 10 項，可測「顯示全部」）
 *   資料看不出來：西屯假日創意市集（只列出部分攤位）、東區公有零售市場（分類攤數）
 *   還沒有攤位清單：其他示意場地
 * 場地名稱與 seed 03 不同（兩邊各自的示意場地），清單內容相同。
 */
import type { StallListSource, VenueStallList } from '@/types/domain';

import { DEMO_VENUE_IDS as V } from './venues';

/** 示意資料模式的一份清單：場地頁回傳的內容＋屬於哪個場地 */
export type DemoStallListRecord = VenueStallList & { venueId: string };

/** 清單的來源（與場地的示意來源同一份） */
export const DEMO_STALL_LIST_SOURCE: StallListSource = {
  title: '示意資料（非真實）',
  publisher: '攤販人生',
  url: null,
  license: 'unknown',
  attributionText: '示意資料，僅供介面展示',
  retrievedAt: '2026-11-01T00:00:00+08:00',
};

/** 與 seed 03 相同（保留給文件用的 example.org，不是真的資料集） */
const DATASET_URL = 'https://example.org/demo/stall-lists';

function list(
  id: string,
  venueId: string,
  kind: VenueStallList['kind'],
  isComplete: boolean,
  asOf: string,
  vacantStalls: number | null,
  items: [label: string, stallCount: number][],
): DemoStallListRecord {
  return {
    id,
    venueId,
    kind,
    isComplete,
    asOf,
    // 逐攤清單的總攤數＝各項加總；分類攤數的示意資料也剛好加總（與 seed 03 相同）
    totalStalls: items.reduce((n, [, c]) => n + c, 0),
    vacantStalls,
    // seed 03 沒寫驗證等級（資料表預設 unverified）
    verificationLevel: 'unverified',
    verifiedAt: null,
    datasetUrl: DATASET_URL,
    source: DEMO_STALL_LIST_SOURCE,
    items: items.map(([label, stallCount]) => ({ label, stallCount })),
  };
}

export const DEMO_STALL_LISTS: readonly DemoStallListRecord[] = [
  list('7b1c4a10-5711-4000-8000-000000000001', V.northNight, 'items', true, '2026-10-01', 1, [
    ['雞排', 3],
    ['地瓜球', 2],
    ['珍珠奶茶', 2],
    ['臭豆腐', 2],
    ['黃金地瓜球', 1],
    ['烤玉米', 1],
    ['臺式香腸', 1],
  ]),
  list('7b1c4a10-5711-4000-8000-000000000002', V.nantunEvening, 'items', true, '2026-09-15', 2, [
    ['蔬菜', 6],
    ['水果', 4],
    ['豬肉', 3],
    ['魚貨', 2],
    ['麵食', 2],
    ['雞肉', 2],
    ['熟食', 2],
    ['豆製品', 1],
    ['醬菜', 1],
    ['南北貨', 1],
    ['花卉', 1],
    ['滷味', 1],
    ['便當', 1],
  ]),
  list('7b1c4a10-5711-4000-8000-000000000003', V.xitunFair, 'items', false, '2026-08-01', null, [
    ['蚵仔煎', 1],
    ['大腸包小腸', 1],
    ['芒果冰', 1],
  ]),
  list('7b1c4a10-5711-4000-8000-000000000004', V.eastMarket, 'categories', true, '2026-06-30', 3, [
    ['蔬菜', 12],
    ['熟食', 9],
    ['水果', 8],
    ['豬肉', 6],
    ['水產', 5],
  ]),
];
