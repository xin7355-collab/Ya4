/**
 * 新增場地成功：顯示伺服器判定的行政區與狀態；位置在行政區界外（needs_review）時提醒確認，
 * 並給「確認位置」直接到場地管理頁（「位置沒錯」「改位置」「改行政區」在那裡）。
 * 代碼（short_id）讓創辦人回報問題時可以直接告訴 Claude 是哪一筆。
 * 建好之後最常做的下一步是補營業時段（上線門檻三項之一），所以放在第一個按鈕。
 * 場地不在「管理的縣市」（地圖點到縣界外）：countyLine 寫出要切到哪裡，場地清單才找得到它（#183）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CalendarClock, CircleAlert, CircleCheck, CirclePlus, MapPinned } from '@/components/common/icons';
import { CODE_TEXT, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { CreatedVenue } from '@/lib/adminVenue';

interface Props {
  venue: CreatedVenue;
  /** 場地不在管理的縣市時的提醒（createdVenueCountyLine）；在的話是 null */
  countyLine: string | null;
  onAddAnother: () => void;
  onOpenVenue: () => void;
  onAddSession: () => void;
  /** 場地管理頁（位置要確認時的「確認位置」） */
  onManageVenue: () => void;
  onBackHome: () => void;
}

export function CreatedVenueCard({
  venue,
  countyLine,
  onAddAnother,
  onOpenVenue,
  onAddSession,
  onManageVenue,
  onBackHome,
}: Props) {
  const { colors } = useAppTheme();
  const district = venue.districtName ?? '（沒有判定到行政區）';
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              已建立「{venue.name}」
            </AppText>
          </View>
          <AppText variant="body">
            {district}・{venue.status === 'published' ? '已發佈，所有人都看得到' : '草稿，只有管理員看得到'}
          </AppText>
          <AppText variant="caption" color="textSecondary" style={CODE_TEXT}>
            代碼 {venue.shortId}（回報問題時可以告訴 Claude）
          </AppText>
          {countyLine ? (
            <AppText variant="body" color="warningText">
              {countyLine}
            </AppText>
          ) : null}
        </View>
      </Card>
      {venue.needsReview ? (
        <Card style={{ backgroundColor: colors.warningBg }}>
          <View style={styles.box}>
            <View style={styles.row}>
              <CircleAlert size={22} color={colors.warningText} />
              <AppText variant="body" color="warningText" style={styles.flex} accessibilityRole="alert">
                位置在行政區界外，系統先歸到「{district}」。請到場地管理頁確認：位置和區都沒錯按「位置沒錯」，位置不對按「改位置」。
              </AppText>
            </View>
            <Button label="確認位置" icon={MapPinned} variant="outline" onPress={onManageVenue} />
          </View>
        </Card>
      ) : null}
      <Button label="補營業時段" icon={CalendarClock} onPress={onAddSession} />
      <Button label="再新增一筆" icon={CirclePlus} variant="outline" onPress={onAddAnother} />
      {venue.status === 'published' ? <Button label="看場地頁" variant="outline" onPress={onOpenVenue} /> : null}
      <Button label="回管理首頁" variant="outline" onPress={onBackHome} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
