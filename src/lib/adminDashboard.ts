/**
 * 管理首頁（admin_dashboard_stats）：解析伺服器回傳、算出上線門檻進度與要處理的提醒（純函式）。
 *
 * 上線門檻（APP_SPEC §2.4，數字由伺服器的 targets 一起回傳，App 不寫死第二份）；一次算一個縣市
 * （「管理的縣市」，預設臺中市，#183；哪個縣市看伺服器回傳的 countyCode）：
 *   1. 這個縣市已發佈、非示意、合法性已查證的場地 ≥ 150
 *   2. 其中 ≥ 80% 的營業時段、攤位費、招商三項都在 30 天內確認
 *   3. 每個場地都有來源
 * 百分比一律無條件捨去（79.9% 顯示 79%）：不讓「差一點」看起來像已達標。
 * 這裡只算資料門檻；上線前還要完成 ROADMAP 其他項目（各頁驗收、隱私權政策網址），畫面會一併提醒。
 */
import type { VenueListLink } from '@/lib/adminVenueList';
import { formatTaipeiDateTime } from '@/lib/datetime';

export interface DashboardStats {
  countyCode: string;
  asOf: string;
  targets: { venues: number; completeRatio: number; windowDays: number };
  published: number;
  publishedUnknownLegal: number;
  targetVenues: number;
  completeFresh: number;
  withSource: number;
  drafts: number;
  needsReview: number;
  /**
   * 其中位置是估計的（還沒確認，不能發佈；migration 20261206000001）。
   * 比這支 App 舊的伺服器沒有這個欄位：當成 0（提醒照舊的說法，發佈仍由伺服器擋）
   */
  needsReviewEstimated: number;
  demoVenues: number;
  toUpdate: { venueCore: number; venueSession: number; stallFee: number; recruitment: number; total: number };
  latestImport: {
    entityType: string;
    fileName: string | null;
    status: string;
    totalRows: number;
    appliedRows: number;
    errorRows: number;
    createdAt: string;
  } | null;
}

export class DashboardFormatError extends Error {
  constructor(field: string) {
    super(`管理首頁的資料格式不對（${field}）`);
    this.name = 'DashboardFormatError';
  }
}

type Obj = Record<string, unknown>;

function obj(v: unknown, field: string): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new DashboardFormatError(field);
  return v as Obj;
}

/** 非負整數（count(*) 一定是整數） */
function count(o: Obj, key: string, field = key): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new DashboardFormatError(field);
  return v;
}

function text(o: Obj, key: string, field = key): string {
  const v = o[key];
  if (typeof v !== 'string' || v.length === 0) throw new DashboardFormatError(field);
  return v;
}

export function parseDashboardStats(raw: unknown): DashboardStats {
  const o = obj(raw, '整體');
  const t = obj(o.targets, 'targets');
  const ratio = t.complete_ratio;
  if (typeof ratio !== 'number' || !(ratio > 0 && ratio <= 1)) throw new DashboardFormatError('targets.complete_ratio');
  const u = obj(o.to_update, 'to_update');
  const li = o.latest_import == null ? null : obj(o.latest_import, 'latest_import');
  const needsReview = count(o, 'needs_review');
  const needsReviewEstimated = o.needs_review_estimated === undefined ? 0 : count(o, 'needs_review_estimated');
  // 估計的是「位置要確認」的一部分：比總數多就是伺服器算錯了，不顯示說不通的提醒
  if (needsReviewEstimated > needsReview) throw new DashboardFormatError('needs_review_estimated');
  return {
    countyCode: text(o, 'county_code'),
    asOf: text(o, 'as_of'),
    targets: {
      venues: count(t, 'venues', 'targets.venues'),
      completeRatio: ratio,
      windowDays: count(t, 'window_days', 'targets.window_days'),
    },
    published: count(o, 'published'),
    publishedUnknownLegal: count(o, 'published_unknown_legal'),
    targetVenues: count(o, 'target_venues'),
    completeFresh: count(o, 'complete_fresh'),
    withSource: count(o, 'with_source'),
    drafts: count(o, 'drafts'),
    needsReview,
    needsReviewEstimated,
    demoVenues: count(o, 'demo_venues'),
    toUpdate: {
      venueCore: count(u, 'venue_core', 'to_update.venue_core'),
      venueSession: count(u, 'venue_session', 'to_update.venue_session'),
      stallFee: count(u, 'stall_fee', 'to_update.stall_fee'),
      recruitment: count(u, 'recruitment', 'to_update.recruitment'),
      total: count(u, 'total', 'to_update.total'),
    },
    latestImport: li
      ? {
          entityType: text(li, 'entity_type', 'latest_import.entity_type'),
          fileName: typeof li.file_name === 'string' && li.file_name ? li.file_name : null,
          status: text(li, 'status', 'latest_import.status'),
          totalRows: count(li, 'total_rows', 'latest_import.total_rows'),
          appliedRows: count(li, 'applied_rows', 'latest_import.applied_rows'),
          errorRows: count(li, 'error_rows', 'latest_import.error_rows'),
          createdAt: text(li, 'created_at', 'latest_import.created_at'),
        }
      : null,
  };
}

