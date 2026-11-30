/**
 * 投稿說明（P1）：投稿流程在 P1b 開放（需登入、先審後發）。
 * 內容政策：只收錄有管理單位／主辦單位／合法招商的地點。
 * 匿名使用統計（ADR-0008）：每次進入這一頁記一筆 report_opened（entry = submit_tab），當作資料問題的領先指標。
 */
import { useFocusEffect } from 'expo-router';
import {
  Ban,
  CircleCheck,
  ClipboardList,
  ShieldCheck,
} from '@/components/common/icons';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { trackReportOpened } from '@/services/analytics';

const CAN_SUBMIT = [
  '新的場地：公有市場、夜市、黃昏市場、商圈、假日市集、廟會或活動招商',
  '營業時段：哪幾天、幾點到幾點（跨午夜也可以）',
  '攤位費：租金、管理費、清潔費、電費、押金、抽成，以及收費單位',
  '招商資訊：報名期間、方式、名額、品項限制',
  '錯誤回報：已歇業、搬遷、資訊過時',
];

const STEPS = [
  '登入後填寫投稿表單，附上來源（公告連結、照片或實地觀察日期）',
  '系統檢查重複與格式，送進審核佇列',
  '管理員確認後發佈，並標示來源與確認日期',
];

function Bullet({ text, ok = true }: { text: string; ok?: boolean }) {
  const { colors } = useAppTheme();
  const Icon = ok ? CircleCheck : Ban;
  return (
    <View style={styles.bullet}>
      <Icon size={18} color={ok ? colors.text : colors.accentText} />
      <AppText variant="body" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

export default function SubmitScreen() {
  const { colors } = useAppTheme();
  useFocusEffect(
    useCallback(() => {
      trackReportOpened(null, 'submit_tab');
    }, []),
  );
  return (
    <Screen edges={['top']}>
      <AppText variant="display" accessibilityRole="header" style={styles.title}>
        投稿
      </AppText>
      <Card style={{ backgroundColor: colors.warningBg, borderColor: colors.warningBg }}>
        <AppText variant="bodyStrong" color="warningText">
          投稿功能將在下一版開放
        </AppText>
        <AppText variant="body" color="warningText">
          屆時需要登入，所有投稿先審後發。現在可以先瀏覽臺中試點的資料，看看哪些資訊對你最有用。
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="可以投稿什麼" />
        {CAN_SUBMIT.map((t) => (
          <Bullet key={t} text={t} />
        ))}
      </Card>

      <Card>
        <SectionHeader title="投稿流程" />
        {STEPS.map((t, i) => (
          <View key={t} style={styles.bullet}>
            <ClipboardList size={18} color={colors.text} />
            <AppText variant="body" style={styles.flex}>
              {i + 1}. {t}
            </AppText>
          </View>
        ))}
      </Card>

      <Card>
        <SectionHeader title="內容政策" />
        <View style={styles.bullet}>
          <ShieldCheck size={18} color={colors.text} />
          <AppText variant="body" style={styles.flex}>
            只收錄有管理單位、主辦單位或合法招商的地點。
          </AppText>
        </View>
        <Bullet
          ok={false}
          text="不收錄「路邊空地可以擺」等可能違反道路交通管理處罰條例或各縣市攤販管理自治條例的地點。"
        />
        <Bullet ok={false} text="不收錄個人姓名、手機、LINE 等私人聯絡方式；只留管理單位或主辦單位的公開聯絡管道。" />
        <Bullet ok={false} text="不接受未經授權的照片或文字；請提供自己拍攝或官方公開的資料。" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
  bullet: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  flex: { flex: 1 },
});
