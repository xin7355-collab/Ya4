/**
 * 一筆招商資訊：狀態、報名期間、精確截止時刻（台灣時間）、結果公告、報名方式、甄選方式、名額、限制、應備文件、
 * 聯絡說明、「前往報名頁面」、可信度。公開場地頁（RecruitmentSection）與管理員的招商表單預覽共用，
 * 送出前看到的就是攤販會看到的樣子。
 *
 * 日期規則（CLAUDE.md §5.1）：報名期間是全天性日期字串，不經 new Date('YYYY-MM-DD')；
 * deadline_at／result_announce_at 是 timestamptz，以台灣時間顯示到分鐘。
 *
 * 狀態一律顯示「實際狀態」（effectiveRecruitmentStatus，與 v_venue_cards／find_venues 同一條規則）：
 * 資料庫仍寫 open，但截止時刻已到或報名期間已結束 → 顯示「已截止」，並加一句說明。
 *
 * 「前往報名頁面」有 venueId 時記一筆 outbound_click（apply_url，北極星；ADR-0008），在開啟連結之前送；
 * 管理員預覽不傳 venueId，按了只開連結（讓人確認網址對不對），不算進統計。
 * 場地已歇業時（hideApply）不顯示這個按鈕：招商只剩歷史紀錄，按了去報名、匯款就是被騙的開始。
 * 可信度徽章在公開場地頁點得開說明（explainCredibility）；管理員預覽只顯示（說明是給攤販看的）。
 */
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { ExternalLink } from '@/components/common/icons';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { formatDateRange, formatDeadline, formatTaipeiDateTime } from '@/lib/datetime';
import { APPLY_METHOD_LABEL, SELECTION_LABEL, effectiveRecruitmentStatus, isAutoClosed } from '@/lib/recruitment';
import { isHttpsLink } from '@/lib/venueActions';
import { trackOutboundClick } from '@/services/analytics';
import type { Recruitment } from '@/types/domain';

import { CredibilityBadge } from './CredibilityBadge';

function Line({
  label,
  value,
  tabular,
  strong,
}: {
  label: string;
  value: string | null | undefined;
  tabular?: boolean;
  strong?: boolean;
}) {
  if (!value) return null;
  return (
    <View style={styles.line}>
      <AppText variant="caption" color="textSecondary" style={styles.lineLabel}>
        {label}
      </AppText>
      <AppText variant={strong ? 'bodyStrong' : 'body'} tabular={tabular} style={styles.flex}>
        {value}
      </AppText>
    </View>
  );
}

export function RecruitmentItem({
  recruitment: r,
  venueId,
  now,
  hideApply = false,
  explainCredibility = false,
}: {
  recruitment: Recruitment;
  /** 這筆招商屬於哪個場地（記錄可行動點擊用）；管理員預覽不傳 */
  venueId?: string;
  now: Date;
  /** 場地已歇業：不顯示「前往報名頁面」 */
  hideApply?: boolean;
  /** 公開場地頁：可信度徽章點了看說明（誰確認的、確認日期、來源、多久算過時） */
  explainCredibility?: boolean;
}) {
  const status = effectiveRecruitmentStatus(r, now);
  const meta = RECRUITMENT_STATUS[status];
  return (
    <View style={styles.item}>
      <Badge label={meta.label} icon={meta.icon} color={meta.solid} accessibilityLabel={`招商狀態：${meta.label}`} />
      {isAutoClosed(r, now) ? (
        <AppText variant="caption" color="textSecondary">
          報名期限已過（台灣時間），視為已截止；如主辦單位延長報名，請以最新公告為準。
        </AppText>
      ) : null}
      <Line label="報名期間" value={formatDateRange(r.applyFrom, r.applyUntil)} tabular />
      <Line label="截止時間" value={r.deadlineAt ? formatDeadline(r.deadlineAt, now) : null} tabular strong />
      <Line label="結果公告" value={r.resultAnnounceAt ? formatTaipeiDateTime(r.resultAnnounceAt) : null} tabular />
      <Line label="報名方式" value={r.applyMethod ? APPLY_METHOD_LABEL[r.applyMethod] : null} />
      <Line label="甄選方式" value={r.selection ? SELECTION_LABEL[r.selection] : null} />
      <Line label="名額" value={r.quota != null ? `${r.quota} 攤` : null} tabular />
      <Line label="品項限制" value={r.goodsRestrictions} />
      <Line label="食安要求" value={r.foodSafetyReq} />
      <Line label="應備文件" value={r.requiredDocuments.length ? r.requiredDocuments.join('、') : null} />
      <Line label="聯絡說明" value={r.contactNote} />
      {!hideApply && isHttpsLink(r.applyUrl) ? (
        <Button
          label="前往報名頁面"
          icon={ExternalLink}
          variant="outline"
          onPress={() => {
            if (venueId) trackOutboundClick(venueId, 'apply_url', 'venue_detail');
            Linking.openURL(r.applyUrl as string).catch(() => undefined);
          }}
        />
      ) : null}
      <CredibilityBadge
        level={r.verificationLevel}
        verifiedAt={r.verifiedAt}
        factType="recruitment"
        now={now}
        explain={explainCredibility ? { source: r.source } : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: Spacing.xs },
  line: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  lineLabel: { width: 64, paddingTop: 3 },
  flex: { flex: 1 },
});
