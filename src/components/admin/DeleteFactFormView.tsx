/**
 * 「刪除（建錯了）」表單——營業時段、攤位費方案、招商（只負責顯示與輸入；規則在 src/lib/adminDeleteFact.ts，
 * 送出與二次確認在畫面 DeleteFactScreen.native.tsx）。
 * 由上而下：要刪除的是哪一筆（與場地管理頁清單同一套摘要，認得出來）→ 什麼時候才用刪除（其他情況改用修改）→
 * 會發生什麼（一定會發生的事）與要先知道的事（前後接著的期間、刪掉就沒有了，警告色）→ 刪除原因 → 送出按鈕
 * （紅字紅框＝不能復原，按了會先跳確認）。原因的錯誤在第一次按送出之後才顯示。
 * 摘要裡的備註、聯絡說明是管理員輸入的內容：只當文字顯示。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, Trash2 } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  DELETE_FACT_REASON_MAX,
  deleteFactEffects,
  deleteFactSubmitLabel,
  deleteFactWhenToUse,
  type DeletableFactType,
  type DeleteFactErrors,
  type DeleteTargetSummary,
} from '@/lib/adminDeleteFact';
import { charCount } from '@/lib/adminVenue';

interface Props {
  type: DeletableFactType;
  /** 打開時的場地名稱 */
  venueName: string;
  summary: DeleteTargetSummary;
  warnings: readonly string[];
  reason: string;
  onChangeReason: (reason: string) => void;
  errors: DeleteFactErrors;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function DeleteFactFormView({
  type,
  venueName,
  summary,
  warnings,
  reason,
  onChangeReason,
  errors,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="要刪除的是這一筆" subtitle={`場地：${venueName}`} />
          <View style={styles.titleRow}>
            <AppText variant="bodyStrong" style={styles.shrink}>
              {summary.title}
            </AppText>
            {summary.badge ? <Badge label={summary.badge} variant="outline" color={colors.textSecondary} /> : null}
          </View>
          {summary.lines.map((line, i) => (
            <AppText key={`${i}-${line}`} variant="body" tabular>
              {line}
            </AppText>
          ))}
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="什麼時候用刪除" />
          <AppText variant="body">{deleteFactWhenToUse(type)}</AppText>
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="會發生什麼" />
          {deleteFactEffects(type).map((line) => (
            <AppText key={line} variant="body">
              {line}
            </AppText>
          ))}
          {warnings.map((line) => (
            <View key={line} style={styles.row}>
              <CircleAlert size={20} color={colors.warningText} />
              <AppText variant="body" color="warningText" style={styles.flex}>
                {line}
              </AppText>
            </View>
          ))}
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="刪除原因" subtitle="只有管理員看得到；日後要查為什麼刪掉，就看這裡" />
          <TextField
            label="刪除原因"
            placeholder="例：重複建立、建到別的場地"
            hint={`最多 ${DELETE_FACT_REASON_MAX} 字（現在 ${charCount(reason.trim())} 字）`}
            value={reason}
            onChangeText={onChangeReason}
            multiline
            maxLength={DELETE_FACT_REASON_MAX + 20}
            error={showErrors ? (errors.reason ?? null) : null}
          />
        </View>
      </Card>

      {submitError ? (
        <Card>
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {submitError}
            </AppText>
            {submitAction}
          </View>
        </Card>
      ) : null}
      <Button
        label={deleteFactSubmitLabel(type)}
        icon={Trash2}
        variant="danger"
        loading={busy}
        disabled={busy}
        accessibilityHint="按下去會先請你確認一次"
        onPress={onSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: Spacing.sm },
  // 文字用 flex: 1（基準寬度 0）：長句子不會把左邊的圖示擠小（網頁版的 svg 預設會跟著縮）
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
});
