/**
 * 找攤位「分享招商清單」（APP_SPEC §4.5）：打開「只看招商中」時出現在狀態文字下面，把清單上的場地、截止日、公告網址
 * 整理成一則文字，傳到 LINE 群組。換條件時整個換掉（呼叫端給 key），上一次的提示不會留在新的清單上。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Share } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useShareRecruitingList } from '@/features/venues/shareList';
import { userErrorMessage } from '@/lib/apiError';
import type { FindVenuesFilters } from '@/types/domain';

export function ShareRecruitingButton({ filters }: { filters: FindVenuesFilters }) {
  const share = useShareRecruitingList();
  const note = share.isError ? `沒有讀到公告。${userErrorMessage(share.error)}` : share.data;
  return (
    <View style={styles.wrap}>
      <Button
        label="分享招商清單"
        icon={Share}
        variant="outline"
        loading={share.isPending}
        accessibilityHint="把這些場地的截止日和公告網址整理成一則文字，傳到 LINE 或其他 App"
        onPress={() => share.mutate(filters)}
      />
      {note ? (
        <AppText variant="caption" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {note}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.xs },
});
