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
  Clock,
  Landmark,
  MoonStar,
  ShieldCheck,
  ShoppingBag,
  Store,
  Sun,
  Sunrise,
  Sunset,
  Tent,
  TreePalm,
  type LucideIcon,
} from 'lucide-react-native';

import type {
  CredibilityLabel,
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
    accent: '#D97706',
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
    accent: '#D97706',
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
    description: '距離上次確認已有一段時間，請以主辦/管理單位公告為準。',
  },
};

export const RECRUITMENT_STATUS: Readonly<Record<RecruitmentStatus, { label: string; solid: string }>> = {
  open: { label: '招商中', solid: '#166534' },
  always_open: { label: '常態招商', solid: '#166534' },
  not_announced: { label: '尚未公告', solid: '#475569' },
  full: { label: '已額滿', solid: '#B91C1C' },
  closed: { label: '已截止', solid: '#475569' },
};
