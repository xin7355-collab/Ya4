/**
 * 場地管理頁的營業時段清單：類型、營業日、時間、期間、備註、幾天前確認，現行與還沒開始的時段有「修改／結束這個時段」。
 * 排序與文字在 src/lib/adminSessions.ts。與公開場地頁（components/venue/SessionList）不同：這裡要看的是
 * 「資料新不新」，所以顯示「N 天前確認（要更新）」而不是「營業中」；已結束的時段排在最後並標「已結束」，不算進上線門檻。
 * 已結束的不用降低透明度表示：淡化會讓文字對比不到 4.5:1，改用徽章＋排序。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Pencil } from '@/components/common/icons';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { managedSessionRows } from '@/lib/adminSessions';
import type { VenueSession } from '@/types/domain';

interface Props {
  sessions: readonly VenueSession[];
  now: Date;
  /** 按「修改／結束這個時段」 */
  onEdit: (sessionId: string) => void;
}

export function ManagedSessionList({ sessions, now, onEdit }: Props) {
  const { colors, isDark } = useAppTheme();
  if (sessions.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        還沒有營業時段。
      </AppText>
    );
  }
  return (
    <View style={styles.list}>
      {managedSessionRows(sessions, now).map((r) => {
        const meta = SESSION_TYPES[r.sessionType];
        const Icon = meta.icon;
        return (
          <View key={r.id} style={[styles.item, { borderColor: colors.border }]}>
            <View style={styles.titleRow}>
              <Icon size={20} color={isDark ? meta.accentDark : meta.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {meta.label}
              </AppText>
              {r.badge ? <Badge label={r.badge.label} variant="outline" color={colors.textSecondary} /> : null}
            </View>
            <AppText variant="body" tabular>
              {r.schedule}
            </AppText>
            {r.period ? (
              <AppText variant="caption" color="textSecondary" tabular>
                {r.period}
              </AppText>
            ) : null}
            {r.note ? (
              <AppText variant="caption" color="textSecondary">
                {r.note}
              </AppText>
            ) : null}
            <AppText variant="caption" color={r.stale ? 'warningText' : 'textSecondary'}>
              {r.verified}
            </AppText>
            {r.editable ? (
              <Button
                label="修改／結束這個時段"
                icon={Pencil}
                variant="outline"
                accessibilityHint="時間或營業日改了、原本填錯了，或這個時段不開了"
                onPress={() => onEdit(r.id)}
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs, paddingBottom: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
