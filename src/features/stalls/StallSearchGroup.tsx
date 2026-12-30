/**
 * 「我要賣什麼」的一組結果（清冊上有人賣／沒有寫到／看不出來）：標題（幾個場地）、說明、每個場地一列。
 * - 每列和收藏、搜尋結果同一種（VenueListRow）：場地名、縣市區 → 幾攤有賣、清冊原文、清單日期（滿一年寫「現況可能不同」）
 *   → 有沒有在招商、哪天截止、暫停營業、現況說明。寫什麼由 src/lib/stallItems.ts stallSearchRowView 決定
 * - 「看不出來」那組預設收合（場地多、對「有沒有人賣」幫助最小），按了才展開
 * - 列數由 DB 截在每組 30 個；超過時說還有幾個、怎麼縮小範圍
 * 點一列打開場地頁（看完整的營業項目、資料來源）。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { VenueListRow } from '@/components/cards/VenueListRow';
import { AppText } from '@/components/common/AppText';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { getDistrict } from '@/features/map/adminAreas';
import { STALL_SEARCH_GROUPS, stallSearchGroupNote, stallSearchRowView, type StallSearchGroupKey } from '@/lib/stallItems';
import type { StallSearchGroup as Group } from '@/types/domain';

const TITLES = Object.fromEntries(STALL_SEARCH_GROUPS.map((g) => [g.key, g.title])) as Record<StallSearchGroupKey, string>;

interface Props {
  groupKey: StallSearchGroupKey;
  group: Group;
  /** 結果對應的查詢字（說明裡引用） */
  queryText: string;
  now: Date;
  /** 有選縣市時不再建議「選縣市」 */
  countySelected: boolean;
  onOpen: (venueId: string) => void;
}

export function StallSearchGroup({ groupKey, group, queryText, now, countySelected, onOpen }: Props) {
  // 「看不出來」預設收合；另外兩組直接列出
  const [open, setOpen] = useState(groupKey !== 'unknown');
  if (group.total === 0) return null;
  const title = TITLES[groupKey];
  const more = group.total - group.venues.length;

  return (
    <View style={styles.group}>
      <SectionHeader title={`${title}（${group.total}）`} subtitle={stallSearchGroupNote(groupKey, queryText, group)} />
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
            <View key={v.venueId} role="listitem">
              <VenueListRow
                view={stallSearchRowView(groupKey, v, areaOf(v.districtCode), now)}
                accessibilityHint="打開場地頁，看完整的營業項目與資料來源"
                onOpen={() => onOpen(v.venueId)}
              />
            </View>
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

function areaOf(districtCode: string): string {
  const d = getDistrict(districtCode);
  return d ? `${d.countyName}${d.name}` : '';
}

const styles = StyleSheet.create({
  group: { gap: Spacing.sm },
});
