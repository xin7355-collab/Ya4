import { describe, expect, it } from '@jest/globals';

/**
 * 色票對比檢查：主要文字/背景組合必須 ≥ 4.5:1（WCAG AA）。
 * 新增 token 時請一併加入這裡。
 */
import {
  CREDIBILITY,
  OPEN_STATUS,
  RECRUITMENT_STATUS,
  SESSION_TYPES,
  VENUE_AVAILABILITY,
  VENUE_KINDS,
} from '@/constants/kinds';
import { Colors, RegionColors } from '@/constants/theme';
import { contrastRatio } from '@/lib/contrast';
import { mapLabelColors, pickLabelColor } from '@/lib/mapColors';

const AA = 4.5;
/** 圖示與圖形（WCAG 1.4.11） */
const GRAPHIC = 3;

describe('contrastRatio', () => {
  it('與 brief §4 實算值一致', () => {
    expect(contrastRatio('#64748B', '#F5E6C8')).toBeCloseTo(3.86, 1);
    expect(contrastRatio('#475569', '#F5E6C8')).toBeCloseTo(6.15, 1);
    expect(contrastRatio('#FFFFFF', '#B45309')).toBeCloseTo(5.02, 1);
    expect(contrastRatio('#FFFFFF', '#D97706')).toBeCloseTo(3.19, 1);
    expect(contrastRatio('#153E35', '#F5E6C8')).toBeCloseTo(9.61, 1);
    expect(contrastRatio('#FFFFFF', '#153E35')).toBeCloseTo(11.85, 1);
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 5);
  });
});

describe.each(['light', 'dark'] as const)('主題 %s', (scheme) => {
  const c = Colors[scheme];
  const pairs: [string, string, string][] = [
    ['text / background', c.text, c.background],
    ['text / card', c.text, c.card],
    ['text / surfaceMuted', c.text, c.surfaceMuted],
    ['textSecondary / background', c.textSecondary, c.background],
    ['textSecondary / card', c.textSecondary, c.card],
    ['textSecondary / surfaceMuted', c.textSecondary, c.surfaceMuted],
    ['accentText / background', c.accentText, c.background],
    ['accentText / card', c.accentText, c.card],
    ['accentText / surfaceMuted（估算框金額）', c.accentText, c.surfaceMuted],
    ['onPrimary / primary', c.onPrimary, c.primary],
    ['onSecondary / secondary', c.onSecondary, c.secondary],
    ['tint / card（分頁列）', c.tint, c.card],
    ['tabInactive / card（分頁列）', c.tabInactive, c.card],
    ['demoText / demoBg', c.demoText, c.demoBg],
    ['warningText / warningBg', c.warningText, c.warningBg],
    // 管理首頁提醒卡片：紅色提醒的字、提醒下方外框按鈕的字（Button outline 用 text 色）
    ['danger / warningBg（管理首頁紅色提醒）', c.danger, c.warningBg],
    ['text / warningBg（提醒卡片上的外框按鈕）', c.text, c.warningBg],
    ['danger / card', c.danger, c.card],
    ['danger / background', c.danger, c.background],
    ['legal / card（合法性徽章）', c.legal, c.card],
    ['legal / background', c.legal, c.background],
    ['legalUnknown / card（合法性未查證）', c.legalUnknown, c.card],
    ['legalUnknown / background', c.legalUnknown, c.background],
    ['mapLabel / mapLand', c.mapLabel, c.mapLand],
    ['mapLabel / mapLandDim', c.mapLabel, c.mapLandDim],
    ['mapStroke（標籤）/ mapHasData', c.mapStroke, c.mapHasData],
    ['mapStroke（標籤）/ mapActive', c.mapStroke, c.mapActive],
  ];
  it.each(pairs)('%s ≥ 4.5:1', (_name, fg, bg) => {
    expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(AA);
  });
});

describe('類型註冊表實心底色（白字）', () => {
  const solids: [string, string][] = [
    ...Object.values(SESSION_TYPES).map((m) => [`時段 ${m.label}`, m.solid] as [string, string]),
    ...Object.values(VENUE_KINDS).map((m) => [`場地 ${m.label}`, m.solid] as [string, string]),
    ...Object.values(CREDIBILITY).map((m) => [`可信度 ${m.label}`, m.solid] as [string, string]),
    ...Object.values(RECRUITMENT_STATUS).map((m) => [`招商 ${m.label}`, m.solid] as [string, string]),
    ...Object.entries(VENUE_AVAILABILITY).map(([k, m]) => [`營業狀態 ${k}`, m.solid] as [string, string]),
    ...Object.values(OPEN_STATUS).map((m) => [`營業時段 ${m.label}`, m.solid] as [string, string]),
  ];
  it.each(solids)('%s：白字 ≥ 4.5:1', (_name, solid) => {
    expect(contrastRatio('#FFFFFF', solid)).toBeGreaterThanOrEqual(AA);
  });
});

