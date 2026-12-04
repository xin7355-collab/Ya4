/**
 * 可信度徽章（APP_SPEC §5.4、DESIGN.md §5.6）：官方確認（綠 ShieldCheck）／近期確認（藍 BadgeCheck）／
 * 待驗證（灰 CircleHelp）／資料可能過時（橘 Clock），旁邊寫確認日期（「11/02 確認」），
 * 有一段時間沒確認時下面加一行小字「有一段時間未確認」。文字規則在 src/lib/credibilityInfo.ts。
 *
 * - VoiceOver 念一次就完整：徽章念「可信度：官方確認，2026 年 11 月 2 日確認」，旁邊的日期與小字不再重念
 *   （以前徽章念「官方確認，9 天前確認」，旁邊的字又念一次）。
 * - 傳了 explain（場地頁）：整列是按鈕，點了開說明（CredibilityInfoSheet）；問號圖示讓人知道點得開。
 *   觸控範圍高 ≥ 44pt，寬度只到問號為止（與合法性徽章相同：整列全寬的話，捲動時容易誤觸）。
 * - 清單卡片、地圖摘要卡不傳 explain，只顯示：卡片整張才是按鈕，裡面再放按鈕會變成巢狀按鈕（VoiceOver 點不到）。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { CircleHelp } from '@/components/common/icons';
import { CredibilityInfoSheet } from '@/components/venue/CredibilityInfoSheet';
import { CREDIBILITY } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { CREDIBILITY_BADGE_HINT, credibilityInfo, credibilityView } from '@/lib/credibilityInfo';
import type { DataSourceRef, FreshnessFactType, VerificationLevel } from '@/types/domain';

interface Props {
  level: VerificationLevel;
  verifiedAt: string | null;
  factType: FreshnessFactType;
  /** 同一頁有其他依時間的判斷時傳入同一個「現在」（場地頁），兩邊才不會一個換了一個沒換；沒傳就用換日更新的共用時鐘 */
  now?: Date;
  /**
   * 場地頁：點了開說明。source 是這段資料的來源（沒有記錄是 null、這次沒讀到是 undefined，說明裡就不列來源）。
   * 不傳＝只顯示（卡片）。
   */
  explain?: { source: DataSourceRef | null | undefined };
  /** 前面加「可信度」小標（場地頁標頭：與上一行「合法性」同一種排法，兩個徽章才分得出各講什麼） */
  showTitle?: boolean;
}

export function CredibilityBadge({ level, verifiedAt, factType, now, explain, showTitle = false }: Props) {
  const { colors } = useAppTheme();
  const today = useClock('day');
  const at = now ?? today;
  const [open, setOpen] = useState(false);
  const view = credibilityView(level, verifiedAt, factType, at);
  const meta = CREDIBILITY[view.label];

  const content = (
    <>
      <View style={styles.row}>
        {showTitle ? (
          <AppText variant="caption" color="textSecondary" aria-hidden>
            可信度
          </AppText>
        ) : null}
        <Badge label={meta.label} icon={meta.icon} color={meta.solid} accessibilityLabel={view.accessibilityLabel} />
        {/* 徽章已經念了日期：這裡只給眼睛看 */}
        <AppText variant="caption" color="textSecondary" tabular aria-hidden>
          {view.dateText}
        </AppText>
        {explain ? <CircleHelp size={18} color={colors.textSecondary} /> : null}
      </View>
      {view.agingText ? (
        <AppText variant="caption" color="textSecondary" aria-hidden>
          {view.agingText}
        </AppText>
      ) : null}
    </>
  );

  if (!explain) return <View style={styles.box}>{content}</View>;

  return (
    <View style={styles.box}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={view.accessibilityLabel}
        accessibilityHint={CREDIBILITY_BADGE_HINT}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.button, { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' }]}>
        {content}
      </Pressable>
      {/* 一直掛著、用 visible 開關（與合法性說明相同）：關閉有動畫，網頁版關閉後焦點回到這個按鈕 */}
      <CredibilityInfoSheet
        view={view}
        info={credibilityInfo(level, verifiedAt, factType, explain.source, at)}
        visible={open}
        onClose={() => setOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.xxs, alignItems: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
  button: {
    justifyContent: 'center',
    gap: Spacing.xxs,
    minHeight: MIN_TOUCH,
    // 按下時的底色有一點留白，不貼著文字；左邊用負的外距抵掉，徽章仍跟上下文字對齊
    paddingHorizontal: Spacing.xs,
    marginHorizontal: -Spacing.xs,
    borderRadius: Radius.sm,
  },
});
