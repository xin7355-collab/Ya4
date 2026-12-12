/**
 * 「一次發佈草稿」清單的一列：左邊整塊是勾選框（VoiceOver 唸「已勾選／未勾選」），右邊一顆「打開」到場地管理頁看內容。
 * 兩個分開的觸控目標（各 ≥ 44pt），讀螢幕各自找得到：按鈕包在勾選框裡面的話，VoiceOver 只會唸外面那一個。
 * 不能發佈的（位置是估計的、還沒確認）左邊不是勾選框：寫原因，要處理就按「打開」。合法性未查證的照樣可以勾（ADR-0021）。
 * 勾選＝SquareCheck＋深綠外框，未勾選＝Square，不能勾＝Ban 圖示＋原因文字：不只靠顏色（DESIGN §5）。
 * 外框寬度固定 2，勾選時版面不跳動（同「確認資料仍正確」的勾選列）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Ban, ChevronRight, Square, SquareCheck } from '@/components/common/icons';
import { CODE_TEXT, MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { PublishCandidate } from '@/lib/adminBulkPublish';
import { factBadges } from '@/lib/adminVenueList';

import { FactBadges } from './FactBadges';

interface Props {
  candidate: PublishCandidate;
  checked: boolean;
  /** 送出中，或已經勾滿 50 個而這一列沒勾：不能按 */
  disabled: boolean;
  onToggle: () => void;
  onOpen: () => void;
}

export function PublishDraftRow({ candidate, checked, disabled, onToggle, onOpen }: Props) {
  const { colors } = useAppTheme();
  const { item, blockedReason } = candidate;
  const meta = `${item.districtName ?? '未判定行政區'}・代碼 ${item.shortId}`;
  // 估計的位置不能勾，原因寫在 blockedReason：不再重複一句
  const note = item.needsReview && !item.locationEstimated ? '位置要確認（在行政區界外）' : null;
  const badgesA11y = factBadges({ session: item.session, fee: item.fee, recruitment: item.recruitment }).map((b) => b.a11y);
  const a11y = [item.name, meta, note, blockedReason, ...badgesA11y].filter(Boolean).join('，');

  const texts = (
    <View style={styles.texts}>
      <AppText variant="bodyStrong" numberOfLines={2}>
        {item.name}
      </AppText>
      <AppText variant="caption" color="textSecondary" style={CODE_TEXT}>
        {meta}
      </AppText>
      {note ? (
        <AppText variant="captionStrong" color="warningText">
          {note}
        </AppText>
      ) : null}
      {blockedReason ? (
        <AppText variant="captionStrong" color="warningText">
          {blockedReason}
        </AppText>
      ) : null}
      <FactBadges states={item} />
    </View>
  );

  const Icon = checked ? SquareCheck : Square;
  return (
    <View
      style={[
        styles.row,
        { backgroundColor: colors.card, borderColor: checked ? colors.secondary : colors.border },
      ]}>
      {blockedReason ? (
        <View style={styles.main} accessible accessibilityLabel={`不能勾選：${a11y}`}>
          <Ban size={24} color={colors.textSecondary} />
          {texts}
        </View>
      ) : (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked, disabled }}
          // react-native-web 0.21 不把 accessibilityState 轉成 aria-*（ConfirmFactItem 同樣處理）；iOS 兩個都讀得到
          aria-checked={checked}
          accessibilityLabel={a11y}
          disabled={disabled}
          onPress={onToggle}
          style={({ pressed }) => [styles.main, { opacity: disabled ? 0.6 : pressed ? 0.75 : 1 }]}>
          <Icon size={24} color={checked ? colors.secondary : colors.textSecondary} />
          {texts}
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        // 以畫面上的字開頭（語音控制說「點 打開」才點得到），後面接場地名稱分得出是哪一列
        accessibilityLabel={`打開 ${item.name}`}
        accessibilityHint="到場地管理頁看內容或修改"
        onPress={onOpen}
        hitSlop={4}
        style={({ pressed }) => [styles.open, { borderLeftColor: colors.border, opacity: pressed ? 0.6 : 1 }]}>
        {/* 字與圖示用對比測試涵蓋的顏色（text、textSecondary 對 card，src/lib/__tests__/contrast.test.ts） */}
        <AppText variant="captionStrong">打開</AppText>
        <ChevronRight size={18} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderRadius: Radius.md,
    borderWidth: 2,
    overflow: 'hidden',
  },
  main: {
    flex: 1,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    padding: Spacing.md,
  },
  texts: { flex: 1, gap: Spacing.xs },
  open: {
    minWidth: MIN_TOUCH + Spacing.md,
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingHorizontal: Spacing.sm,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
});
