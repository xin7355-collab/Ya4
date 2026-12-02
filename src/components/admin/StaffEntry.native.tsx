/**
 * 「我的」頁最底部的小字入口：「管理員登入」（ADR-0003：不在主要動線）。只在 iOS／Android、而且有連線雲端資料庫時出現；
 * 已經登入（含兩步驟驗證進行中）時改成「管理模式」。網頁版見 StaffEntry.tsx（不顯示）。
 */
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { MIN_TOUCH } from '@/constants/theme';
import { useStaffStep } from '@/features/account/useStaff';
import { isSupabaseConfigured } from '@/services/supabase/client';

export function StaffEntry() {
  const router = useRouter();
  const step = useStaffStep();
  if (!isSupabaseConfigured) return null;
  const label = step.data && step.data.kind !== 'signed-out' ? '管理模式' : '管理員登入';
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={() => router.push('/staff')}
      hitSlop={8}
      style={styles.link}>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { minHeight: MIN_TOUCH, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 12 },
});
