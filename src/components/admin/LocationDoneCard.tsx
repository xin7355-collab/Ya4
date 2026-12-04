/**
 * 「改位置」成功：顯示伺服器實際存下來的結果（locationDone，src/lib/adminVenueLocation.ts）。
 * - 原本的座標可以選取複製：稽核紀錄對位置只存雜湊，記不到原本在哪裡；改錯了照著用「貼上座標」改回去。
 * - 位置在行政區界外（needsReview）：說明之外直接給「位置沒錯」，不必再回管理頁找；按了之後換成確認好的說明。
 * - 「改行政區」：新位置判定的區不對（位置沒錯、場地屬於隔壁的區）時，不必回管理頁找。
 * - 回場地管理頁，或直接看公開的場地頁（確認攤販看到的地圖與導航）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, ExternalLink, LandPlot } from '@/components/common/icons';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { LocationDone } from '@/lib/adminVenueLocation';

import { LocationAcceptBlock, type LocationAcceptControl } from './VenueLocationCard';

interface Props {
  done: LocationDone;
  accept: LocationAcceptControl;
  onEditDistrict: () => void;
  onBackToVenue: () => void;
  onOpenPublic: () => void;
}

export function LocationDoneCard({ done, accept, onEditDistrict, onBackToVenue, onOpenPublic }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              已儲存新位置
            </AppText>
          </View>
          {/* 含場地代碼：CODE_TEXT 關掉上下文替代字，代碼裡數字中間的 x 不會畫成乘號 */}
          <AppText variant="bodyStrong" selectable style={CODE_TEXT}>
            {done.venueLine}
          </AppText>
          <AppText variant="body" style={CODE_TEXT}>
            新的位置：{done.newLocation}
          </AppText>
          <AppText variant="body">{done.movedText}</AppText>
          <AppText variant="body" color={done.district.tone === 'warning' ? 'warningText' : 'text'}>
            {done.district.text}
          </AppText>
          <AppText variant="body" color="textSecondary">
            {done.trustLine}
          </AppText>
        </View>
      </Card>
      <LocationAcceptBlock needsReview={done.needsReview} accept={accept} />
      <Card>
        <View style={styles.box}>
          <AppText variant="captionStrong">原本的位置</AppText>
          <AppText variant="body" selectable style={CODE_TEXT}>
            {done.previousLocation}
          </AppText>
          <AppText variant="caption" color="textSecondary">
            改錯了的話：長按上面的數字複製，回場地管理頁再按一次「改位置」，用「貼上座標」貼上，就能改回去。
          </AppText>
        </View>
      </Card>
      <Button label="回到場地" onPress={onBackToVenue} />
      <Button
        label="改行政區"
        icon={LandPlot}
        variant="outline"
        accessibilityHint="位置沒錯、但場地屬於隔壁的區時，指定場地歸哪一區"
        onPress={onEditDistrict}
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
