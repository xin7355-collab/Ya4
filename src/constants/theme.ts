/**
 * 設計 token（亮色＋暗色）。色票與對比修正依 brief §4，
 * 主要文字/背景組合的對比值由 src/lib/__tests__/contrast.test.ts 自動檢查（≥ 4.5:1）。
 *
 * 規則：
 * - #D97706（暖橘）只作裝飾/圖示/大面積色塊；按鈕底色用 #B45309（白字 5.02:1）
 * - 米黃底上的強調文字用 #92400E（5.75:1）
 * - 次要文字用 #475569（米黃底 6.15:1），不用 #64748B（3.86:1，未達 AA）
 */
import { Platform } from 'react-native';

/** 品牌原色（不直接用於文字，文字請用 Colors.*） */
export const Brand = {
  forest: '#153E35',
  orange: '#D97706',
  cream: '#F5E6C8',
  brick: '#C2410C',
  grass: '#166534',
  purple: '#7C3AED',
  slate: '#64748B',
  temple: '#B91C1C',
} as const;

export interface ThemeColors {
  /** 畫面背景 */
  background: string;
  /** 卡片、清單列 */
  card: string;
  /** 次一層底色（輸入框、chip 未選取） */
  surfaceMuted: string;
  border: string;
  /** 主要文字 */
  text: string;
  /** 次要文字 */
  textSecondary: string;
  /** 強調文字（金額、警示） */
  accentText: string;
  /** 主要按鈕底色 */
  primary: string;
  /** 主要按鈕上的文字 */
  onPrimary: string;
  /** 次要行動（品牌深綠）底色 */
  secondary: string;
  onSecondary: string;
  /** 分頁列、連結 */
  tint: string;
  tabInactive: string;
  /** 「示意」徽章 */
  demoBg: string;
  demoText: string;
  /** 警告區塊 */
  warningBg: string;
  warningText: string;
  /** 錯誤／危險（文字與圖示；卡片底 ≥ 4.5） */
  danger: string;
  /** 合法性徽章（外框＝文字色）：已查證類別 */
  legal: string;
  /** 合法性徽章：未查證（灰） */
  legalUnknown: string;
  /** 地圖 */
  mapLand: string;
  /** 無資料的區（淡化） */
  mapLandDim: string;
  mapActive: string;
  /** 已收錄場地的縣市（深色；ADR-0019 起看件數，不再寫死試點縣市） */
  mapHasData: string;
  mapStroke: string;
  mapShadow: string;
  mapLabel: string;
  mapLabelHalo: string;
  mapHighlight: string;
  mapInsetFrame: string;
  skeleton: string;
  overlay: string;
}

export const Colors: { light: ThemeColors; dark: ThemeColors } = {
  light: {
    background: '#F5E6C8',
    card: '#FFFBF2',
    surfaceMuted: '#EFE2C4',
    border: '#D9C9A3',
    text: '#153E35',
    textSecondary: '#475569',
    accentText: '#92400E',
    primary: '#B45309',
    onPrimary: '#FFFFFF',
    secondary: '#153E35',
    onSecondary: '#FFFFFF',
    tint: '#153E35',
    tabInactive: '#475569',
    demoBg: '#92400E',
    demoText: '#FFFFFF',
    warningBg: '#FDF0D5',
    warningText: '#7C2D12',
    danger: '#B91C1C',
    legal: '#153E35',
    legalUnknown: '#475569',
    mapLand: '#E4D3AC',
    mapLandDim: '#EDE1C6',
    mapActive: '#2F6B5A',
    mapHasData: '#153E35',
    mapStroke: '#FFFBF2',
    mapShadow: '#D9C9A3',
    mapLabel: '#153E35',
    mapLabelHalo: '#FFFBF2',
    mapHighlight: '#D97706',
    mapInsetFrame: '#B8A67E',
    skeleton: '#E9DBBB',
    overlay: 'rgba(15, 31, 27, 0.4)',
  },
  dark: {
    background: '#0F1F1B',
    card: '#173029',
    surfaceMuted: '#1E3B33',
    border: '#2B4A41',
    text: '#F5E6C8',
    textSecondary: '#C9BFA8',
    accentText: '#FBBF24',
    primary: '#F59E0B',
    onPrimary: '#0F1F1B',
    secondary: '#F5E6C8',
    onSecondary: '#0F1F1B',
    tint: '#FBBF24',
    tabInactive: '#C9BFA8',
    demoBg: '#FBBF24',
    demoText: '#0F1F1B',
    warningBg: '#3A2A12',
    warningText: '#FDE68A',
    danger: '#FCA5A5',
    legal: '#F5E6C8',
    legalUnknown: '#CBD5E1',
    mapLand: '#3A5F54',
    mapLandDim: '#1E3B33',
    mapActive: '#4F9A82',
    mapHasData: '#86C5AE',
    mapStroke: '#0F1F1B',
    mapShadow: '#0A1512',
    mapLabel: '#F5E6C8',
    mapLabelHalo: '#0F1F1B',
    mapHighlight: '#F59E0B',
    mapInsetFrame: '#3D5F55',
    skeleton: '#213F37',
    overlay: 'rgba(0, 0, 0, 0.5)',
  },
};

