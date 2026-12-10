/**
 * 「改行政區」成功：顯示伺服器實際存下來的結果（districtDone，src/lib/adminVenueDistrict.ts）。
 * - 改回依位置自動判定、位置在區界外，或位置是匯入時估計的、還沒確認（needsReview）：說明之外直接給「位置沒錯」
 *   （同改位置的成功畫面；估計的位置由畫面先跳確認對話框），按了之後換成確認好的說明。
 * - 選錯了：「改行政區」回到選區的畫面（重新讀最新的選項，版本號跟著改好之後的）。
 *   「位置沒錯」還在送的時候不能按：可能先讀到確認之前的版本號，送出被擋下。
 * - 回場地管理頁（要改位置在那裡），或直接看公開的場地頁。
 * - 改到別的縣市（countyLine）：用提醒色寫出「管理的縣市」要選哪裡，不然回到清單會以為場地不見了（#183）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, ExternalLink, LandPlot } from '@/components/common/icons';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { DistrictDone } from '@/lib/adminVenueDistrict';

import { LocationAcceptBlock, type LocationAcceptControl } from './VenueLocationCard';

interface Props {
  done: DistrictDone;
  accept: LocationAcceptControl;
  onEditAgain: () => void;
  onBackToVenue: () => void;
  onOpenPublic: () => void;
}

export function DistrictDoneCard({ done, accept, onEditAgain, onBackToVenue, onOpenPublic }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              已改行政區
            </AppText>
          </View>
          {/* 含場地代碼：CODE_TEXT 關掉上下文替代字，代碼裡數字中間的 x 不會畫成乘號 */}
          <AppText variant="bodyStrong" selectable style={CODE_TEXT}>
            {done.venueLine}
          </AppText>
          <AppText variant="body">{done.changeLine}</AppText>
          {done.countyLine ? (
            <AppText variant="body" color="warningText">
              {done.countyLine}
            </AppText>
          ) : null}
          <AppText variant="body" color={done.note.tone === 'warning' ? 'warningText' : 'text'}>
            {done.note.text}
          </AppText>
          <AppText variant="body" color="textSecondary">
            {done.trustLine}
          </AppText>
        </View>
      </Card>
      <LocationAcceptBlock needsReview={done.needsReview} accept={accept} />
      <Button label="回到場地" onPress={onBackToVenue} />
      <Button
        label="改行政區"
        icon={LandPlot}
        variant="outline"
        disabled={accept.busy}
        accessibilityHint="選錯了的話，回到選區的畫面再選一次"
        onPress={onEditAgain}
      />
      <Button label="看公開的場地頁" icon={ExternalLink} variant="outline" onPress={onOpenPublic} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
