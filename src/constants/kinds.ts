/**
 * 類型註冊表：營業時段類型（session_type）、場地類型（venue_kind）、
 * 可信度徽章、招商狀態。每種都有中文標籤、顏色與 Lucide 圖示。
 *
 * 顏色規則：`solid` 用於白字底色（皆 ≥ 4.5:1，見 contrast.test.ts）；
 * `accent` / `accentDark` 只作圖示與色條（亮/暗模式分開，確保圖形對比 ≥ 3:1）。
 */
import {
  BadgeCheck,
  CircleHelp,
  CirclePause,
  Clock,
  DoorClosed,
  Landmark,
  MapPinOff,
  Megaphone,
  MoonStar,
  Scale,
  ShieldCheck,
  ShieldQuestion,
  ShoppingBag,
  ShoppingBasket,
  Store,
  Sun,
  Sunrise,
  Sunset,
  Tent,
  TreePalm,
  type LucideIcon,
} from '@/components/common/icons';

import type { ClosedVenueStatus } from '@/lib/venueStatus';
import type {
  ClosureReason,
  CredibilityLabel,
  LegalBasis,
  RecruitmentStatus,
  SessionType,
  VenueKind,
} from '@/types/domain';

export interface KindMeta {
  label: string;
  /** 白字可讀的實心底色 */
  solid: string;
  /** 亮色模式圖示/色條 */
  accent: string;
  /** 暗色模式圖示/色條 */
  accentDark: string;
  icon: LucideIcon;
}

export const SESSION_TYPES: Readonly<Record<SessionType, KindMeta>> = {
  morning_market: {
    label: '早市',
    solid: '#166534',
    accent: '#166534',
    accentDark: '#86EFAC',
    icon: Sunrise,
  },
  evening_market: {
    label: '黃昏市場',
    solid: '#B45309',
    // 亮色圖示用 #B45309（米黃底 4.07、卡片 4.86）；#D97706 在米黃底只有 2.58，未達圖形 3:1
    accent: '#B45309',
    accentDark: '#FBBF24',
    icon: Sunset,
  },
  night_market: {
    label: '夜市',
    solid: '#7C3AED',
    accent: '#7C3AED',
    accentDark: '#C4B5FD',
    icon: MoonStar,
  },
  weekend_fair: {
    label: '假日市集',
    solid: '#C2410C',
    accent: '#C2410C',
    accentDark: '#FDBA74',
    icon: Tent,
  },
  temple_fair: {
    label: '廟會',
    solid: '#B91C1C',
    accent: '#B91C1C',
    accentDark: '#FCA5A5',
    icon: Landmark,
  },
  daytime_market: {
    label: '日間市場',
    solid: '#15803D',
    accent: '#15803D',
    accentDark: '#BBF7D0',
    icon: Sun,
  },
  other: {
    label: '其他',
    solid: '#475569',
    accent: '#64748B',
    accentDark: '#CBD5E1',
    icon: Store,
  },
};

/** 顯示順序 */
export const SESSION_TYPE_ORDER: readonly SessionType[] = [
  'morning_market',
  'evening_market',
  'night_market',
  'weekend_fair',
  'temple_fair',
  'daytime_market',
  'other',
];

/** 區域頁的四個主分類磚（「其他」合併假日市集、廟會、日間市場等） */
export const DISTRICT_TILE_TYPES = ['morning_market', 'evening_market', 'night_market', 'other'] as const;
export type DistrictTileType = (typeof DISTRICT_TILE_TYPES)[number];

/** session_type → 區域頁分類磚 */
export function tileOfSession(t: SessionType): DistrictTileType {
  return t === 'morning_market' || t === 'evening_market' || t === 'night_market' ? t : 'other';
}

