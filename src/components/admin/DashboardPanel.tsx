/**
 * 管理首頁的上線門檻進度（數字與文字由 src/lib/adminDashboard.ts 的 buildDashboardView 算好）。
 * 進度條用 progressbar 角色並帶數值，VoiceOver 會唸出百分比；達標與否同時用文字與圖示表示，不只靠顏色。
 * 提醒有 link 的，下方多一顆按鈕：打開篩選好的場地清單，或「一次發佈草稿」（要怎麼去由呼叫端決定，這裡不碰路由）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleAlert, CircleCheck, Clock, Eye, ListFilter } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { floorPercent, type DashboardView, type ThresholdItem } from '@/lib/adminDashboard';
import type { VenueListLink } from '@/lib/adminVenueList';

function ProgressBar({ item }: { item: ThresholdItem }) {
  const { colors } = useAppTheme();
  const pct = floorPercent(item.progress);
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={item.label}
      accessibilityValue={{ min: 0, max: 100, now: pct }}
      style={[styles.track, { backgroundColor: colors.surfaceMuted }]}>
      <View style={[styles.fill, { width: `${pct}%`, backgroundColor: item.met ? colors.secondary : colors.primary }]} />
    </View>
  );
}

function ThresholdRow({ item }: { item: ThresholdItem }) {
  const { colors } = useAppTheme();
  const Icon = item.met ? CircleCheck : Clock;
  return (
    <View style={styles.item}>
      <View style={styles.row}>
        <Icon size={18} color={item.met ? colors.secondary : colors.textSecondary} />
        <AppText variant="bodyStrong" style={styles.flex}>
          {item.label}
        </AppText>
        <AppText variant="bodyStrong" tabular>
          {item.value}
        </AppText>
      </View>
      <ProgressBar item={item} />
      <AppText variant="caption" color="textSecondary">
        {item.detail}
      </AppText>
    </View>
  );
}

interface Props {
  view: DashboardView;
  /** 數字是哪個縣市的（管理的縣市；標題「上線門檻（臺南市）」） */
  countyName: string;
  /** 提醒下方的按鈕：打開篩選好的場地清單 */
  onOpenVenueList: (filters: VenueListLink) => void;
  /** 草稿提醒下方的按鈕：打開「一次發佈草稿」 */
  onOpenBulkPublish: () => void;
}

export function DashboardPanel({ view, countyName, onOpenVenueList, onOpenBulkPublish }: Props) {
  const { colors } = useAppTheme();
  return (
    <View style={styles.box}>
      <Card>
        <SectionHeader title={`上線門檻（${countyName}）`} subtitle={view.asOfText} />
        <AppText variant="heading" style={styles.headline}>
          {view.headline}
        </AppText>
        <View style={styles.box}>
          {view.items.map((item) => (
            <ThresholdRow key={item.key} item={item} />
          ))}
        </View>
      </Card>

      {view.alerts.length > 0 ? (
        <Card style={{ backgroundColor: colors.warningBg }}>
          <View style={styles.box}>
            {view.alerts.map(({ key, tone, text, link }) => (
              <View key={key} style={styles.alert}>
                <View style={styles.row}>
                  <CircleAlert size={18} color={tone === 'danger' ? colors.danger : colors.warningText} />
                  <AppText variant="body" color={tone === 'danger' ? 'danger' : 'warningText'} style={styles.flex}>
                    {text}
                  </AppText>
                </View>
                {link ? (
                  <Button
                    label={link.label}
                    icon={link.to === 'bulk_publish' ? Eye : ListFilter}
                    variant="outline"
                    onPress={() => (link.to === 'bulk_publish' ? onOpenBulkPublish() : onOpenVenueList(link.filters))}
                  />
                ) : null}
              </View>
            ))}
          </View>
        </Card>
      ) : null}

      <Card>
        <View style={styles.counts}>
          {view.counts.map((c) => (
            <View key={c.key} style={styles.count} accessible accessibilityLabel={`${c.label} ${c.value}，${c.hint}`}>
              <AppText variant="title" tabular>
                {c.value}
              </AppText>
              <AppText variant="captionStrong">{c.label}</AppText>
              <AppText variant="caption" color="textSecondary">
                {c.hint}
              </AppText>
            </View>
          ))}
        </View>
        {view.latestImport ? (
          <AppText variant="caption" color="textSecondary" style={styles.headline}>
            最近匯入：{view.latestImport}
          </AppText>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  item: { gap: Spacing.xs },
  alert: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
  headline: { marginVertical: Spacing.sm },
  track: { height: 8, borderRadius: Radius.pill, overflow: 'hidden' },
  fill: { height: 8, borderRadius: Radius.pill },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  count: { flexGrow: 1, flexBasis: 90, gap: 2 },
});
