/**
 * 搜尋結果的一組（縣市／鄉鎮市區／場地）：組標題＋先顯示 5 筆＋「顯示全部 N 個…」（APP_SPEC §4.6）。
 * 每列＝標題＋副標（縣市：區數；鄉鎮市區：所屬縣市；場地：縣市＋區名），同名的區一定看得出是哪個縣市。
 * children 放在組標題下、結果列上方（場地組的離線說明、載入骨架、錯誤）。
 * 場地拿滿上限時最下面多一句說明：可能還有更多、怎麼縮小範圍（resultGroups.ts）。
 */
import { Building2, MapPinned, Store, type LucideIcon } from '@/components/common/icons';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { ListRow } from '@/components/common/ListRow';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import type { SearchResult } from '@/types/domain';

import { SEARCH_GROUPS, previewGroup, type SearchGroupKey } from './resultGroups';

const ICONS: Record<SearchGroupKey, LucideIcon> = { county: Building2, district: MapPinned, venue: Store };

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
  const { shown, showAllLabel, moreHint } = previewGroup(rows, group, expanded);
  return (
    <View style={styles.group}>
      <SectionHeader title={SEARCH_GROUPS[group].title} />
      {children}
      {shown.map((r) => (
        <ListRow
          key={r.id}
          icon={ICONS[group]}
          title={r.title}
          subtitle={r.subtitle}
          right={r.isDemo ? <DemoBadge /> : undefined}
          onPress={() => onSelect(r)}
        />
      ))}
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