export const VENUE_KINDS: Readonly<Record<VenueKind, KindMeta>> = {
  public_market: {
    label: '公有市場',
    solid: '#166534',
    accent: '#166534',
    accentDark: '#86EFAC',
    icon: Store,
  },
  // 民有市場（2026-12-10 加入，ADR-0018 補充一）：依零售市場管理條例、地方政府核准、民間經營的零售市場。
  // 藍色在其他場地類型與主色（琥珀）都沒用到；可信度「近期確認」也是這個藍，但圖示與文字不同
  // （公有市場與「官方確認」同為綠色也是這樣處理；DESIGN §4.1）。圖示用菜籃，和公有市場的店面形狀不同
  private_market: {
    label: '民有市場',
    solid: '#1D4ED8',
    accent: '#1D4ED8',
    accentDark: '#93C5FD',
    icon: ShoppingBasket,
  },
  night_market: {
    label: '夜市',
    solid: '#7C3AED',
    accent: '#7C3AED',
    accentDark: '#C4B5FD',
    icon: MoonStar,
  },
  shopping_district: {
    label: '商圈',
    solid: '#B45309',
    accent: '#B45309',
    accentDark: '#FBBF24',
    icon: ShoppingBag,
  },
  fair_ground: {
    label: '市集場地',
    solid: '#C2410C',
    accent: '#C2410C',
    accentDark: '#FDBA74',
    icon: Tent,
  },
  temple: {
    label: '宮廟',
    solid: '#B91C1C',
    accent: '#B91C1C',
    accentDark: '#FCA5A5',
    icon: Landmark,
  },
  tourist_spot: {
    label: '觀光景點',
    solid: '#0F766E',
    accent: '#0F766E',
    accentDark: '#5EEAD4',
    icon: TreePalm,
  },
  event_ground: {
    label: '活動場地',
    solid: '#9A3412',
    accent: '#9A3412',
    accentDark: '#FDBA74',
    icon: Tent,
  },
  other: {
    label: '其他',
    solid: '#475569',
    accent: '#64748B',
    accentDark: '#CBD5E1',
    icon: Store,
  },
};

export interface CredibilityMeta {
  label: string;
  solid: string;
  accent: string;
  accentDark: string;
  icon: LucideIcon;
  description: string;
}

/** 可信度徽章：官方確認（綠）、近期確認（藍）、待驗證（灰）、可能過時（橘） */
export const CREDIBILITY: Readonly<Record<CredibilityLabel, CredibilityMeta>> = {
  official: {
    label: '官方確認',
    solid: '#166534',
    accent: '#166534',
    accentDark: '#86EFAC',
    icon: ShieldCheck,
    description: '主辦或管理單位已確認此資訊。',
  },
  recent: {
    label: '近期確認',
    solid: '#1D4ED8',
    accent: '#1D4ED8',
    accentDark: '#93C5FD',
    icon: BadgeCheck,
    description: '本站人員近期以實地或電話確認。',
  },
  unverified: {
    label: '待驗證',
    solid: '#475569',
    accent: '#475569',
    accentDark: '#CBD5E1',
    icon: CircleHelp,
    description: '來自使用者回報或公開資訊，尚未確認。',
  },
  outdated: {
    label: '資料可能過時',
    solid: '#B45309',
    accent: '#B45309',
    accentDark: '#FBBF24',
    icon: Clock,
    description: '距離上次確認已有一段時間，請以主辦／管理單位公告為準。',
  },
};

/**
 * 招商狀態（DESIGN §2.5）：實心底色＋白字＋Megaphone 圖示。
 * 一律顯示「實際狀態」（src/lib/recruitment.ts，與 DB recruitment_effective_status 相同）：
 * 資料庫仍是 open 但截止時刻／報名期間已過（台灣時間）→ closed「已截止」。
 */
export const RECRUITMENT_STATUS: Readonly<
  Record<RecruitmentStatus, { label: string; solid: string; icon: LucideIcon }>
> = {
  open: { label: '招商中', solid: '#166534', icon: Megaphone },
  always_open: { label: '常態招商', solid: '#166534', icon: Megaphone },
  not_announced: { label: '尚未公告', solid: '#475569', icon: Megaphone },
  full: { label: '已額滿', solid: '#B91C1C', icon: Megaphone },
  closed: { label: '已截止', solid: '#475569', icon: Megaphone },
};