/**
 * 「位置要確認」的提醒：在行政區界外（系統先歸到最近的區）與位置是估計的（匯入時用門牌推算、確認前不能發佈）
 * 要做的事不一樣，分開說
 */
function needsReviewText(total: number, estimated: number, label: string): string {
  const outside = total - estimated;
  if (estimated === 0) {
    return `${total} 個場地的位置在行政區界外，系統先歸到最近的區：按「${label}」一個一個打開，在「位置」按「位置沒錯」、「改位置」或「改行政區」。`;
  }
  const fix = '在「位置」用「改位置」放到正確的地方，或確認沒錯後按「位置沒錯」';
  if (outside === 0) {
    return `${estimated} 個場地的位置是估計的（匯入時用附近門牌推算），還沒確認、不能發佈：按「${label}」一個一個打開，${fix}。`;
  }
  return (
    `${total} 個場地的位置要確認：${estimated} 個是估計的（還沒確認、不能發佈），${outside} 個在行政區界外（系統先歸到最近的區）。` +
    `按「${label}」一個一個打開，${fix}；區不對的按「改行政區」。`
  );
}

/** 0.799 → 79（無條件捨去；加極小值修正 0.29 × 100 = 28.999… 這類浮點誤差） */
export function floorPercent(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  return Math.min(100, Math.floor(ratio * 100 + 1e-9));
}

export interface ThresholdItem {
  key: 'venues' | 'complete' | 'sources';
  label: string;
  value: string;
  detail: string;
  met: boolean;
  /** 進度條（0–1） */
  progress: number;
}

/** 提醒下方的按鈕要打開哪裡：篩選好的場地清單，或「一次發佈草稿」 */
export type DashboardLink =
  | { label: string; to: 'venue_list'; filters: VenueListLink }
  | { label: string; to: 'bulk_publish' };

export interface DashboardAlert {
  key: 'unknown_legal' | 'demo' | 'needs_review' | 'missing_source' | 'drafts';
  tone: 'danger' | 'warning';
  text: string;
  /**
   * 提醒下方的按鈕（文字裡說「按「label」」，兩邊要一致）。
   * 示意資料、來源 App 還改不了，那兩則沒有按鈕
   */
  link?: DashboardLink;
}

export interface DashboardView {
  /** 三項資料門檻都達成 */
  dataReady: boolean;
  headline: string;
  items: ThresholdItem[];
  alerts: DashboardAlert[];
  counts: { key: 'published' | 'drafts' | 'to_update'; label: string; value: number; hint: string }[];
  latestImport: string | null;
  asOfText: string;
}

const ENTITY_LABELS: Readonly<Record<string, string>> = {
  venues: '場地',
  venue_sessions: '營業時段',
  stall_fee_plans: '攤位費',
};

const IMPORT_STATUS_LABELS: Readonly<Record<string, string>> = {
  uploaded: '已上傳、還沒套用',
  validated: '已檢查、還沒套用',
  applying: '套用到一半（可以從剩下的列繼續）',
  applied: '已完成',
  failed: '失敗',
};

/** 要再確認幾個場地才達到比例門檻（整數運算，不受浮點誤差影響） */
export function completeNeeded(stats: Pick<DashboardStats, 'targetVenues' | 'completeFresh' | 'targets'>): number {
  const required = Math.ceil(stats.targetVenues * stats.targets.completeRatio - 1e-9);
  return Math.max(0, required - stats.completeFresh);
}

