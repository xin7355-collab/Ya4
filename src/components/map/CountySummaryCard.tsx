/**
 * 首頁：點縣市標記後的底部摘要卡。
 * - 標題：縣市名；副標：目前的時段篩選（摘要卡只會從縣市標記打開，標記只畫在有場地的縣市）
 * - 各時段件數（首頁已經讀好的縣市件數，點開就有；不知道時不顯示），下面說有幾個場地還不知道是哪一類
 * - 前 3 個場地：名稱、區、時段徽章、招商狀態與哪天截止、攤位費（文字和清單卡片同一套）。能報名、有攤位費的優先
 *   （src/lib/venueOrder.ts），所以招商狀態要寫出來，不然看不出為什麼是這 3 個
 * - 底部「看{縣市}」→ 縣市頁（帶著時段篩選）
 * 攤位費出現的地方都附固定免責聲明（CLAUDE.md §8）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { ChevronRight, MapPinned } from '@/components/common/icons';
import { ListSkeleton } from '@/components/common/Skeleton';
import { CardRecruitmentBadge } from '@/components/venue/CardRecruitmentBadge';
import { DISCLAIMER_FEE_RECRUITMENT } from '@/constants/attribution';
import { RECRUITMENT_STATUS, SESSION_TYPES, SESSION_TYPE_ORDER } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { cardFeeDisplay } from '@/lib/fee';
import { cardRecruitment } from '@/lib/recruitment';
import type { FoundVenue, SessionType } from '@/types/domain';

import { MapBottomCard } from './MapBottomCard';

const MAX_SESSION_BADGES = 2;

interface CountySummaryCardProps {
  countyName: string;
  /** 目前的時段篩選（null＝全部） */
  sessionType: SessionType | null;
  /** 各時段件數；不知道（手機裡的舊快取）為 null 或 undefined */
  sessionCounts?: Partial<Record<SessionType, number>> | null;
  /** 「另有 N 個場地還不知道是哪一類」（src/lib/coverage.ts）；null＝不寫 */
  coverageNote: string | null;
  venues: readonly FoundVenue[] | undefined;
  venuesLoading: boolean;
  venuesError: boolean;
  onRetry: () => void;
  onOpenVenue: (id: string) => void;
  onOpenCounty: () => void;
  onClose: () => void;
  onHeightChange?: (h: number) => void;
}

function VenueRow({ venue, onPress }: { venue: FoundVenue; onPress: () => void }) {
  const { colors } = useAppTheme();
  const fee = cardFeeDisplay(venue);
  const recruitment = cardRecruitment(venue, useClock('day'));
  // 只寫一個金額；限定品項時一起寫，不然看起來像每種攤販都是這個價錢
  const feeText = [fee.lines[0]?.text ?? fee.fallback, fee.goodsNote].filter(Boolean).join('・');
  const feeSpoken = [fee.lines[0]?.spoken ?? fee.fallback, fee.goodsNote].filter(Boolean).join('，');
  const sessions = venue.sessionTypes.slice(0, MAX_SESSION_BADGES);
  const more = venue.sessionTypes.length - sessions.length;
  const a11y = [
    venue.name,
    venue.isDemo ? '示意資料' : null,
    venue.districtName,
    venue.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、') || null,
    recruitment?.status ? RECRUITMENT_STATUS[recruitment.status].label : null,
    recruitment?.spokenDeadline ?? null,
    feeSpoken,
  ]
    .filter(Boolean)
    .join('，');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityHint="開啟場地頁"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      <View style={styles.flex}>
        {/* 場地名不截斷（DESIGN §8） */}
        <AppText variant="bodyStrong">
          {venue.name}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          {venue.districtName}
        </AppText>
        <View style={styles.badges}>
          {venue.isDemo ? <DemoBadge /> : null}
          {sessions.map((t) => (
            <Badge key={t} label={SESSION_TYPES[t].label} icon={SESSION_TYPES[t].icon} color={SESSION_TYPES[t].solid} />
          ))}
          {more > 0 ? <Badge label={`+${more}`} color={colors.textSecondary} /> : null}
          <CardRecruitmentBadge recruitment={recruitment} />
        </View>
        <AppText variant="captionStrong" color={fee.lines.length > 0 ? 'accentText' : 'textSecondary'} tabular>
          {feeText}
        </AppText>
      </View>
      <ChevronRight size={20} color={colors.textSecondary} />
    </Pressable>
  );
}

export function CountySummaryCard({
  countyName,
  sessionType,
  sessionCounts,
  coverageNote,
  venues,
  venuesLoading,
  venuesError,
  onRetry,
  onOpenVenue,
  onOpenCounty,
  onClose,
  onHeightChange,
}: CountySummaryCardProps) {
  const { colors, isDark } = useAppTheme();
  const filterText = sessionType ? `只看「${SESSION_TYPES[sessionType].label}」` : '全部時段';
  const counted = sessionCounts
    ? SESSION_TYPE_ORDER.filter((t) => (sessionCounts[t] ?? 0) > 0).map((t) => [t, sessionCounts[t] as number] as const)
    : [];

  return (
    <MapBottomCard
      contentKey={`county-${countyName}`}
      title={countyName}
      subtitle={filterText}
      onClose={onClose}
      onHeightChange={onHeightChange}
      footer={<Button label={`看${countyName}`} icon={MapPinned} onPress={onOpenCounty} accessibilityHint="開啟縣市頁，看各鄉鎮市區" />}>
      {counted.length > 0 ? (
        <View style={styles.counts} accessibilityLabel="各營業時段的場地數">
          {counted.map(([t, n]) => {
            const meta = SESSION_TYPES[t];
            const Icon = meta.icon;
            const on = sessionType === t;
            return (
              <View
                key={t}
                accessible
                accessibilityLabel={`${meta.label} ${n} 個場地${on ? '，目前篩選' : ''}`}
                style={[
                  styles.countPill,
                  { borderColor: on ? meta.solid : colors.border, backgroundColor: on ? meta.solid : colors.surfaceMuted },
                ]}>
                <Icon size={14} color={on ? '#FFFFFF' : isDark ? meta.accentDark : meta.accent} />
                <AppText variant="captionStrong" color={on ? '#FFFFFF' : 'text'} tabular>
                  {meta.label} {n}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}
      {coverageNote ? (
        <AppText variant="caption" color="textSecondary" tabular>
          {coverageNote}
        </AppText>
      ) : null}

      <AppText variant="captionStrong" color="textSecondary">
        場地（前 3 筆，能報名、有攤位費的優先）
      </AppText>
      {venuesLoading ? <ListSkeleton rows={2} /> : null}
      {venuesError ? (
        <View style={styles.inline}>
          <AppText variant="body" color="textSecondary" style={styles.flex}>
            場地清單載入失敗，請檢查網路後重試。
          </AppText>
          <Button label="重試" variant="outline" onPress={onRetry} />
        </View>
      ) : null}
      {!venuesLoading && !venuesError && venues?.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          {sessionType ? `${countyName}目前沒有「${SESSION_TYPES[sessionType].label}」的資料。` : `${countyName}目前沒有收錄場地。`}
        </AppText>
      ) : null}
      {venues?.map((v) => <VenueRow key={v.id} venue={v} onPress={() => onOpenVenue(v.id)} />)}
      {venues && venues.length > 0 ? (
        <AppText variant="caption" color="textSecondary">
          {DISCLAIMER_FEE_RECRUITMENT}
        </AppText>
      ) : null}
    </MapBottomCard>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  counts: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xxs,
    borderRadius: Radius.pill,
    borderWidth: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: MIN_TOUCH,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs, marginTop: 2 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
});
