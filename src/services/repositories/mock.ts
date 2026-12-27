/**
 * MockVenueRepository：讀 src/data/demo 的示意資料。查詢規則在 local.ts（和資料庫的 RPC、視圖一致）。
 * 未設定 Supabase 環境變數時使用，Expo Go 直接可測，單元測試也用它。
 *
 * 離線（isOnline 回 false）：等完延遲後回「連不上伺服器」（status 0），和 Supabase 版離線時一樣（ADR-0016 §4）
 */
import { GOODS_BY_CODE } from '@/constants/goodsCategories';
import { DEMO_STALL_LISTS, type DemoStallListRecord } from '@/data/demo/stallLists';
import { DEMO_SOURCE, DEMO_VENUES, type DemoVenueRecord } from '@/data/demo/venues';
import { getCounty, getDistrict } from '@/features/map/adminAreas';
import type { GoodsCategory, VenueDetail } from '@/types/domain';

import { LocalVenueRepository, currentFields } from './local';
import { RepositoryError, RequestAbortedError } from './types';

export interface MockRepositoryOptions {
  /** 模擬網路延遲（毫秒），測試時設 0 */
  latencyMs?: number;
  /** 計算時效用的「現在」；預設為呼叫當下 */
  now?: () => Date;
  venues?: readonly DemoVenueRecord[];
  /** 攤位清單；預設 src/data/demo/stallLists.ts */
  stallLists?: readonly DemoStallListRecord[];
  /**
   * 目前有沒有網路；預設一律有（單元測試不受影響）。
   * App 由 src/services/repositories/index.ts 傳入 onlineManager：網頁預覽關掉網路時，示意資料也讀不到，
   * 才看得到離線畫面、e2e 才測得到（ADR-0016 §4）。
   */
  isOnline?: () => boolean;
}

export function buildDemoDetail(v: DemoVenueRecord, now: Date): VenueDetail {
  const district = getDistrict(v.districtCode);
  const countyCode = v.districtCode.slice(0, 5);
  const county = getCounty(countyCode);
  const goods = v.goods
    .map((code) => GOODS_BY_CODE.get(code))
    .filter((g): g is GoodsCategory => Boolean(g));
  return {
    id: v.id,
    shortId: v.shortId,
    name: v.name,
    venueKind: v.venueKind,
    legalBasis: v.legalBasis,
    status: v.status ?? 'published',
    isDemo: true,
    countyCode,
    countyName: county?.name ?? '',
    districtCode: v.districtCode,
    districtName: district?.name ?? '',
    address: v.address,
    lng: v.lng,
    lat: v.lat,
    ...currentFields(v, now),
    verificationLevel: v.verificationLevel,
    verifiedAt: v.verifiedAt,
    aliases: v.aliases,
    description: v.description,
    managerOrg: v.managerOrg,
    websiteUrl: v.websiteUrl,
    socialUrl: v.socialUrl,
    contactPhone: v.contactPhone ?? null,
    locationMethod: v.locationMethod,
    locationAccuracyM: v.locationAccuracyM ?? null,
    source: v.source ?? DEMO_SOURCE,
    sessions: v.sessions,
    closures: v.closures ?? [],
    feePlans: v.feePlans,
    recruitments: v.recruitments,
    goods,
    // 示意資料不能修改（沒有寫入），版本號固定 1
    version: 1,
    // 示意資料的位置都在區界內
    needsReview: false,
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new RequestAbortedError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new RequestAbortedError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockVenueRepository extends LocalVenueRepository {
  readonly mode = 'mock' as const;
  private readonly latencyMs: number;
  private readonly records: readonly DemoVenueRecord[];
  private readonly demoStallLists: readonly DemoStallListRecord[];
  private readonly isOnline: () => boolean;

  constructor(opts: MockRepositoryOptions = {}) {
    super(opts.now ?? (() => new Date()));
    this.latencyMs = opts.latencyMs ?? 120;
    this.records = opts.venues ?? DEMO_VENUES;
    this.demoStallLists = opts.stallLists ?? DEMO_STALL_LISTS;
    this.isOnline = opts.isOnline ?? (() => true);
  }

  /** 模擬一次網路往返：等延遲（可取消），離線時和真的 fetch 一樣失敗（supabase-js 離線時回 status 0） */
  protected async ready(signal?: AbortSignal): Promise<void> {
    await sleep(this.latencyMs, signal);
    if (!this.isOnline()) throw new RepositoryError('TypeError: Network request failed', 0, null);
  }

  protected visible(): VenueDetail[] {
    const now = this.now();
    return this.records.map((r) => buildDemoDetail(r, now));
  }

  protected stallLists(): readonly DemoStallListRecord[] {
    return this.demoStallLists;
  }
}