export type ColorSchemeName = keyof typeof Colors;

/** 間距（pt） */
export const Spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

/** 觸控目標最小尺寸（Apple HIG 44pt） */
export const MIN_TOUCH = 44;

/**
 * 字級：標題 22–28、內文 16、輔助 13；中文行高 ≥ 1.4。
 * 系統字（iOS 為 PingFang TC），不載入自訂字型（冷啟動快、繁中字形正確）。
 */
export const Typography = {
  display: { fontSize: 28, lineHeight: 40, fontWeight: '700' as const },
  title: { fontSize: 22, lineHeight: 31, fontWeight: '700' as const },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '600' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  bodyStrong: { fontSize: 16, lineHeight: 24, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 19, fontWeight: '400' as const },
  captionStrong: { fontSize: 13, lineHeight: 19, fontWeight: '600' as const },
} as const;

export type TypographyVariant = keyof typeof Typography;

export const FontFamily = Platform.select({
  ios: undefined, // 系統字 PingFang TC
  android: undefined,
  web: '-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif',
  default: undefined,
});

/** 內容最大寬度（平板/網頁置中） */
export const MaxContentWidth = 720;

/** 金額、日期、距離、件數用等寬數字（DESIGN §3.1） */
export const TABULAR_NUMS = { fontVariant: ['tabular-nums' as const] };

/**
 * 場地代碼（short_id）這類要唸給別人聽的字串：等寬數字＋關閉字型的「上下文替代字」。
 * 系統字型會把數字中間的 x 畫成乘號（8x7 → 8×7），代碼字元集含 x，創辦人照畫面抄就會抄錯。
 * iOS 由 RCTFont 對應到 kContextualAlternatesOffSelector；網頁對應 CSS font-variant: no-contextual。
 */
export const CODE_TEXT = { fontVariant: ['tabular-nums' as const, 'no-contextual' as const] };

/**
 * 陰影（DESIGN §3.4）：RN 0.88 與 react-native-web 都支援 `boxShadow`。
 * 暗色模式不用陰影（看不見），改用 1pt `border` 區分層次——請用 shadowFor(isDark, …)。
 */
export const Shadow = {
  /** 卡片 */
  card: { boxShadow: '0px 2px 8px rgba(21, 62, 53, 0.08)' },
  /** 底部 sheet、浮動按鈕、選取中的縣市 */
  raised: { boxShadow: '0px 6px 16px rgba(21, 62, 53, 0.16)' },
} as const;

export type ShadowName = keyof typeof Shadow;

export function shadowFor(isDark: boolean, name: ShadowName) {
  return isDark ? null : Shadow[name];
}

/**
 * 動態 token（DESIGN §7）：毫秒。曲線：進場 Easing.out(Easing.cubic)、循環 Easing.inOut(Easing.quad)
 * （Easing 來自 react-native-reanimated，於元件內套用）。開啟「減少動態效果」時不播放縮放／彈跳。
 */
export const Motion = {
  /** 按下回饋（縣市按壓 120ms、卡片按壓 100ms） */
  fast: 120,
  /** 放開、淡入 */
  base: 240,
  /** 收藏彈跳總長 */
  slow: 300,
  /** skeleton 呼吸單程 */
  skeleton: 900,
  /** 縣市按壓放大倍率 */
  pressScale: 1.04,
} as const;

/**
 * 區域色（DESIGN §2.7；目前地圖只用「已有資料／資料建置中／按壓」三態，ADR-0019）。
 * 標籤色：亮 #153E35、暗 #F5E6C8（皆 ≥ 7.5:1，見 contrast.test.ts）。
 */
export const RegionColors: Readonly<Record<'north' | 'central' | 'south' | 'east' | 'islands', { light: string; dark: string }>> = {
  north: { light: '#CFE0D4', dark: '#234A3E' },
  central: { light: '#E9D49A', dark: '#4A4222' },
  south: { light: '#EFC7A8', dark: '#4E3322' },
  east: { light: '#C9DBE6', dark: '#1F3D4E' },
  islands: { light: '#D9D0EA', dark: '#3A3152' },
};
