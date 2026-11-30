/**
 * 場地卡片（DESIGN §5.4、APP_SPEC §4.0）：
 * 1. 場地名（最多 2 行）
 * 2. 「臺中市・北區・2.3 公里」
 * 3. 時段徽章（圖示＋文字，最多 3 個，其餘「+N」）＋營業星期
 * 4. 攤位費：「約 NT$600–800／營業日」（等寬數字）；無法估算「攤位費見詳情」；有抽成加「另有抽成」
 * 5. 徽章列：示意 → 招商狀態 → 合法性 → 可信度（附確認時間）
 *
 * 同時支援 find_venues 結果（FoundVenue，有每營業日估算）與 v_venue_cards（VenueCard，只有租金）。
 */
import { ChevronRight } from '@/components/common/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { CredibilityBadge } from '@/components/venue/CredibilityBadge';
import { LegalBadge } from '@/components/venue/LegalBadge';
import { CREDIBILITY, LEGAL_BASIS, RECRUITMENT_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { Radius, Spacing, shadowFor } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatDailyEstimate, formatRentShort } from '@/lib/fee';
import { computeFreshness, credibilityLabel } from '@/lib/freshness';
import { formatDistance } from '@/lib/geo';
import { formatWeekdays } from '@/lib/schedule';
import type { FeeUnit, FoundVenue, IsoWeekday } from '@/types/domain';

/** 卡片需要的欄位（FoundVenue 與 VenueCard 皆滿足） */
export type CardVenue = Pick<
  FoundVenue,
  | 'id'
  | 'name'
  | 'legalBasis'
  | 'isDemo'
  | 'countyName'
  | 'districtName'
  | 'sessionTypes'
  | 'recruitmentStatus'
  | 'verificationLevel'
  | 'verifiedAt'
> & {
  distanceM?: number | null;
  weekdays?: IsoWeekday[];
  dailyFeeMin?: number | null;
  dailyFeeMax?: number | null;
  hasCommission?: boolean;
  rentMin?: number | null;
  rentMax?: number | null;
  rentUnit?: FeeUnit | null;
};

const MAX_SESSION_BADGES = 3;

/** 金額唸法：「每營業日約 600 到 800 元」（不要讓 VoiceOver 唸「N T 錢字號」） */
function spokenFee(min: number, max: number): string {
  return min === max ? `每營業日約 ${min} 元` : `每營業日約 ${min} 到 ${max} 元`;
}

export function VenueCardItem({ venue, onPress }: { venue: CardVenue; onPress: () => void }) {
  const { colors, isDark } = useAppTheme();
  const hasEstimate = venue.dailyFeeMin != null && venue.dailyFeeMax != null;
  const rent = formatRentShort(venue.rentMin ?? null, venue.rentMax ?? null, venue.rentUnit ?? null);
  const rec = venue.recruitmentStatus ? RECRUITMENT_STATUS[venue.recruitmentStatus] : null;
  const legal = LEGAL_BASIS[venue.legalBasis];
  const cred = CREDIBILITY[credibilityLabel(venue.verificationLevel, computeFreshness(venue.verifiedAt, 'venue_core'))];
  const weekdaysText = venue.weekdays && venue.weekdays.length > 0 ? formatWeekdays(venue.weekdays) : null;
  const shownSessions = venue.sessionTypes.slice(0, MAX_SESSION_BADGES);
  const moreSessions = venue.sessionTypes.length - shownSessions.length;
  const place = [venue.countyName, venue.districtName, venue.distanceM != null ? formatDistance(venue.distanceM) : null]
    .filter(Boolean)
    .join('・');

  const a11y = [
    venue.name,
    venue.isDemo ? '示意資料' : null,
    place,
    venue.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、') || null,
    weekdaysText ? `${weekdaysText}營業` : null,
    hasEstimate ? spokenFee(venue.dailyFeeMin as number, venue.dailyFeeMax as number) : rent ? `攤位租金 ${rent}` : '攤位費見詳情',
    venue.hasCommission ? '另有抽成' : null,
    rec?.label ?? null,
    legal.label,
    cred.label,
  ]
    .filter(Boolean)
    .join('，');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        shadowFor(isDark, 'card'),
        { backgroundColor: pressed ? colors.surfaceMuted : colors.card, borderColor: colors.border, opacity: pressed ? 0.92 : 1 },
      ]}>
      <View style={styles.header}>
        <View style={styles.titleBox}>
          <AppText variant="heading" numberOfLines={2}>
            {venue.name}
          </AppText>
          <AppText variant="caption" color="textSecondary" tabular>
            {place}
          </AppText>
        </View>
        <ChevronRight size={20} color={colors.textSecondary} />
      </View>

      {venue.sessionTypes.length > 0 || weekdaysText ? (
        <View style={styles.badges}>
          {shownSessions.map((t) => (
            <Badge key={t} label={SESSION_TYPES[t].label} icon={SESSION_TYPES[t].icon} color={SESSION_TYPES[t].solid} />
          ))}
          {moreSessions > 0 ? <Badge label={`+${moreSessions}`} color={colors.textSecondary} /> : null}
          {weekdaysText ? (
            <AppText variant="caption" color="textSecondary" style={styles.weekdays}>
              {weekdaysText}
            </AppText>
          ) : null}
        </View>
      ) : null}

      <View style={styles.feeRow}>
        {hasEstimate ? (
          <AppText variant="bodyStrong" color="accentText" tabular>
            {formatDailyEstimate({ min: venue.dailyFeeMin as number, max: venue.dailyFeeMax as number })}
          </AppText>
        ) : rent ? (
          <AppText variant="bodyStrong" color="accentText" tabular>
            攤位租金 {rent}
          </AppText>
        ) : (
          <AppText variant="body" color="textSecondary">
            攤位費見詳情
          </AppText>
        )}
        {venue.hasCommission ? (
          <AppText variant="caption" color="textSecondary">
            另有抽成
          </AppText>
        ) : null}
      </View>

      <View style={styles.badges}>
        {venue.isDemo ? <DemoBadge /> : null}
        {rec ? <Badge label={rec.label} icon={rec.icon} color={rec.solid} /> : null}
        <LegalBadge basis={venue.legalBasis} />
      </View>
      <CredibilityBadge level={venue.verificationLevel} verifiedAt={venue.verifiedAt} factType="venue_core" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  titleBox: { flex: 1, gap: 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.xs },
  weekdays: { marginLeft: Spacing.xs },
  feeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: Spacing.sm },
});