export function buildDashboardView(s: DashboardStats): DashboardView {
  const goal = s.targets.venues;
  const base = s.targetVenues;
  const venuesMet = base >= goal;
  const needed = completeNeeded(s);
  const completeMet = base > 0 && needed === 0;
  const missingSource = Math.max(0, base - s.withSource);
  const sourcesMet = base > 0 && missingSource === 0;
  const goalPct = floorPercent(s.targets.completeRatio);
  const days = s.targets.windowDays;

  const items: ThresholdItem[] = [
    {
      key: 'venues',
      label: '已發佈、合法性已查證的場地',
      value: `${base}／${goal}`,
      detail: venuesMet ? '已達標' : `還差 ${goal - base} 個`,
      met: venuesMet,
      progress: goal > 0 ? Math.min(1, base / goal) : 0,
    },
    {
      key: 'complete',
      label: `時段、攤費、招商都在 ${days} 天內確認`,
      value: base > 0 ? `${s.completeFresh}／${base}（${floorPercent(s.completeFresh / base)}%）` : '—',
      detail: completeMet
        ? `已達標（目標 ${goalPct}%）`
        : base > 0
          ? `目標 ${goalPct}%，還要再確認 ${needed} 個場地`
          : '先建立並發佈場地',
      met: completeMet,
      progress: base > 0 ? Math.min(1, s.completeFresh / base) : 0,
    },
    {
      key: 'sources',
      label: '每個場地都有來源',
      value: base === 0 ? '—' : missingSource === 0 ? '全部都有' : `缺 ${missingSource} 個`,
      detail: sourcesMet ? '已達標' : base === 0 ? '先建立並發佈場地' : '在 App 新增的場地會自動附上來源',
      met: sourcesMet,
      progress: base > 0 ? Math.min(1, s.withSource / base) : 0,
    },
  ];

  const alerts: DashboardAlert[] = [];
  if (s.demoVenues > 0) {
    alerts.push({
      key: 'demo',
      tone: 'danger',
      text: `資料庫裡有 ${s.demoVenues} 筆示意資料，正式上線前必須移除（請 Claude 處理）。`,
    });
  }
  if (s.needsReview > 0) {
    const label = '看位置要確認的場地';
    alerts.push({
      key: 'needs_review',
      tone: 'warning',
      // 清單的「位置要確認」篩選與這個數字是同一群場地（migration 20261204000010），按鈕打開就只剩這些
      text: needsReviewText(s.needsReview, s.needsReviewEstimated, label),
      link: { label, to: 'venue_list', filters: { needs: 'location' } },
    });
  }
  if (missingSource > 0) {
    alerts.push({ key: 'missing_source', tone: 'warning', text: `${missingSource} 個場地沒有來源，上線前要補上（請 Claude 處理）。` });
  }
  if (s.drafts > 0) {
    // 匯入的場地都是草稿：創辦人在公開的地圖上看不到、以為沒有資料（2026-12-05）。說清楚為什麼看不到、按哪裡發佈
    const label = `一次發佈草稿（${s.drafts} 個）`;
    alerts.push({
      key: 'drafts',
      tone: 'warning',
      text: `草稿只有管理員看得到，攤販在地圖、搜尋都看不到：按「${label}」，勾選要公開的場地。`,
      link: { label, to: 'bulk_publish' },
    });
  }
  if (s.publishedUnknownLegal > 0) {
    const label = '看已發佈的場地';
    alerts.push({
      key: 'unknown_legal',
      // 合法性未查證可以發佈（ADR-0021，migration 20261212000002）：不是錯誤，排在最後、用提醒色。
      // 還是要說出為什麼上線門檻的場地數比已發佈少、查到依據時在哪裡補（按鈕打開已發佈的場地 → 列上標
      // 「合法性未查證」→ 管理頁的「修改基本資料」）。伺服器沒有「合法性未查證」的篩選：清單只先篩「已發佈」
      tone: 'warning',
      text: `${s.publishedUnknownLegal} 個已發佈的場地合法性未查證：場地頁標灰色、找攤位預設不列，也不算進上線門檻。查到依據時按「${label}」，打開標「合法性未查證」的場地，按「修改基本資料」選依據。`,
      link: { label, to: 'venue_list', filters: { status: 'published' } },
    });
  }

  const dataReady = venuesMet && completeMet && sourcesMet;
  const headline = dataReady
    ? '資料門檻已達成（上線前還要完成 ROADMAP 其他項目）'
    : venuesMet
      ? '場地數已達標，接著把時段、攤費、招商確認到最新'
      : `離上線門檻還差 ${goal - base} 個場地`;

  const u = s.toUpdate;
  const li = s.latestImport;
  return {
    dataReady,
    headline,
    items,
    alerts,
    counts: [
      { key: 'published', label: '已發佈', value: s.published, hint: '含合法性未查證的' },
      { key: 'drafts', label: '草稿', value: s.drafts, hint: '只有管理員看得到' },
      {
        key: 'to_update',
        label: '待更新',
        value: u.total,
        hint: `場地 ${u.venueCore}・時段 ${u.venueSession}・攤費 ${u.stallFee}・招商 ${u.recruitment}`,
      },
    ],
    latestImport: li
      ? `${ENTITY_LABELS[li.entityType] ?? li.entityType}匯入${li.fileName ? `「${li.fileName}」` : ''}：` +
        `${IMPORT_STATUS_LABELS[li.status] ?? li.status}，成功 ${li.appliedRows}／${li.totalRows} 列` +
        `${li.errorRows > 0 ? `、錯誤 ${li.errorRows} 列` : ''}（${formatTaipeiDateTime(li.createdAt)}）`
      : null,
    asOfText: `更新時間 ${formatTaipeiDateTime(s.asOf, { short: true })}`,
  };
}
