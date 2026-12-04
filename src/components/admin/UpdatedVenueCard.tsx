/**
 * 「修改基本資料」成功：顯示伺服器實際存下來的內容（去掉空白後的文字、清空的欄位不列），不是表單上打的字。
 * 改了哪些、大家看不看得到（outcome，src/lib/adminVenueEdit.ts 的 updatedVenueOutcomeLines）；
 * 最後一行（updatedVenueTrustLine）：查證後修改＝可信度依確認方式（官方公告＝官方確認，電話、現場＝近期確認，
 * 與場地頁的徽章同一套規則）、確認時間是現在；只改錯字＝來源、可信度、確認時間都維持原本的，寫出上次確認多久以前。
 * 網址、電話是使用者輸入的內容：只當文字顯示（可以選取複製），不在這裡開啟或撥號。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck } from '@/components/common/icons';
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { updatedVenueTrustLine, type UpdatedVenue, type VenueEditMode } from '@/lib/adminVenueEdit';

interface Props {
  venue: UpdatedVenue;
  /** 這次是查證後修改還是只改錯字（標題與最後一行不同） */
  mode: VenueEditMode;
  outcome: readonly string[];
  onBackToVenue: () => void;
}

export function UpdatedVenueCard({ venue, mode, outcome, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  // 「上次確認多久以前」只看日期：換日時更新的共用時鐘
  const today = useClock('day');
  const legal =
    venue.legalBasis === 'unknown' ? LEGAL_BASIS.unknown.label : `合法性：${LEGAL_BASIS[venue.legalBasis].label}`;
  const details = [
    `${VENUE_KINDS[venue.venueKind].label}・${legal}`,
    venue.districtName && venue.address ? `${venue.districtName}・${venue.address}` : (venue.address ?? venue.districtName),
    venue.managerOrg ? `管理或主辦：${venue.managerOrg}` : null,
    venue.contactPhone ? `電話：${venue.contactPhone}` : null,
    venue.websiteUrl ? `官方網站：${venue.websiteUrl}` : null,
    venue.socialUrl ? `社群專頁：${venue.socialUrl}` : null,
  ].filter((s): s is string => Boolean(s));

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box} accessibilityLiveRegion="polite">
          <View style={styles.row}>
            <CircleCheck size={24} color={colors.primary} />
            <AppText variant="heading" style={styles.flex} accessibilityRole="header">
              {mode === 'typo' ? `已改正「${venue.name}」的錯字` : `已修改「${venue.name}」的基本資料`}
            </AppText>
          </View>
          {outcome.map((line) => (
            <AppText key={line} variant="body">
              {line}
            </AppText>
          ))}
          {details.map((line) => (
            <AppText key={line} variant="caption" color="textSecondary" selectable>
              {line}
            </AppText>
          ))}
          <AppText variant="caption" color="textSecondary">
            {updatedVenueTrustLine(venue, mode, today)}
          </AppText>
        </View>
      </Card>
      <Button label="回到場地" onPress={onBackToVenue} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
