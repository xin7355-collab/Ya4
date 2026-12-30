/**
 * 搜尋結果的一組（縣市／鄉鎮市區／場地）：組標題＋先顯示 5 筆＋「顯示全部 N 個…」（APP_SPEC §4.6）。
 * 縣市與鄉鎮市區＝標題＋副標（區數、所屬縣市），同名的區一定看得出是哪個縣市。
 * 場地＝縣市＋區名，下面寫有沒有在招商、哪天截止、現況；暫停營業、已歇業的也找得到，排在營業中的後面、掛狀態徽章
 * （ADR-0014 補充二十七）。和收藏清單同一種列（VenueListRow）。
 * children 放在組標題下、結果列上方（場地組的離線說明、載入骨架、錯誤）。
 * 場地拿滿上限時最下面多一句說明：可能還有更多、怎麼縮小範圍（resultGroups.ts）。
 */
import { Building2, MapPinned, type LucideIcon } from '@/components/common/icons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { VenueListRow } from '@/components/cards/VenueListRow';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useClock } from '@/hooks/useClock';
import type { SearchResult, SearchResultKind } from '@/types/domain';

import { SEARCH_GROUPS, previewGroup, searchRowView, type SearchGroupKey } from './resultGroups';

const AREA_ICONS: Record<Exclude<SearchResultKind, 'venue'>, LucideIcon> = { county: Building2, district: MapPinned };

export function SearchResultGroup({
  group,
  rows,
  expanded,
  onExpand,
  onSelect,
  children,
}: {
  group: SearchGroupKey;
  rows: readonly SearchResult[];
  expanded: boolean;
  onExpand: () => void;
  onSelect: (r: SearchResult) => void;
  children?: ReactNode;
}) {
  // 招商截止只看日期：換日才重畫
  const today = useClock('day');
  const { shown, showAllLabel, moreHint } = previewGroup(rows, group, expanded);
  return (
    <View style={styles.group}>
      <SectionHeader title={SEARCH_GROUPS[group].title} />
      {children}
      {shown.map((r) =>
        r.kind === 'venue' ? (
          <VenueListRow key={r.id} view={searchRowView(r, today)} onOpen={() => onSelect(r)} />
        ) : (
          <ListRow key={r.id} icon={AREA_ICONS[r.kind]} title={r.title} subtitle={r.subtitle} onPress={() => onSelect(r)} />
        ),
      )}
      {showAllLabel ? <Button label={showAllLabel} variant="outline" onPress={onExpand} /> : null}
      {moreHint ? (
        <AppText variant="caption" color="textSecondary">
          {moreHint}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.xs },
});
