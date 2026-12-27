/**
 * 場地卡片（DESIGN §5.4、APP_SPEC §4.0）：
 * 1. 場地名（最多 2 行）
 * 2. 「臺中市・北區・2.3 公里」
 * 3. 時段徽章（圖示＋文字，最多 3 個，其餘「+N」）＋營業星期
 *    有場地說明的，下面接說明的開頭約兩行（src/lib/cardNote.ts）：正在改建、這裡是中繼市場、只有誰能申請
 * 4. 攤位費（等寬數字，src/lib/fee.ts cardFeeDisplay）：
 *    - find_venues 的每營業日估算 →「約 NT$600–800／營業日」
 *    - v_venue_cards 的原始租金 → 連同單位「月租 NT$6,000–9,000」（**不是**每營業日估算，兩者格式刻意不同）
 *    - 租金按檔等無法換算、又沒有估算 →「按檔 NT$9,000／檔」加「無法換算每營業日」
 *    - 都沒有 → 有方案「攤位費見詳情」、沒有方案「尚無攤位費資料」；有抽成加「另有抽成」
 *    - 有金額，但方案全部限定品項 → 金額後面加「只適用部分品項」
 * 5. 徽章列：示意 → 招商狀態（招商中的在旁邊寫「12/28（一）截止」，src/lib/recruitment.ts cardRecruitment）→ 合法性
 *    → 可信度（附確認日期「11/02 確認」；卡片上只顯示、不能點）
 *
 * 同時支援 find_venues 結果（FoundVenue，有每營業日估算）與 v_venue_cards（VenueCard，只有租金）。
 * 招商狀態是 DB 算好的實際狀態（open 但已過截止 → closed），與詳情頁同一條規則。
 */
import { ChevronRight } from '@/components/common/icons';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { CardRecruitmentBadge } from '@/components/venue/CardRecruitmentBadge';
import { CredibilityBadge } from '@/components/venue/CredibilityBadge';
import { LegalBadge } from '@/components/venue/LegalBadge';
import { LEGAL_BASIS, RECRUITMENT_STATUS, SESSION_TYPES } from '@/constants/kinds';
import { Radius, Spacing, shadowFor } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { credibilityView } from '@/lib/credibilityInfo';
import { cardNote } from '@/lib/cardNote';
import { cardFeeDisplay } from '@/lib/fee';
import { formatDistance } from '@/lib/geo';
import { cardRecruitment } from '@/lib/recruitment';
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
  description?: string | null;
  dailyFeeMin?: number | null;
  dailyFeeMax?: number | null;
  hasCommission?: boolean;
  hasFeePlan?: boolean | null;
  feeGoodsLimited?: boolean | null;
  recruitmentLastDay?: string | null;
  rentMin?: number | null;
  rentMax?: number | null;
  rentUnit?: FeeUnit | null;
};

const MAX_SESSION_BADGES = 3;

export function VenueCardItem({ venue, onPress }: { venue: CardVenue; onPress: () => void }) {
  const { colors, isDark } = useAppTheme();
  // 可信度與招商截止只看日期（時效、今年或去年、今天截止）：換日才重畫（清單裡每張卡都在用，不要每分鐘重畫）
  const today = useClock('day');
  const fee = cardFeeDisplay(venue);
  const recruitment = cardRecruitment(venue, today);
  const legal = LEGAL_BASIS[venue.legalBasis];
  // 整張卡片是一個按鈕，VoiceOver 只念卡片的名稱：可信度要連日期一起念（APP_SPEC §5.4），不能只念「官方確認」
  const cred = credibilityView(venue.verificationLevel, venue.verifiedAt, 'venue_core', today);
  const weekdaysText = venue.weekdays && venue.weekdays.length > 0 ? formatWeekdays(venue.weekdays) : null;
  const note = cardNote(venue.description);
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
    note,
    ...fee.lines.map((l) => l.spoken),
    fee.goodsNote,
    fee.estimateNote,
    fee.fallback,
    fee.commissionNote,
    recruitment?.status ? RECRUITMENT_STATUS[recruitment.status].label : null,
    recruitment?.spokenDeadline ?? null,
    legal.label,
    cred.accessibilityLabel,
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
          {/* 場地名不截斷（DESIGN §8）：字放大時換行，卡片跟著長高 */}
          <AppText variant="heading">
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

      {note ? <AppText variant="caption">{note}</AppText> : null}

      <View style={styles.feeRow}>
        {fee.lines.map((line) => (
          <AppText key={line.kind} variant="bodyStrong" color="accentText" tabular>
            {line.text}
          </AppText>
        ))}
        {fee.goodsNote ? (
          <AppText variant="caption" color="textSecondary">
            {fee.goodsNote}
          </AppText>
        ) : null}
        {fee.estimateNote ? (
          <AppText variant="caption" color="textSecondary">
            {fee.estimateNote}
          </AppText>
        ) : null}
        {fee.fallback ? (
          <AppText variant="body" color="textSecondary">
            {fee.fallback}
          </AppText>
        ) : null}
        {fee.commissionNote ? (
          <AppText variant="caption" color="textSecondary">
            {fee.commissionNote}
          </AppText>
        ) : null}
      </View>

      <View style={styles.badges}>
        {venue.isDemo ? <DemoBadge /> : null}
        <CardRecruitmentBadge recruitment={recruitment} />
        <LegalBadge basis={venue.legalBasis} />
      </View>
      <CredibilityBadge level={venue.verificationLevel} verifiedAt={venue.verifiedAt} factType="venue_core" now={today} />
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
