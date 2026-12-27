/**
 * 「我的 → 本機資料」的匿名使用統計（ADR-0008 §4；卡片與清除快取、清除收藏在 LocalDataCard）：
 * - 「分享匿名使用統計」開關：預設開；關閉後立刻停止送出並清空待送資料（記在這支手機）。
 * - 「重設統計 ID」：換一個新的匿名編號，之後的統計和之前的連不起來。網頁版 Alert 不會顯示（react-native-web
 *   的 Alert 是空的），所以不跳確認視窗；重設不會刪掉任何使用者資料，按了直接生效並在下方說明結果。
 * 文字要讓沒有技術背景的攤販看得懂：送什麼、不送什麼、怎麼關。預設開啟是否需事前同意，待律師確認。
 * 網頁版（ADR-0022）不連資料庫、什麼都不送：只說明，不放按了沒有作用的開關。
 */
import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { RotateCcw } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAnalyticsSettings } from '@/services/analytics/hooks';
import { dataMode } from '@/services/repositories';

export function AnalyticsSettings() {
  if (dataMode === 'files') {
    return (
      <AppText variant="caption" color="textSecondary">
        網頁版不會送出任何使用統計，搜尋的字和你的位置也只在這支手機上用。
      </AppText>
    );
  }
  return <AnalyticsControls />;
}

function AnalyticsControls() {
  const { colors } = useAppTheme();
  const { enabled, sending, setEnabled, resetId } = useAnalyticsSettings();
  const [status, setStatus] = useState<string | null>(null);

  const onToggle = (value: boolean) => {
    setStatus(value ? '已開啟匿名使用統計。' : '已關閉：之後不會再送出，還沒送出的也已清除。');
    setEnabled(value).catch(() => setStatus('設定沒有存成功，請再切換一次。'));
  };

  const onReset = () => {
    resetId().then(
      () => setStatus('已換成新的統計 ID，之後的統計不會和之前的連在一起。'),
      () => setStatus('重設沒有成功，請再按一次。'),
    );
  };

  const notSendingNote = sending
    ? null
    : dataMode === 'mock'
      ? '目前是示意資料模式，不會送出任何統計。'
      : '開發版不會送出統計。';

  return (
    <>
      <View style={styles.row}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">分享匿名使用統計</AppText>
          <AppText variant="caption" color="textSecondary">
            幫我們知道哪些功能真的有用。只會送出一組匿名編號和你做了什麼（例如打開場地頁、按了導航），
            不含你的位置、搜尋的字或任何個人資料。編號每 90 天自動更換，原始紀錄保留 90 天。
          </AppText>
        </View>
        <Switch
          value={enabled}
          onValueChange={onToggle}
          accessibilityLabel="分享匿名使用統計"
          trackColor={{ true: colors.tint, false: colors.border }}
          style={styles.switch}
        />
      </View>
      {notSendingNote ? (
        <AppText variant="caption" color="textSecondary">
          {notSendingNote}
        </AppText>
      ) : null}
      <ListRow
        icon={RotateCcw}
        title="重設統計 ID"
        subtitle="換一組新的匿名編號，之後的統計不會和之前的連在一起。"
        onPress={onReset}
      />
      {status ? (
        <AppText variant="caption" color="textSecondary" accessibilityLiveRegion="polite">
          {status}
        </AppText>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: MIN_TOUCH },
  flex: { flex: 1, gap: Spacing.xs },
  switch: { minHeight: MIN_TOUCH, justifyContent: 'center' },
});
