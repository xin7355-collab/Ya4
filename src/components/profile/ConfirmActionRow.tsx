/**
 * 「我的 → 本機資料」裡會清掉資料的一列（清除快取、清除收藏；APP_SPEC §4.9「各自確認」）：
 * 按一下在下方展開確認區（問題、說明、取消、確認），按了確認才執行；做完把結果寫在這一列下面。
 * - 不用 Alert.alert：react-native-web 的 Alert 是空函式，網頁版按了會沒有任何反應。兩個平台用同一套畫面，e2e 也測得到。
 * - 「取消」放在前面（離剛按的那一列最近）：連按兩下時按到的是取消，不是清除。
 * - 執行中兩個按鈕都不能按（不會重複執行）；做完自動收起。
 * - 列變成不能按（例：收藏已經被清空）時，展開中的確認區一起收起，免得按到過時的「清除 3 個收藏」。
 * - 螢幕閱讀器：iOS 的 VoiceOver 不會自己念新出現的內容，所以展開與做完都主動念一次；Android 與網頁靠 live region。
 */
import { useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import type { LucideIcon } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { ActionResult, ClearActionView } from '@/lib/localData';

interface Props {
  icon: LucideIcon;
  title: string;
  view: ClearActionView;
  /** 按了確認後執行；回傳要顯示的結果（hook 已處理錯誤，這裡只防萬一） */
  onConfirm: () => Promise<ActionResult>;
}

type Phase = 'idle' | 'confirming' | 'working';

const UNEXPECTED: ActionResult = { ok: false, message: '沒有完成，請再按一次。' };

function announce(message: string) {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
}

export function ConfirmActionRow({ icon, title, view, onConfirm }: Props) {
  const { colors } = useAppTheme();
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<ActionResult | null>(null);
  // 確認中而列變成不能按（例：收藏在別的分頁被清空）：收起來，之後又能按時也不會自己再展開。
  // 依 React 文件「在 render 中依 props 調整 state」，不另跑 effect；執行中照常顯示到做完
  if (phase === 'confirming' && view.disabled) setPhase('idle');
  const shown = phase !== 'idle';

  const toggle = () => {
    if (shown) {
      setPhase('idle');
      return;
    }
    setResult(null);
    setPhase('confirming');
    announce(`${view.confirmTitle}${view.confirmDetail}`);
  };

  const confirm = () => {
    setPhase('working');
    void onConfirm()
      .catch(() => UNEXPECTED)
      .then((r) => {
        setResult(r);
        setPhase('idle');
        announce(r.message);
      });
  };

  return (
    <View>
      <ListRow
        icon={icon}
        title={title}
        subtitle={view.subtitle}
        subtitleLines={0}
        onPress={toggle}
        disabled={view.disabled || phase === 'working'}
        expanded={shown}
      />
      {shown ? (
        <View style={[styles.confirm, { borderColor: colors.danger }]} accessibilityLiveRegion="polite">
          <AppText variant="bodyStrong">{view.confirmTitle}</AppText>
          <AppText variant="caption" color="textSecondary">
            {view.confirmDetail}
          </AppText>
          <View style={styles.buttons}>
            <Button
              label="取消"
              variant="outline"
              disabled={phase === 'working'}
              onPress={() => setPhase('idle')}
              style={styles.cancel}
            />
            <Button
              label={view.confirmLabel}
              variant="danger"
              icon={icon}
              loading={phase === 'working'}
              onPress={confirm}
              style={styles.confirmButton}
            />
          </View>
        </View>
      ) : null}
      {result ? (
        <AppText
          variant="caption"
          color={result.ok ? 'textSecondary' : 'danger'}
          accessibilityLiveRegion="polite"
          style={styles.result}>
          {result.message}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  confirm: {
    marginTop: Spacing.sm,
    padding: Spacing.md,
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radius.md,
  },
  // 寬度夠就並排（確認按鈕比較寬，「清除 200 個收藏」不會斷成兩行），320pt 窄螢幕或大字級時自動換成上下兩排
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  cancel: { flexGrow: 1, flexBasis: 88 },
  confirmButton: { flexGrow: 2, flexBasis: 160 },
  result: { marginTop: Spacing.xs, paddingHorizontal: Spacing.xs },
});
