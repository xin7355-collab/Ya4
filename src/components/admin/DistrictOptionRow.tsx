/**
 * 「改行政區」單選清單的一列：整列可點（單選角色，VoiceOver 唸「已選取／未選取」、區名、離區界多遠與不能選的原因）。
 * - 選了＝CircleDot＋深綠外框；沒選＝Circle＋一般外框：形狀不同，不只靠顏色區分（DESIGN §5）。
 * - 不能選：目前的區＝MapPin＋「目前的區」；別的縣市、判定不出來＝Ban＋原因（警告色）。不能點，
 *   底色換成 surfaceMuted，文字不降透明度（對比照常，原因要讀得清楚）。
 * - 外框寬度固定 2，選取時版面不跳動。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Ban, Circle, CircleDot, MapPin } from '@/components/common/icons';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface Props {
  title: string;
  detail: string;
  /** 不能選的原因；null＝可以選 */
  blocked: string | null;
  /** 目前的區（不能選，圖示與說明和其他原因不同） */
  current?: boolean;
  selected: boolean;
  /** 送出中不能改選 */
  disabled?: boolean;
  onSelect: () => void;
}

export function DistrictOptionRow({ title, detail, blocked, current = false, selected, disabled = false, onSelect }: Props) {
  const { colors } = useAppTheme();
  const off = Boolean(blocked) || disabled;
  const Icon = blocked ? (current ? MapPin : Ban) : selected ? CircleDot : Circle;
  const iconColor = blocked ? (current ? colors.textSecondary : colors.warningText) : selected ? colors.secondary : colors.textSecondary;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled: off }}
      // react-native-web 0.21 不把 accessibilityState 轉成 aria-*（ConfirmFactItem 同樣處理）；iOS 兩個都讀得到
      aria-checked={selected}
      aria-disabled={off}
      accessibilityLabel={[title, detail, blocked].filter(Boolean).join('，')}
      disabled={off}
      onPress={onSelect}
      style={({ pressed }) => [
        styles.item,
        {
          backgroundColor: blocked ? colors.surfaceMuted : colors.card,
          borderColor: selected ? colors.secondary : colors.border,
          opacity: !blocked && disabled ? 0.6 : pressed ? 0.75 : 1,
        },
      ]}>
      <Icon size={24} color={iconColor} />
      <View style={styles.body}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="body" color="textSecondary">
          {detail}
        </AppText>
        {blocked ? (
          <AppText variant="caption" color={current ? 'textSecondary' : 'warningText'}>
            {blocked}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  item: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 2,
  },
  body: { flex: 1, gap: Spacing.xs },
});