describe('暗色模式圖示色（圖形對比 ≥ 3:1）', () => {
  const accents = [
    ...Object.values(SESSION_TYPES).map((m) => [m.label, m.accentDark] as [string, string]),
    ...Object.values(CREDIBILITY).map((m) => [m.label, m.accentDark] as [string, string]),
  ];
  it.each(accents)('%s 在暗色卡片上', (_name, color) => {
    expect(contrastRatio(color, Colors.dark.card)).toBeGreaterThanOrEqual(3);
  });
});

describe('亮色模式圖示色（圖形對比 ≥ 3:1，米黃底與卡片底）', () => {
  const accents = [
    ...Object.values(SESSION_TYPES).map((m) => [`時段 ${m.label}`, m.accent] as [string, string]),
    ...Object.values(VENUE_KINDS).map((m) => [`場地 ${m.label}`, m.accent] as [string, string]),
    ...Object.values(CREDIBILITY).map((m) => [`可信度 ${m.label}`, m.accent] as [string, string]),
  ];
  it.each(accents)('%s 在米黃底', (_name, color) => {
    expect(contrastRatio(color, Colors.light.background)).toBeGreaterThanOrEqual(GRAPHIC);
  });
  it.each(accents)('%s 在卡片底', (_name, color) => {
    expect(contrastRatio(color, Colors.light.card)).toBeGreaterThanOrEqual(GRAPHIC);
  });
  it('黃昏市場與商圈不再用 #D97706（米黃底 2.58）', () => {
    expect(SESSION_TYPES.evening_market.accent).toBe('#B45309');
    expect(VENUE_KINDS.shopping_district.accent).toBe('#B45309');
  });
});

describe('暗色模式場地類型圖示色（≥ 3:1）', () => {
  const accents = Object.values(VENUE_KINDS).map((m) => [m.label, m.accentDark] as [string, string]);
  it.each(accents)('%s 在暗色背景與卡片上', (_name, color) => {
    expect(contrastRatio(color, Colors.dark.background)).toBeGreaterThanOrEqual(GRAPHIC);
    expect(contrastRatio(color, Colors.dark.card)).toBeGreaterThanOrEqual(GRAPHIC);
  });
});

describe('地圖標籤依底色切換（DESIGN §6.1）', () => {
  it('pickLabelColor 挑對比最高者', () => {
    expect(pickLabelColor('#000000', ['#111111', '#FFFFFF'])).toBe('#FFFFFF');
    expect(pickLabelColor('#FFFFFF', ['#111111', '#EEEEEE'])).toBe('#111111');
  });

  it('暗色「已有資料」填色上不可用 mapLabel（1.61），切換後 ≥ 4.5', () => {
    const d = Colors.dark;
    expect(contrastRatio(d.mapLabel, d.mapHasData)).toBeLessThan(AA);
    expect(mapLabelColors(d.mapHasData, d).fill).toBe(d.mapStroke);
  });

  describe.each(['light', 'dark'] as const)('%s', (scheme) => {
    const c = Colors[scheme];
    const fills: [string, string][] = [
      ['mapHasData', c.mapHasData],
      ['mapActive', c.mapActive],
      ['mapLand', c.mapLand],
      ['mapLandDim', c.mapLandDim],
    ];
    it.each(fills)('%s 上的標籤 ≥ 4.5:1', (_name, fill) => {
      const { fill: text, halo } = mapLabelColors(fill, c);
      expect(contrastRatio(text, fill)).toBeGreaterThanOrEqual(AA);
      // 光暈與文字也要有足夠對比，否則看不出外框
      expect(contrastRatio(text, halo)).toBeGreaterThanOrEqual(AA);
    });
  });
});

describe('區域色（P2 用，標籤 ≥ 4.5）', () => {
  const rows = Object.entries(RegionColors) as [string, { light: string; dark: string }][];
  it.each(rows)('%s', (_key, c) => {
    expect(contrastRatio(Colors.light.mapLabel, c.light)).toBeGreaterThanOrEqual(AA);
    expect(contrastRatio(Colors.dark.mapLabel, c.dark)).toBeGreaterThanOrEqual(AA);
  });
});
