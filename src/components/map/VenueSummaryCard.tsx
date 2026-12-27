/**
 * 縣市頁：點場地標記後的底部摘要卡（DESIGN §地圖頁「選取地點後呈現底部資訊卡」）。
 * - 名稱、縣市・區（固定在上面不捲；示意徽章不放在名稱旁邊：字放到最大時會把名稱擠成一條，和清單卡片一樣放徽章列）
 * - 營業時段（含星期與時間）：時段明細在場地詳情（useVenue，'venue' 快取會持久化，之後開詳情頁直接有資料）；
 *   還沒回來先顯示時段徽章，失敗時說明並可重試
 * - 場地說明的開頭約兩行（cardNote，與清單卡片同一段字）：正在改建、這裡是中繼市場
 * - 攤位費標示（cardFeeDisplay：find_venues 的每營業日估算＋詳情的原始租金；與清單卡片同一套文字）
 * - 招商狀態（實際狀態；招商中的在旁邊寫哪天截止）、合法性徽章、可信度（附確認時間）
 * - 固定免責聲明（CLAUDE.md §8）；底部「查看詳情」→ 場地頁
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { SkeletonBlock } from '@/components/common/Skeleton';
import { CardRecruitmentBadge } from '@/components/venue/CardRecruitmentBadge';
import { CredibilityBadge } from '@/components/venue/CredibilityBadge';
import { LegalBadge } from '@/components/venue/LegalBadge';
import { DISCLAIMER_FEE_RECRUITMENT } from '@/constants/attribution';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useVenue } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { useFontScale } from '@/hooks/useFontScale';
import { useIsOnline } from '@/hooks/useIsOnline';
import { cardNote } from '@/lib/cardNote';
import { taipeiToday } from '@/lib/datetime';
import { cardFeeDisplay } from '@/lib/fee';
import { isOfflineError } from '@/lib/networkBanner';
import { scaledNumberWidth } from '@/lib/numberText';
import { cardRecruitment } from '@/lib/recruitment';
import { formatSessionWhen, publicSessions } from '@/lib/schedule';
import type { FoundVenue } from '@/types/domain';

import { MapBottomCard } from './MapBottomCard';

/** 「每天・06:00–10:00」有多寬（16pt；網頁版實測約 125pt）：類型旁邊放不下時，時間換到下一行用整行寬 */
const WHEN_WIDTH = 130;

interface VenueSummaryCardProps {
  venue: FoundVenue;
  onOpenVenue: () => void;
  onClose: () => void;
  bottomInset?: number;
  onHeightChange?: (h: number) => void;
}

function SessionRows({ venue, detail }: { venue: FoundVenue; detail: ReturnType<typeof useVenue> }) {
  const { isDark } = useAppTheme();
  const fontScale = useFontScale();
  const online = useIsOnline();
  // 換日時更新（共用時鐘）：卡片開著過了午夜，昨天結束的時段要拿掉
  const today = taipeiToday(useClock('day'));
  // 與 v_venue_cards.session_types、場地頁相同：只列尚未結束的時段（上界不含）；未來才開始、或之後要結束的寫出期間，
  // 改時間的前後兩段才分得出來
  const sessions = publicSessions(detail.data?.sessions ?? [], today);

  if (detail.isPending) {
    return (
      <View style={styles.sessions}>
        <View style={styles.badges}>
          {venue.sessionTypes.map((t) => (
            <Badge key={t} label={SESSION_TYPES[t].label} icon={SESSION_TYPES[t].icon} color={SESSION_TYPES[t].solid} />
          ))}
        </View>
        <SkeletonBlock height={16} width="70%" />
      </View>
    );
  }
  // 先看資料，再看錯誤（ADR-0016）：手上有（離線快取的）詳情就照常顯示，重新整理失敗不蓋掉
  if (!detail.data) {
    // 離線：不放重試（按了立刻失敗、看起來沒反應）；畫面上方的網路橫幅有重試，連上網路後也會自動重抓
    const offline = isOfflineError(detail.error, online);
    return (
      <View style={styles.sessions}>
        <View style={styles.badges}>
          {venue.sessionTypes.map((t) => (
            <Badge key={t} label={SESSION_TYPES[t].label} icon={SESSION_TYPES[t].icon} color={SESSION_TYPES[t].solid} />
          ))}
        </View>
        <View style={styles.inline}>
          <AppText variant="caption" color="textSecondary" style={styles.flex}>
            {offline ? '目前離線，營業時間要連上網路才能載入。' : '營業時間載入失敗，可以重試或到詳情頁查看。'}
          </AppText>
          {offline ? null : <Button label="重試" variant="outline" onPress={() => void detail.refetch()} />}
        </View>
      </View>
    );
  }
  if (sessions.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        營業時段尚未提供。
      </AppText>
    );
  }
  return (
    <View style={styles.sessions}>
      {sessions.map(({ session: s, periodText }) => {
        const meta = SESSION_TYPES[s.sessionType];
        const Icon = meta.icon;
        const time = formatSessionWhen(s);
        const when = periodText ? `${time}（${periodText}）` : time;
        return (
          <View key={s.id} style={styles.sessionRow} accessible accessibilityLabel={`${meta.label}，${when}`}>
            <Icon size={18} color={isDark ? meta.accentDark : meta.accent} />
            <AppText variant="bodyStrong">{meta.label}</AppText>
            <AppText
              variant="body"
              color="textSecondary"
              tabular
              style={[styles.when, { flexBasis: scaledNumberWidth(WHEN_WIDTH, fontScale) }]}>
              {when}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

export function VenueSummaryCard({ venue, onOpenVenue, onClose, bottomInset, onHeightChange }: VenueSummaryCardProps) {
  const detail = useVenue(venue.id);
  // find_venues 只有每營業日估算；詳情回來後補上原始租金（按檔計價等無法換算時，才看得到「按檔 NT$1,500／檔」）
  const d = detail.data;
  const fee = cardFeeDisplay(d ? { ...venue, rentMin: d.rentMin, rentMax: d.rentMax, rentUnit: d.rentUnit } : venue);
  const recruitment = cardRecruitment(venue, useClock('day'));
  const note = cardNote(venue.description);

  return (
    <MapBottomCard
      contentKey={`venue-${venue.id}`}
      title={venue.name}
      subtitle={`${venue.countyName}・${venue.districtName}`}
      onClose={onClose}
      bottomInset={bottomInset}
      onHeightChange={onHeightChange}
      footer={<Button label="查看詳情" onPress={onOpenVenue} accessibilityHint="開啟場地頁：攤位費方案、招商、資料來源" />}>
      <SessionRows venue={venue} detail={detail} />
      {note ? <AppText variant="caption">{note}</AppText> : null}

      <View style={styles.fee}>
        {fee.lines.map((line) => (
          <AppText key={line.kind} variant="bodyStrong" color="accentText" tabular accessibilityLabel={line.spoken}>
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
      <CredibilityBadge level={venue.verificationLevel} verifiedAt={venue.verifiedAt} factType="venue_core" />
      <AppText variant="caption" color="textSecondary">
        {DISCLAIMER_FEE_RECRUITMENT}
      </AppText>
    </MapBottomCard>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  sessions: { gap: Spacing.xs },
  sessionRow: { flexDirection: 'row', alignItems: 'center', columnGap: Spacing.sm, flexWrap: 'wrap' },
  when: { flexGrow: 1, flexShrink: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.xs },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  fee: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: Spacing.sm },
});
