/**
 * 投稿說明（APP_SPEC §4.8.1，P1）：我們收什麼、不收什麼、下一版怎麼回報。文字在 src/constants/submitGuide.ts。
 * P1 不寫入任何投稿資料（e2e `submit-guide.spec.ts` 檢查資料層 0 次呼叫、手機儲存不變）；回報流程在 P1b（§4.8.2）。
 * 匿名使用統計（ADR-0008）：每次進入這一頁記一筆 report_opened（entry = submit_tab），當作資料問題的領先指標；
 * 這是唯一會送到伺服器的東西，使用者在「我的」關閉「分享匿名使用統計」就不送。
 * 聯絡管道（Email／LINE 社群）等創辦人決定後再加（ROADMAP「決策待辦」第 7 項）。
 */
import { useFocusEffect } from 'expo-router';
import { Ban, CircleCheck, ClipboardList } from '@/components/common/icons';
import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import {
  SUBMIT_ACCEPTS,
  SUBMIT_ACCEPTS_NOTE,
  SUBMIT_COMING_SOON_BODY,
  SUBMIT_COMING_SOON_TITLE,
  SUBMIT_REJECTS,
  SUBMIT_STEPS,
} from '@/constants/submitGuide';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { trackReportOpened } from '@/services/analytics';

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
          {SUBMIT_COMING_SOON_TITLE}
        </AppText>
        <AppText variant="body" color="warningText">
          {SUBMIT_COMING_SOON_BODY}
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="我們收什麼" />
        {SUBMIT_ACCEPTS.map((t) => (
          <Bullet key={t} text={t} />
        ))}
        <AppText variant="caption" color="textSecondary">
          {SUBMIT_ACCEPTS_NOTE}
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="我們不收什麼" />
        {SUBMIT_REJECTS.map((t) => (
          <Bullet key={t} ok={false} text={t} />
        ))}
      </Card>

      <Card>
        <SectionHeader title="下一版怎麼回報" />
        {SUBMIT_STEPS.map((t, i) => (
          <View key={t} style={styles.bullet}>
            <ClipboardList size={18} color={colors.text} />
            <AppText variant="body" style={styles.flex}>
              {i + 1}. {t}
            </AppText>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { paddingTop: Spacing.sm },
  bullet: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  flex: { flex: 1 },
});
