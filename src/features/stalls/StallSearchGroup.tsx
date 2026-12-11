/**
 * 「我要賣什麼」的一組結果（清冊上有人賣／沒有寫到／看不出來）：標題（幾個場地）、說明、每個場地一列。
 * - 每列：場地名 → 縣市・區・主要一句 → 符合的營業項目原文（有人賣那組）→ 清單日期（滿一年寫「現況可能不同」）→ 暫停營業
 * - 「看不出來」那組預設收合（場地多、對「有沒有人賣」幫助最小），按了才展開
 * - 列數由 DB 截在每組 30 個；超過時說還有幾個、怎麼縮小範圍
 * 點一列打開場地頁（看完整的營業項目、資料來源）。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { VenueAvailabilityBadge } from '@/components/venue/VenueAvailabilityBadge';
import { Spacing } from '@/constants/theme';
import { getCounty, getDistrict } from '@/features/map/adminAreas';
import {
  STALL_SEARCH_GROUPS,
  isStallListOld,
  matchedItemsLine,
  stallSearchDateLine,
  stallSearchGroupNote,
  stallSearchVenueLine,
  type StallSearchGroupKey,
} from '@/lib/stallItems';
import type { StallSearchGroup as Group, StallSearchVenue } from '@/types/domain';

const TITLES = Object.fromEntries(STALL_SEARCH_GROUPS.map((g) => [g.key, g.title])) as Record<StallSearchGroupKey, string>;

interface Props {
  groupKey: StallSearchGroupKey;
  group: Group;
  /** 結果對應的查詢字（說明裡引用） */
  queryText: string;
  today: string;
  /** 有選縣市時不再建議「選縣市」 */
  countySelected: boolean;
  onOpen: (venueId: string) => void;
}

export function StallSearchGroup({ groupKey, group, queryText, today, countySelected, onOpen }: Props) {
  // 「看不出來」預設收合；另外兩組直接列出
  const [open, setOpen] = useState(groupKey !== 'unknown');
  if (group.total === 0) return null;
  const title = TITLES[groupKey];
  const more = group.total - group.venues.length;

  return (
    <View style={styles.group}>
      <SectionHeader title={`${title}（${group.total}）`} subtitle={stallSearchGroupNote(groupKey, queryText)} />
      {groupKey === 'unknown' ? (
        <ListRow
          title={open ? '收合' : `顯示這 ${group.total} 個場地`}
          expanded={open}
          onPress={() => setOpen((v) => !v)}
        />
      ) : null}
      {open ? (
        <View role="list" aria-label={title}>
          {group.venues.map((v) => (
            <VenueRow key={v.venueId} groupKey={groupKey} venue={v} today={today} onOpen={onOpen} />
          ))}
        </View>
      ) : null}
      {open && more > 0 ? (
        <AppText variant="caption" color="textSecondary">
          還有 {more} 個場地沒有列出{countySelected ? '' : '，選一個縣市可以看得更完整'}。
        </AppText>
      ) : null}
    </View>
  );
}

function placeOf(districtCode: string): string {
  const county = getCounty(districtCode.slice(0, 5))?.name ?? '';
  const district = getDistrict(districtCode)?.name ?? '';
  return [county, district].filter(Boolean).join('・');
}

function VenueRow({
  groupKey,
  venue: v,
  today,
  onOpen,
}: {
  groupKey: StallSearchGroupKey;
  venue: StallSearchVenue;
  today: string;
  onOpen: (venueId: string) => void;
}) {
  const place = placeOf(v.districtCode);
  const matched = groupKey === 'sold' ? matchedItemsLine(v.matchedItems) : null;
  const old = isStallListOld(v.list.asOf, today);
  return (
    <View role="listitem">
      <ListRow
        title={v.name}
        subtitle={`${place ? `${place}・` : ''}${stallSearchVenueLine(groupKey, v)}`}
        accessibilityHint="打開場地頁，看完整的營業項目與資料來源"
        onPress={() => onOpen(v.venueId)}
        footer={
          <View style={styles.footer}>
            {matched ? (
              <AppText variant="caption" color="textSecondary">
                清冊上寫：{matched}
              </AppText>
            ) : null}
            <AppText variant={old ? 'captionStrong' : 'caption'} color={old ? 'text' : 'textSecondary'} tabular>
              {stallSearchDateLine(v.list.asOf, today)}
            </AppText>
            {v.status === 'temporarily_closed' ? (
              <View style={styles.badge}>
                <VenueAvailabilityBadge availability="temporarily_closed" />
              </View>
            ) : null}
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.sm },
  footer: { gap: 2, paddingTop: 2 },
  badge: { flexDirection: 'row', paddingTop: Spacing.xs },
});
