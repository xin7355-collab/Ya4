/**
 * 招商資訊：狀態、報名期間、精確截止時刻（台灣時間）、結果公告、報名方式、甄選方式、
 * 名額、限制、應備文件；最後固定顯示免責（含「本平台不經手報名與金流，請勿先匯款」）。
 *
 * 日期規則（CLAUDE.md §5.1）：報名期間是全天性日期字串，不經 new Date('YYYY-MM-DD')；
 * deadline_at／result_announce_at 是 timestamptz，以台灣時間顯示到分鐘。
 *
 * 狀態一律顯示「實際狀態」（effectiveRecruitmentStatus，與 v_venue_cards／find_venues 同一條規則）：
 * 資料庫仍寫 open，但截止時刻已到或報名期間已結束 → 顯示「已截止」，並加一句說明。
 *
 * 「前往報名頁面」有 venueId 時記一筆 outbound_click（apply_url，北極星；ADR-0008），在開啟連結之前送。
 */
import { ExternalLink } from '@/components/common/icons';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { formatDateRange, formatDeadline, formatTaipeiDateTime } from '@/lib/datetime';
import { effectiveRecruitmentStatus, isAutoClosed } from '@/lib/recruitment';
import { trackOutboundClick } from '@/services/analytics';
import type { ApplyMethod, Recruitment, SelectionMethod } from '@/types/domain';

import { CredibilityBadge } from './CredibilityBadge';
import { Disclaimer } from './Disclaimer';

const APPLY_METHOD: Record<ApplyMethod, string> = {
  online_form: '線上表單',
  phone: '電話',
  onsite: '現場登記',
  email: '電子郵件',
  line: 'LINE',
  other: '其他',
};

const SELECTION: Record<SelectionMethod, string> = {
  first_come: '先到先得',
  lottery: '抽籤',
  tender: '標租',
  invitation: '邀請制',
  review: '書面審查',
};

/** 只開 https:// 連結（CLAUDE.md §6） */
const isHttps = (url: string | null): url is string => typeof url === 'string' && /^https:\/\//i.test(url);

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

export function RecruitmentSection({
  recruitments,
  venueId,
  now = new Date(),
}: {
  recruitments: Recruitment[];
  /** 這些招商屬於哪個場地（記錄可行動點擊用） */
  venueId?: string;
  now?: Date;
}) {
  return (
    <View style={styles.list}>
      {recruitments.length === 0 ? (
        <AppText variant="body" color="textSecondary">
          尚無招商資訊。
        </AppText>
      ) : null}
      {recruitments.map((r) => {
        const status = effectiveRecruitmentStatus(r, now);
        const meta = RECRUITMENT_STATUS[status];
        return (
          <View key={r.id} style={styles.item}>
            <Badge label={meta.label} icon={meta.icon} color={meta.solid} accessibilityLabel={`招商狀態：${meta.label}`} />
            {isAutoClosed(r, now) ? (
              <AppText variant="caption" color="textSecondary">
                報名期限已過（台灣時間），視為已截止；如主辦單位延長報名，請以最新公告為準。
              </AppText>
            ) : null}
            <Line label="報名期間" value={formatDateRange(r.applyFrom, r.applyUntil)} tabular />
            <Line label="截止時間" value={r.deadlineAt ? formatDeadline(r.deadlineAt, now) : null} tabular strong />
            <Line
              label="結果公告"
              value={r.resultAnnounceAt ? formatTaipeiDateTime(r.resultAnnounceAt) : null}
              tabular
            />
            <Line label="報名方式" value={r.applyMethod ? APPLY_METHOD[r.applyMethod] : null} />
            <Line label="甄選方式" value={r.selection ? SELECTION[r.selection] : null} />
            <Line label="名額" value={r.quota != null ? `${r.quota} 攤` : null} tabular />
            <Line label="品項限制" value={r.goodsRestrictions} />
            <Line label="食安要求" value={r.foodSafetyReq} />
            <Line label="應備文件" value={r.requiredDocuments.length ? r.requiredDocuments.join('、') : null} />
            <Line label="聯絡說明" value={r.contactNote} />
            {isHttps(r.applyUrl) ? (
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
            <CredibilityBadge level={r.verificationLevel} verifiedAt={r.verifiedAt} factType="recruitment" />
          </View>
        );
      })}
      <Disclaimer />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.lg },
  item: { gap: Spacing.xs },
  line: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  lineLabel: { width: 64, paddingTop: 3 },
  flex: { flex: 1 },
});