/**
 * 目前是否營業（場地頁標題列、營業時段列）：實心底色＋白字，文字本身就說明狀態（不只靠顏色）。
 * 色值與招商狀態共用（皆已在 contrast.test.ts 檢查白字 ≥ 4.5:1）。
 * 今天休市（今天在例外休市期間，venue_closures）用琥珀色，與「暫停營業」同色：之後會再開，但今天不要來。
 * 春節請先確認（除夕到初五，沒有登錄這次春節的公告）也是琥珀色：照平常時段算出來的「營業中」這幾天不準。
 */
export const OPEN_STATUS = {
  open: { label: '營業中', solid: RECRUITMENT_STATUS.open.solid },
  closed: { label: '非營業時間', solid: RECRUITMENT_STATUS.closed.solid },
  holiday: { label: '今天休市', solid: '#B45309' },
  newyear: { label: '春節請先確認', solid: '#B45309' },
} as const;

/** 例外休市的原因（venue_closures.reason）在場地頁的寫法：「2/5（五）–2/9（二） 春節休市」 */
export const CLOSURE_REASONS: Readonly<Record<ClosureReason, { label: string }>> = {
  lunar_new_year: { label: '春節休市' },
  typhoon: { label: '颱風休市' },
  renovation: { label: '整修休市' },
  festival: { label: '節慶休市' },
  other: { label: '休市' },
};

/**
 * 場地營業狀態徽章（場地頁標題列、收藏清單）：實心底色＋白字＋圖示，文字本身就說明狀態（不只靠顏色）。
 * 文字在 src/lib/venueStatus.ts（純函式，畫面與測試共用同一份）；這裡只放顏色與圖示（白字 ≥ 4.5:1，contrast.test.ts）。
 * 暫停營業用琥珀色（之後可能恢復）；已歇業、已下架用灰色（已經不能去）。
 */
export const VENUE_AVAILABILITY: Readonly<
  Record<ClosedVenueStatus | 'unlisted', { solid: string; icon: LucideIcon }>
> = {
  temporarily_closed: { solid: '#B45309', icon: CirclePause },
  permanently_closed: { solid: '#475569', icon: DoorClosed },
  unlisted: { solid: '#475569', icon: MapPinOff },
};

export interface LegalBasisMeta {
  /** 徽章文字 */
  label: string;
  /** 說明（詳情頁與 VoiceOver） */
  description: string;
  icon: LucideIcon;
  /** 是否已查證（unknown 為 false：灰色外框） */
  verified: boolean;
}

/**
 * 合法性依據（venues.legal_basis；DESIGN §2.6、§5.7）：外框 pill（與可信度的實心徽章區分）。
 * 顏色取主題 token：已查證 `legal`、未查證 `legalUnknown`。
 */
export const LEGAL_BASIS: Readonly<Record<LegalBasis, LegalBasisMeta>> = {
  public_market: {
    label: '公有市場',
    description: '由地方政府設置或委託管理的公有零售市場。',
    icon: Scale,
    verified: true,
  },
  vendor_zone: {
    label: '攤販集中區',
    description: '依攤販管理自治條例劃設的攤販集中區或合法攤集場。',
    icon: Scale,
    verified: true,
  },
  licensed_night_market: {
    label: '合法夜市',
    description: '經主管機關核准、由自治會或管理單位經營的夜市。',
    icon: Scale,
    verified: true,
  },
  private_land: {
    label: '私人場地',
    description: '在私人土地上經營、由場地方招商的市集或攤位。',
    icon: Scale,
    verified: true,
  },
  // 2026-12-09 新增（ADR-0018）：私人場地裡「經地方政府核准、列管為零售市場」的那一種，攤販看得出有政府列管
  private_market: {
    label: '民有市場',
    description: '依零售市場管理條例，經地方政府核准、由民間設立經營的零售市場。',
    icon: Scale,
    verified: true,
  },
  event_permit: {
    label: '活動許可',
    description: '主辦單位取得活動或場地使用許可的臨時市集。',
    icon: Scale,
    verified: true,
  },
  unknown: {
    label: '合法性未查證',
    description: '此地點的合法性尚未查證，擺攤前請先向主管機關確認。',
    icon: ShieldQuestion,
    verified: false,
  },
};
