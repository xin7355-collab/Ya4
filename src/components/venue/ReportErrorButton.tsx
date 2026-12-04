/**
 * 場地頁最下面的「回報錯誤」（APP_SPEC §4.4 第 9 項「免責文字＋回報更正」）。
 *
 * P1 還沒有回報流程（P1b：要登入、先審後發，§4.8.2）；Email／LINE 社群這類聯絡管道等創辦人決定
 * （ROADMAP「決策待辦」第 7 項），決定後改成帶入場地名與代碼的外部連結（§4.8.1）。
 * 現在按下：記一筆 report_opened（ADR-0008：資料問題的領先指標），在按鈕下面說明什麼時候能回報。
 * 不用 Alert：網頁版的 Alert.alert 沒有作用，按了等於沒反應。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Flag } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { trackReportOpened } from '@/services/analytics';

const REPORT_COMING_SOON =
  '回報功能將在下一版開放，屆時需要登入。現在可以先把錯誤的地方記下來（截圖也可以），開放後再回報。';

export function ReportErrorButton({ venueId }: { venueId: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View style={styles.wrap}>
      <Button
        label="回報錯誤"
        icon={Flag}
        variant="outline"
        onPress={() => {
          trackReportOpened(venueId, 'venue_detail');
          setShown(true);
        }}
      />
      {shown ? (
        <AppText variant="body" color="textSecondary" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {REPORT_COMING_SOON}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.xs },
});
