/**
 * 地圖底部資訊卡（DESIGN §地圖頁「選取地點後呈現底部資訊卡」、§動畫「卡片滑入」；HIG：Sheets）。
 *
 * - 非強制回應（non-modal）：地圖仍可操作，點別的標記直接換內容；有抓取條（grabber）＋明確的關閉按鈕（44pt）。
 *   抓取條與標題列可以往下拖曳關閉（拖超過 80pt 或快速下滑）；拖曳只是捷徑，關閉按鈕與 Esc 是等價的替代方式（WCAG 2.5.7）
 * - 滑入：Reanimated 位移＋淡入；開啟「減少動態效果」時直接出現（不位移）
 * - 開啟或換內容（contentKey 改變）時，讀屏焦點移到卡片標題：
 *   iOS／Android 用 AccessibilityInfo.sendAccessibilityEvent(…, 'focus')；網頁版 focus() 標題（tabIndex=-1），
 *   關閉後焦點還給原本按下的標記（網頁鍵盤使用者不會掉回頁首）
 * - 網頁版按 Esc 關閉；鍵盤 Tab 到被卡片蓋住的頁面內容時，先把它捲到卡片上方（WCAG 2.4.11 焦點不被遮蔽）
 * - 高度上限為視窗的 60%，內容超過時卡片內捲動；字放大、標題與按鈕變高時跟著放寬（src/lib/mapCardLayout.ts）
 * - bottomInset 給沒有分頁列的畫面（縣市頁）避開 Home 指示條
 */
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/common/AppText';
import { X } from '@/components/common/icons';
import { FontScaleCap } from '@/constants/fontScale';
import { MIN_TOUCH, MaxContentWidth, Motion, Radius, Spacing, shadowFor } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { mapCardMaxHeight } from '@/lib/mapCardLayout';

/** 滑入距離（pt） */
const SLIDE_DISTANCE = 48;
/** 往下拖超過這個距離（pt）或速度超過 DISMISS_VELOCITY（pt/秒）就關閉 */
const DISMISS_DISTANCE = 80;
const DISMISS_VELOCITY = 800;

interface FocusableDomElement {
  focus?: (opts?: { preventScroll?: boolean }) => void;
}

/** 網頁版 react-native-web 的宿主元件就是 DOM 元素；只宣告用到的方法 */
interface DomBox {
  contains(node: unknown): boolean;
  getBoundingClientRect(): { top: number; bottom: number };
  scrollIntoView?: (opts: { block: 'start' | 'nearest'; inline: 'nearest' }) => void;
  matches?: (selector: string) => boolean;
}

/** 網頁：目前聚焦的元素（關閉卡片後把焦點還回去）；原生回傳 null */
function activeDomElement(): FocusableDomElement | null {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  return document.activeElement as FocusableDomElement | null;
}

export interface MapBottomCardProps {
  /** 換不同縣市／場地時給不同值：焦點重新移到標題 */
  contentKey: string;
  title: string;
  subtitle?: string | null;
  onClose: () => void;
  /** 底部固定的主要動作（例：「看臺中市」「查看詳情」） */
  footer?: ReactNode;
  /** 沒有分頁列時的底部安全區（pt） */
  bottomInset?: number;
  /** 卡片實際高度（畫面用來在捲動內容底部留空間，避免最後幾列被卡片蓋住） */
  onHeightChange?: (height: number) => void;
  children?: ReactNode;
}

