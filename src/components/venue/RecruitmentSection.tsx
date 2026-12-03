/**
 * 公開場地頁的招商模組：每一筆用 RecruitmentItem 顯示（管理員的招商表單預覽也用它），
 * 最後固定顯示免責（含「本平台不經手報名與金流，請勿先匯款」）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Spacing } from '@/constants/theme';
import type { Recruitment } from '@/types/domain';

import { Disclaimer } from './Disclaimer';
import { RecruitmentItem } from './RecruitmentItem';

export function RecruitmentSection({
  recruitments,
  venueId,
  now = new Date(),
}: {
  recruitments: Recruitment[];
  /** 這些招商屬於哪個場地（記錄可行動點擊用） */
  venueId?: string;
  now?: Date;
}) {
  return (
    <View style={styles.list}>
      {recruitments.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          尚無招商資訊。
        </AppText>
      ) : null}
      {recruitments.map((r) => (
        <RecruitmentItem key={r.id} recruitment={r} venueId={venueId} now={now} />
      ))}
      <Disclaimer />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.lg },
});
