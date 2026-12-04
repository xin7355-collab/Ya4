/**
 * 示意資料模式的橫幅（APP_SPEC §3.4、DESIGN §5.8）：沒有設定 Supabase 時（網頁預覽、本機開發），
 * 每一頁最上方常駐「目前顯示示意資料，並非真實場地資訊」。正式資料（iPhone 的 Expo Go）不顯示。
 *
 * - 放在 Screen 最上方、網路橫幅上面：一直都在的放上面，忽隱忽現的網路橫幅放下面，這條才不會跟著跳。
 * - 這是「整個 App 都是示意資料」的說明，一頁只說一次：取代原本首頁與找攤位標題旁的「示意資料」徽章，
 *   以及清單、場地頁的示意說明（那兩處改成只在正式資料裡混到示意場地時才出現）。
 *   個別示意場地的「示意」徽章照舊（DESIGN §5.8：名稱可能被截斷）。
 * - 不是 live region：每一頁都在、內容不變，換頁就唸一次會很吵；讀螢幕軟體照順序讀到它。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DEMO_MODE_BANNER } from '@/constants/attribution';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { dataMode } from '@/services/repositories';

export function DemoModeBanner() {
  const { colors } = useAppTheme();
  if (dataMode !== 'mock') return null;
  return (
    <View testID="demo-mode-banner" style={[styles.bar, { backgroundColor: colors.demoBg }]}>
      <AppText variant="captionStrong" color="demoText" style={styles.text}>
        {DEMO_MODE_BANNER}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { width: '100%' },
  text: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.xs,
  },
});
