/**
 * CSV 匯出畫面的一種資料（全部場地總表、縣市摘要、場地、營業時段、攤位費）：說明檔案內容、匯出按鈕、
 * 匯出中的進度與停止、結果與再分享。
 * 狀態由畫面持有（features/admin/screens/ExportScreen.native.tsx），這裡只負責顯示。
 *
 * - 一次只匯出一種：別的資料匯出中時，按鈕停用並說明在等哪一個（不是壞掉）
 * - 進度條用 progressbar 角色並帶百分比，VoiceOver 會唸出來；文字也寫出已讀幾筆（不只靠進度條）
 * - 自己按停止不算錯誤：只說明「沒有產生檔案」，不顯示紅字
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePause, FileDown, Share } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  EXPORT_KINDS,
  exportProgressText,
  exportResultText,
  type ExportKind,
  type ExportProgress,
  type ExportResult,
} from '@/lib/adminExport';
import { VENUE_IMPORT_COLUMNS } from '@/lib/importVenueCsv';

/**
 * 每種資料的檔案內容（一列是什麼、有哪些欄）。
 * 場地的欄數從匯入範本算（2026-12-04 加「電話」時寫死的「前 10 欄」沒跟著改，說明和檔案對不上）
 */
const DESCRIPTIONS: Readonly<Record<ExportKind, string>> = {
  overview:
    '比對用：一個場地一列（含草稿、暫停營業、已歇業），有縣市、鄉鎮、名稱、類型、合法性、營業時段、地址、App 狀態、資料來源與座標。可以直接傳給其他 AI 或拿政府名冊比對漏了哪些。營業時段只列現行與還沒開始的。',
  counties:
    '比對用：22 個縣市各一列（還沒有資料的縣市也列）：場地數、各狀態與各類型的件數，有營業時段、攤位清單、攤位費的場地數，合法性未查證幾個、有場地的鄉鎮幾個。',
  venues: `一個場地一列。前 ${VENUE_IMPORT_COLUMNS.length} 欄和匯入範本一樣，後面附代碼、行政區、狀態、可信度與資料來源。`,
  sessions: '一個營業時段一列：營業日、開始與結束時間、適用期間、狀態（現行／已結束／還沒開始）。',
  fees: '一個費用項目一列：方案、金額與單位、攤位尺寸、有電／有水、適用期間、狀態。',
};

export type ExportCardState =
  | { status: 'idle' }
  | { status: 'running'; progress: ExportProgress | null }
  | { status: 'done'; result: ExportResult; fileName: string; shareFailed: boolean }
  /** signOut：權限不足（要重新登入，畫面傳「重新登入」按鈕進來） */
  | { status: 'failed'; message: string; signOut: boolean }
  | { status: 'stopped' };

interface Props {
  kind: ExportKind;
  state: ExportCardState;
  /** 正在匯出別的資料（一次只匯出一種）；null＝沒有在匯出 */
  busyWith: ExportKind | null;
  onExport: () => void;
  onStop: () => void;
  onShare: () => void;
  /** 權限錯誤時的「重新登入」 */
  errorAction?: ReactNode;
}

export function ExportKindCard({ kind, state, busyWith, onExport, onStop, onShare, errorAction }: Props) {
  const { colors } = useAppTheme();
  const meta = EXPORT_KINDS[kind];
  const waiting = busyWith !== null && busyWith !== kind;

  let body: ReactNode = null;
  if (state.status === 'running') {
    const { progress } = state;
    const pct = progress && progress.total > 0 ? Math.min(100, Math.floor((progress.done / progress.total) * 100)) : 0;
    body = (
      <View style={styles.box}>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={`${meta.label}匯出進度`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
          <View style={[styles.fill, { width: `${pct}%`, backgroundColor: colors.primary }]} />
        </View>
        <AppText variant="bodyStrong" accessibilityLiveRegion="polite" tabular>
          {exportProgressText(kind, progress)}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          匯出時請留在這個畫面、不要關掉 App（螢幕不會自動鎖定）。
        </AppText>
        <Button label="停止匯出" icon={CirclePause} variant="outline" onPress={onStop} />
      </View>
    );
  } else {
    body = (
      <View style={styles.box}>
        {state.status === 'done' ? (
          <View style={styles.box}>
            <AppText variant="bodyStrong" accessibilityLiveRegion="polite">
              {exportResultText(state.result)}
            </AppText>
            {state.result.count > 0 ? (
              <>
                <AppText variant="caption" color="textSecondary">
                  檔名：{state.fileName}
                </AppText>
                {state.shareFailed ? (
                  <AppText variant="body" color="danger" accessibilityRole="alert">
                    打不開分享選單，請按「再分享一次」。
                  </AppText>
                ) : null}
                <Button
                  label="再分享一次"
                  icon={Share}
                  variant="outline"
                  accessibilityHint="打開分享選單，可以選「儲存到檔案」"
                  onPress={onShare}
                />
              </>
            ) : null}
          </View>
        ) : null}
        {state.status === 'failed' ? (
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {state.message}
            </AppText>
            {errorAction}
          </View>
        ) : null}
        {state.status === 'stopped' ? (
          <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite">
            已停止匯出，沒有產生檔案。
          </AppText>
        ) : null}
        <Button
          label={state.status === 'idle' ? `匯出${meta.label}` : `重新匯出${meta.label}`}
          icon={FileDown}
          // 完成後主要動作是分享；要重新登入時主要動作是登入（重新匯出也會被擋）
          variant={state.status === 'done' || errorAction ? 'outline' : 'primary'}
          disabled={waiting}
          onPress={onExport}
        />
        {waiting ? (
          <AppText variant="caption" color="textSecondary">
            正在匯出{EXPORT_KINDS[busyWith].label}，完成後才能匯出{meta.label}（一次匯出一種）。
          </AppText>
        ) : null}
      </View>
    );
  }

  return (
    <Card>
      <SectionHeader title={meta.label} subtitle={DESCRIPTIONS[kind]} />
      {body}
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  track: { height: 10, borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: 10, borderRadius: Radius.pill },
});
