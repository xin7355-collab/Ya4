/**
 * 「修改基本資料」成功：顯示伺服器實際存下來的內容（去掉空白後的文字、清空的欄位不列），不是表單上打的字。
 * 改了哪些、大家看不看得到（outcome，src/lib/adminVenueEdit.ts 的 updatedVenueOutcomeLines）；
 * 可信度依確認方式（官方公告＝官方確認，電話、現場＝近期確認，與場地頁的徽章同一套規則）。
 * 網址是使用者輸入的內容：只當文字顯示（可以選取複製），不在這裡開啟。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck } from '@/components/common/icons';
import { CREDIBILITY, LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { UpdatedVenue } from '@/lib/adminVenueEdit';
import { credibilityLabel } from '@/lib/freshness';

interface Props {
  venue: UpdatedVenue;
  outcome: readonly string[];
  onBackToVenue: () => void;
}

export function UpdatedVenueCard({ venue, outcome, onBackToVenue }: Props) {
  const { colors } = useAppTheme();
  // 剛確認過＝fresh
  const level = CREDIBILITY[credibilityLabel(venue.verificationLevel, 'fresh')].label;
  const legal =
    venue.legalBasis === 'unknown' ? LEGAL_BASIS.unknown.label : `合法性：${LEGAL_BASIS[venue.legalBasis].label}`;
  const details = [
    `${VENUE_KINDS[venue.venueKind].label}・${legal}`,
    venue.districtName && venue.address ? `${venue.districtName}・${venue.address}` : (venue.address ?? venue.districtName),
    venue.managerOrg ? `管理或主辦：${venue.managerOrg}` : null,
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
              已修改「{venue.name}」的基本資料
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
            可信度：{level}・確認時間是現在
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
