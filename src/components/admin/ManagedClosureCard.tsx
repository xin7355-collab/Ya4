/**
 * 場地管理頁的「休市」卡片（APP_SPEC §4.10「休市」）：所有還沒結束的休市（寫法與場地頁的「近期休市」相同；
 * 60 天以後才會在場地頁出現的也列，寫出哪天起列出），每段一顆「取消這段休市」，最下面「新增休市」。
 * - 休市建好就不能改：要改日期＝取消再新增（卡片說明寫清楚）。
 * - 取消要先跳確認對話框、送出、顯示結果：由畫面管理（VenueManageScreen），這裡只顯示 busy／notice／error。
 *   送出中所有「取消這段休市」都不能按（一次只送一段，連按不會送兩次）。
 * - 說明是管理員寫的字：純文字顯示（CLAUDE.md §6）。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CalendarOff, CircleCheck, CirclePlus, Trash2 } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { managedClosureRows, type ManagedClosureRow } from '@/lib/adminClosure';
import { CLOSURE_WINDOW_DAYS } from '@/lib/closures';
import type { VenueClosure } from '@/types/domain';

/** 「取消這段休市」的狀態與動作，由畫面管理（確認對話框、送出、結果） */
export interface ClosureCancelControl {
  /** 正在取消的那一段（送出中）；沒有在送是 null */
  busyId: string | null;
  notice: string | null;
  error: string | null;
  errorAction?: ReactNode;
  onCancel: (row: ManagedClosureRow) => void;
}

interface Props {
  closures: readonly VenueClosure[] | undefined;
  /** 台灣今天 'YYYY-MM-DD' */
  today: string;
  control: ClosureCancelControl;
  onAdd: () => void;
}

export function ManagedClosureCard({ closures, today, control, onAdd }: Props) {
  const { colors } = useAppTheme();
  const rows = managedClosureRows(closures, today);
  const busy = control.busyId !== null;
  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="休市" subtitle={rows.length > 0 ? `${rows.length} 段還沒結束` : '沒有還沒結束的休市'} />
        {rows.map((r) => (
          <View key={r.id} style={[styles.item, { borderColor: colors.border }]}>
            {r.current ? (
              <View style={styles.row}>
                <CalendarOff size={18} color={colors.warningText} />
                <AppText variant="captionStrong" color="warningText" style={styles.flex}>
                  休市中：場地頁今天標「今天休市」
                </AppText>
              </View>
            ) : null}
            <AppText variant="body" tabular accessibilityLabel={r.line.accessibilityLabel}>
              {r.line.text}
            </AppText>
            {r.line.note ? (
              <AppText variant="caption" color="textSecondary">
                {r.line.note}
              </AppText>
            ) : null}
            {r.listedFromText ? (
              <AppText variant="caption" color="textSecondary">
                {r.listedFromText}
              </AppText>
            ) : null}
            <Button
              label="取消這段休市"
              icon={Trash2}
              variant="outline"
              loading={control.busyId === r.id}
              disabled={busy}
              accessibilityLabel={r.cancelLabel}
              accessibilityHint="颱風轉向照常營業、日期登錯或要改日期時用；改日期請取消後再新增"
              onPress={() => control.onCancel(r)}
            />
          </View>
        ))}
        {control.notice ? (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <CircleCheck size={20} color={colors.legal} />
            <AppText variant="body" color="legal" style={styles.flex}>
              {control.notice}
            </AppText>
          </View>
        ) : null}
        {control.error ? (
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {control.error}
            </AppText>
            {control.errorAction}
          </View>
        ) : null}
        <Button label="新增休市" icon={CirclePlus} onPress={onAdd} />
        <AppText variant="caption" color="textSecondary">
          春節、颱風、整修等整個場地不開的日子，場地頁會列出今天起 {CLOSURE_WINDOW_DAYS} 天內的休市。休市登錄後不能修改：要改日期，請取消那一段再新增；已經結束的休市留著當紀錄，不列在這裡。
        </AppText>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