export function MapBottomCard({
  contentKey,
  title,
  subtitle,
  onClose,
  footer,
  bottomInset = 0,
  onHeightChange,
  children,
}: MapBottomCardProps) {
  const { colors, isDark } = useAppTheme();
  const { height: windowHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const headingRef = useRef<ComponentRef<typeof View>>(null);
  const anchorRef = useRef<ComponentRef<typeof View>>(null);
  const returnFocusTo = useRef<FocusableDomElement | null>(activeDomElement());
  const progress = useSharedValue(reduceMotion ? 1 : 0);
  const drag = useSharedValue(0);
  // 標題列與按鈕列實際多高（跟著系統字級長高）：用來算卡片可以多高
  const [headerHeight, setHeaderHeight] = useState(0);
  const [footerHeight, setFooterHeight] = useState(0);

  // 往下拖曳關閉：只在抓取條＋標題列上（卡片內容區仍是一般捲動）；只往下（activeOffsetY 10：往下移 10pt 才啟動）
  const pan = usePanGesture({
    runOnJS: true,
    activeOffsetY: 10,
    onUpdate: (e) => {
      drag.value = Math.max(0, e.translationY);
    },
    onDeactivate: (e) => {
      if (e.translationY > DISMISS_DISTANCE || e.velocityY > DISMISS_VELOCITY) {
        onClose();
        return;
      }
      drag.value = reduceMotion ? 0 : withTiming(0, { duration: Motion.fast });
    },
  });

  // 掛載時滑入（只播一次；換內容不重播，避免連點標記時卡片一直跳）
  useEffect(() => {
    if (reduceMotion) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, { duration: Motion.base, easing: Easing.out(Easing.cubic) });
  }, [progress, reduceMotion]);

  // 開啟／換內容：讀屏焦點移到標題
  useEffect(() => {
    const node = headingRef.current;
    if (!node) return;
    if (Platform.OS === 'web') {
      (node as unknown as FocusableDomElement).focus?.({ preventScroll: true });
    } else {
      AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
    }
  }, [contentKey]);

  // 網頁：打開卡片的元素（例：地圖標記）如果被卡片蓋住，捲到卡片上方——點了標記卻看不到它被選取，很困惑
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof requestAnimationFrame === 'undefined') return;
    const raf = requestAnimationFrame(() => {
      const sheet = anchorRef.current as unknown as DomBox | null;
      const opener = returnFocusTo.current as unknown as DomBox | null;
      if (!sheet || !opener?.getBoundingClientRect) return;
      const card = sheet.getBoundingClientRect();
      const r = opener.getBoundingClientRect();
      if (r.bottom > card.top && r.top < card.bottom) opener.scrollIntoView?.({ block: 'start', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [contentKey]);

  // 關閉（卸載）時把焦點還給打開卡片的元素（網頁）
  useEffect(() => {
    const target = returnFocusTo.current;
    return () => {
      target?.focus?.({ preventScroll: true });
    };
  }, []);

  // 網頁：Tab 到被卡片蓋住的頁面內容（例：縣市清單的 chip）時，捲到卡片上方。
  // 卡片是非強制回應，後面的內容仍可操作；畫面已在捲動內容底部留出卡片高度的空白，所以一定捲得上來。
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onFocusIn = (e: FocusEvent) => {
      const sheet = anchorRef.current as unknown as DomBox | null;
      const target = e.target as unknown as DomBox | null;
      if (!sheet || !target || sheet.contains(target)) return;
      // 只處理鍵盤造成的聚焦：手指／滑鼠點在露出一半的元素上時若捲動，放開時已不在同一個元素上，點擊會失效
      if (target.matches && !target.matches(':focus-visible')) return;
      const card = sheet.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      if (r.bottom > card.top && r.top < card.bottom) target.scrollIntoView?.({ block: 'start', inline: 'nearest' });
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  // 網頁：Esc 關閉
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * SLIDE_DISTANCE + drag.value }],
  }));

  const onLayout = (e: LayoutChangeEvent) => onHeightChange?.(e.nativeEvent.layout.height);
  const paddingBottom = bottomInset + Spacing.md;

  return (
    <View ref={anchorRef} pointerEvents="box-none" style={styles.anchor}>
      <Animated.View
        testID="map-bottom-card"
        onLayout={onLayout}
        style={[
          styles.sheet,
          shadowFor(isDark, 'raised'),
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            maxHeight: mapCardMaxHeight(windowHeight, headerHeight + (footer ? footerHeight : 0) + paddingBottom),
            paddingBottom,
          },
          animatedStyle,
        ]}>
        <GestureDetector gesture={pan}>
          <View onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}>
            {/* 抓取條（視覺提示可往下拖；讀屏略過，用關閉按鈕） */}
            <View style={styles.grabberRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <View style={[styles.grabber, { backgroundColor: colors.textSecondary }]} />
            </View>
            <View style={styles.headerRow}>
              <View
                ref={headingRef}
                accessible
                accessibilityRole="header"
                accessibilityLabel={subtitle ? `${title}，${subtitle}` : title}
                tabIndex={-1}
                style={styles.headingBox}>
                <AppText variant="heading" numberOfLines={2} maxFontSizeMultiplier={FontScaleCap.mapCardTitle}>
                  {title}
                </AppText>
                {subtitle ? (
                  <AppText variant="caption" color="textSecondary" tabular maxFontSizeMultiplier={FontScaleCap.mapCardTitle}>
                    {subtitle}
                  </AppText>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="關閉資訊卡"
                onPress={onClose}
                hitSlop={4}
                style={({ pressed }) => [
                  styles.close,
                  { backgroundColor: colors.surfaceMuted, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
                ]}>
                <X size={20} color={colors.text} />
              </Pressable>
            </View>
          </View>
        </GestureDetector>
        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
        {footer ? (
          <View style={styles.footer} onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)}>
            {footer}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center' },
  sheet: {
    width: '100%',
    maxWidth: MaxContentWidth,
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    paddingHorizontal: Spacing.lg,
  },
  grabberRow: { alignItems: 'center', paddingTop: Spacing.sm, paddingBottom: Spacing.xs },
  grabber: { width: 36, height: 5, borderRadius: 3, opacity: 0.5 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  headingBox: { flex: 1, gap: 2, paddingTop: Spacing.xs },
  close: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flexShrink: 1 },
  bodyContent: { gap: Spacing.md, paddingTop: Spacing.sm, paddingBottom: Spacing.sm },
  footer: { paddingTop: Spacing.sm },
});
