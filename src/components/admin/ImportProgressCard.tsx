/**
 * 匯入中的進度（上傳＋套用）與中斷時的下一步。
 * - 進度條用 progressbar 角色並帶百分比，VoiceOver 會唸出來；文字也寫出已處理、新增、有問題的列數（不只靠進度條）
 * - 中斷（網路斷線、伺服器擋下）時：說明原因（importRunErrorInfo）、「繼續匯入」從斷掉的地方接著做、
 *   「放棄」停止剩下的列（攤位費是剩下的方案；確認對話框在畫面）
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePause, RotateCcw } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  importProgressRatio,
  importProgressText,
  stopImportLabel,
  type ImportRowPayload,
  type ImportRun,
} from '@/lib/adminImport';

interface Props {
  run: ImportRun<ImportRowPayload>;
  running: boolean;
  /** 中斷的原因；null＝沒有中斷 */
  error: string | null;
  /** 權限錯誤時的「重新登入」 */
  errorAction?: ReactNode;
  onContinue: () => void;
  onCancel: () => void;
  cancelling: boolean;
  cancelError: string | null;
}

export function ImportProgressCard({
  run,
  running,
  error,
  errorAction,
  onContinue,
  onCancel,
  cancelling,
  cancelError,
}: Props) {
  const { colors } = useAppTheme();
  const pct = Math.floor(importProgressRatio(run) * 100);
  const text = importProgressText(run);
  return (
    <Card>
      <SectionHeader title={error ? '匯入中斷了' : running ? '匯入中' : '準備匯入'} />
      <View style={styles.box}>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="匯入進度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: error ? colors.danger : colors.primary }]} />
        </View>
        <AppText variant="bodyStrong" accessibilityLiveRegion="polite">
          {text}
        </AppText>
        {running ? (
          <AppText variant="caption" color="textSecondary">
            匯入時請留在這個畫面、不要關掉 App。中斷了也沒關係，可以按「繼續匯入」從斷掉的地方接著做。
          </AppText>
        ) : null}
        {error ? (
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {error}
            </AppText>
            {errorAction ?? <Button label="繼續匯入" icon={RotateCcw} onPress={onContinue} />}
            <Button
              label={stopImportLabel(run.entityType, '放棄')}
              icon={CirclePause}
              variant="outline"
              loading={cancelling}
              disabled={cancelling}
              onPress={onCancel}
            />
            {cancelError ? (
              <AppText variant="body" color="danger" accessibilityRole="alert">
                {cancelError}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  track: { height: 10, borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: 10, borderRadius: Radius.pill },
});
