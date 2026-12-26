/**
 * 場地頁「攤位營業項目」（ADR-0020）：政府公開的攤位清冊上，這個場地有哪些營業項目、各幾攤。
 *
 * - 沒有清單就整塊不顯示（大部分場地還沒有；不放一張空卡片）；讀取中也不佔位置（在頁面下方，避免畫面跳動）
 * - 離線又沒存過：不顯示（每頁上方的網路橫幅已經說了）；其他錯誤才放一句話＋重試
 * - 每份清單：種類 → 攤數 → 資料日期（滿一年寫「幾年前，現況可能不同」）→ 看不出「沒人賣」的說明 →
 *   營業項目（先列 10 項，其餘按「顯示全部」）→ 出處（授權標示）→ 開啟資料網頁（只有 https://）
 * - 最後固定免責文字，和「查查看哪裡有人賣」：開「我要賣什麼」並帶入這個縣市
 * - 營業項目照清冊原文純文字顯示（可能含攤名或品牌），不另外解讀
 * - 開資料網頁不記 outbound_click（與資料來源區相同：查證不是「去擺攤」的動作，ADR-0008）
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Clock, ExternalLink, Search } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Disclaimer } from '@/components/venue/Disclaimer';
import { DISCLAIMER_STALL_ITEMS } from '@/constants/attribution';
import { Spacing } from '@/constants/theme';
import type { useVenueStallLists } from '@/features/stalls/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useIsOnline } from '@/hooks/useIsOnline';
import { userErrorMessage } from '@/lib/apiError';
import { isOfflineError } from '@/lib/networkBanner';
import {
  STALL_ITEMS_COLLAPSED,
  STALL_LIST_KIND_LABEL,
  isStallListOld,
  stallListCountLine,
  stallListDateLine,
  stallListDateSpoken,
  stallListLink,
  stallListNote,
  stallListSourceLine,
} from '@/lib/stallItems';
import type { VenueStallList } from '@/types/domain';

const TITLE = '攤位營業項目';

interface StallListsSectionProps {
  /** 查詢由場地頁送：頁面要知道回來了沒，才知道下面的區塊可不可以先畫（venue/[id].tsx） */
  query: ReturnType<typeof useVenueStallLists>;
  countyCode: string;
  today: string;
}

export function StallListsSection({ query, countyCode, today }: StallListsSectionProps) {
  const router = useRouter();
  const online = useIsOnline();
  const lists = query.data;

  if (lists === undefined) {
    if (!query.isError || isOfflineError(query.error, online)) return null;
    return (
      <Card>
        <SectionHeader title={TITLE} />
        <AppText variant="body" color="textSecondary">
          {userErrorMessage(query.error)}
        </AppText>
        <Button label="重新載入攤位營業項目" variant="outline" onPress={() => void query.refetch()} />
      </Card>
    );
  }
  if (lists.length === 0) return null;

  return (
    <Card>
      <SectionHeader title={TITLE} subtitle="來自政府公開的攤位清冊" />
      {lists.map((list, i) => (
        <StallListBlock key={list.id} list={list} today={today} divided={i > 0} />
      ))}
      <Disclaimer text={DISCLAIMER_STALL_ITEMS} />
      <Button
        label="查查看哪裡有人賣"
        icon={Search}
        variant="outline"
        accessibilityHint="打開「我要賣什麼」，查各場地的攤位清冊上有沒有人賣你要賣的東西"
        onPress={() => router.push({ pathname: '/stall-items', params: { county: countyCode } })}
      />
    </Card>
  );
}

function StallListBlock({ list, today, divided }: { list: VenueStallList; today: string; divided: boolean }) {
  const { colors } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const kindLabel = STALL_LIST_KIND_LABEL[list.kind];
  const old = isStallListOld(list.asOf, today);
  const note = stallListNote(list);
  const sourceLine = stallListSourceLine(list.source);
  const link = stallListLink(list);
  const canCollapse = list.items.length > STALL_ITEMS_COLLAPSED;
  const shown = canCollapse && !expanded ? list.items.slice(0, STALL_ITEMS_COLLAPSED) : list.items;

  return (
    <View style={[styles.block, divided ? [styles.divided, { borderTopColor: colors.border }] : null]}>
      <AppText variant="bodyStrong">{kindLabel}</AppText>
      <AppText variant="body" tabular>
        {stallListCountLine(list)}
      </AppText>
      <View style={styles.dateRow}>
        <Clock size={16} color={colors.textSecondary} />
        <AppText
          variant={old ? 'captionStrong' : 'caption'}
          color={old ? 'text' : 'textSecondary'}
          tabular
          style={styles.flex}
          accessibilityLabel={stallListDateSpoken(list.asOf, today)}>
          {stallListDateLine(list.asOf, today)}
        </AppText>
      </View>
      {note ? (
        <AppText variant="caption" color="textSecondary">
          {note}
        </AppText>
      ) : null}

      {/* 清單語意：網頁版讀成「逐攤營業項目，清單，N 項」 */}
      <View role="list" aria-label={`${kindLabel}，共 ${list.items.length} 項`} style={styles.items}>
        {shown.map((item) => (
          <View key={item.label} role="listitem" style={[styles.itemRow, { borderBottomColor: colors.border }]}>
            <AppText variant="body" style={styles.flex}>
              {item.label}
            </AppText>
            <AppText variant="body" tabular>
              {item.stallCount} 攤
            </AppText>
          </View>
        ))}
      </View>
      {canCollapse ? (
        <ListRow
          title={expanded ? `只顯示前 ${STALL_ITEMS_COLLAPSED} 項` : `顯示全部 ${list.items.length} 項`}
          expanded={expanded}
          onPress={() => setExpanded((v) => !v)}
        />
      ) : null}

      {sourceLine ? (
        <AppText variant="caption" color="textSecondary">
          出處：{sourceLine}
        </AppText>
      ) : null}
      {link ? (
        <Button
          label="開啟資料網頁"
          icon={ExternalLink}
          variant="outline"
          accessibilityLabel={`開啟資料網頁：${list.source?.title ?? kindLabel}`}
          onPress={() => {
            Linking.openURL(link).catch(() => undefined);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.xs },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.md },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  flex: { flex: 1 },
  items: { marginTop: Spacing.xs },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
