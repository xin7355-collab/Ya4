/**
 * 搜尋找不到（APP_SPEC §4.6 空狀態）：「找不到「關鍵字」」＋建議＋去處。
 * 只在三組都確定沒有結果時顯示（離線、查詢中、查詢失敗都不說找不到，由搜尋頁判斷）。
 * 關鍵字是使用者輸入，以純文字顯示；太長時標題只顯示前 20 字＋「…」（searchEmptyTitle）。
 * 大家常找、沒有收錄的地方（師大夜市、一中街、「…老街」）說明為什麼；認得出是哪一區的，第一顆按鈕帶去看那一區
 * （src/lib/searchNotFound.ts）。那一區一個場地都沒有的，改帶去整個縣市：老街多半在這種區（新北的深坑、烏來、石碇、
 * 坪林、平溪都是 0 個），按進去是空的等於白跑一趟。
 */
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/common/Button';
import { ListFilter, MapPin, Megaphone } from '@/components/common/icons';
import { EmptyState } from '@/components/common/StateViews';
import { Spacing } from '@/constants/theme';
import { countyCodeOfDistrict, getCounty, getDistrict } from '@/features/map/adminAreas';
import { getVenueSearchPlaces } from '@/features/search/venueSearchPlaces';
import { useDistrictCounts } from '@/features/venues/hooks';
import { searchNotFoundHelp, type NotFoundPlace } from '@/lib/searchNotFound';
import { searchEmptyTitle } from '@/lib/searchQuery';

/** 找不到時的兩個去處（分頁） */
export type SearchNotFoundTarget = '/explore' | '/submit';

function placeLabel(place: NotFoundPlace): string | null {
  if (place.kind === 'county') return getCounty(place.code)?.name ?? null;
  const d = getDistrict(place.code);
  return d ? `${d.countyName}${d.name}` : null;
}

/** 按鈕要帶去哪裡；checking＝還在讀那一區有沒有場地 */
function usePlaceToOpen(place: NotFoundPlace | null): { place: NotFoundPlace | null; checking: boolean } {
  const countyCode = place?.kind === 'district' ? countyCodeOfDistrict(place.code) : undefined;
  const counts = useDistrictCounts(countyCode);
  if (!place || !countyCode) return { place, checking: false };
  if (counts.isPending) return { place, checking: true };
  // 件數讀不到時照樣帶去那一區，不當成沒有場地
  if (counts.data === undefined || counts.byDistrict[place.code]?.total) return { place, checking: false };
  return { place: { kind: 'county', code: countyCode }, checking: false };
}

export function SearchNotFound({
  query,
  onGo,
  onOpenPlace,
}: {
  query: string;
  onGo: (href: SearchNotFoundTarget) => void;
  onOpenPlace: (place: NotFoundPlace) => void;
}) {
  const help = useMemo(() => searchNotFoundHelp(query, getVenueSearchPlaces()), [query]);
  const { place, checking } = usePlaceToOpen(help.place);
  const label = place ? placeLabel(place) : null;
  return (
    <EmptyState
      title={searchEmptyTitle(query)}
      message={help.reason ?? '試試縣市或區名，台／臺都可以。'}
      action={
        <View style={styles.links}>
          {place && label ? (
            <Button label={`看${label}有哪些場地`} icon={MapPin} loading={checking} onPress={() => onOpenPlace(place)} />
          ) : null}
          <Button label="去找攤位篩選" icon={ListFilter} variant="outline" onPress={() => onGo('/explore')} />
          <Button label="沒收錄？看投稿說明" icon={Megaphone} variant="outline" onPress={() => onGo('/submit')} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  links: { alignSelf: 'stretch', gap: Spacing.sm, marginTop: Spacing.sm },
});
