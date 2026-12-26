/**
 * 清單卡片、地圖摘要卡的招商：狀態徽章，招商中的在旁邊寫哪天截止（「12/28（一）截止」）。
 * 內容由 src/lib/recruitment.ts cardRecruitment 決定。兩個包在一起換行：窄螢幕放不下時整組往下一行，
 * 不會讓「招商中」留在上一行、截止日掉到下一行。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import type { CardRecruitment } from '@/lib/recruitment';

export function CardRecruitmentBadge({ recruitment }: { recruitment: CardRecruitment | null }) {
  if (!recruitment) return null;
  const meta = recruitment.status ? RECRUITMENT_STATUS[recruitment.status] : null;
  return (
    <View style={styles.row}>
      {meta ? <Badge label={meta.label} icon={meta.icon} color={meta.solid} /> : null}
      {recruitment.deadline ? (
        <AppText variant="captionStrong" tabular accessibilityLabel={recruitment.spokenDeadline ?? undefined} style={styles.deadline}>
          {recruitment.deadline}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // flexShrink：字放到最大、整組比卡片寬時，在組裡面換行，不要凸出卡片
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.xs, flexShrink: 1 },
  deadline: { marginRight: Spacing.xs },
});
