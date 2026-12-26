/**
 * 公開場地頁的招商模組：每一筆用 RecruitmentItem 顯示（管理員的招商表單預覽也用它），
 * 最後固定顯示免責（含「本平台不經手報名與金流，請勿先匯款」）。
 * 場地暫停營業或已歇業時，最上面先提醒（venueClosureNotice 的 recruitmentNote）；已歇業不顯示報名按鈕。
 * 公有市場、攤販集中區、合法夜市沒有在招攤時，免責之前列出攤位怎麼申請（guide；src/lib/stallApplication.ts）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { StallGuide } from '@/lib/stallApplication';
import type { VenueClosureNotice } from '@/lib/venueStatus';
import type { Recruitment } from '@/types/domain';

import { Disclaimer } from './Disclaimer';
import { RecruitmentItem } from './RecruitmentItem';
import { StallApplicationGuide } from './StallApplicationGuide';

export function RecruitmentSection({
  recruitments,
  venueId,
  now,
  closure = null,
  guide = null,
}: {
  recruitments: Recruitment[];
  /** 這些招商屬於哪個場地（記錄可行動點擊用） */
  venueId?: string;
  /** 由畫面的共用時鐘傳入（useClock('minute')）：開著頁面跨過截止也會更新；見 src/lib/clock.ts */
  now: Date;
  /** 場地暫停營業／已歇業（營業中傳 null） */
  closure?: VenueClosureNotice | null;
  /** 這裡的攤位怎麼申請（stallGuide；沒有規定可以列、正在招攤時是 null） */
  guide?: StallGuide | null;
}) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.list}>
      {recruitments.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          尚無招商資訊。
        </AppText>
      ) : null}
      {closure && recruitments.length > 0 ? (
        <View style={[styles.note, { backgroundColor: colors.warningBg }]}>
          <AppText variant="body" color="warningText">
            {closure.recruitmentNote}
          </AppText>
        </View>
      ) : null}
      {recruitments.map((r) => (
        <RecruitmentItem
          key={r.id}
          recruitment={r}
          venueId={venueId}
          now={now}
          hideApply={closure?.hideApply}
          explainCredibility
        />
      ))}
      {guide ? <StallApplicationGuide guide={guide} /> : null}
      <Disclaimer />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.lg },
  note: { borderRadius: Radius.md, padding: Spacing.md },
});
