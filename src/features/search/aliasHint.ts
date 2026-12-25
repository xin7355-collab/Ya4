/**
 * 場地搜尋結果的副標：縣市＋區名；打的是別名、名稱看不出來時多寫「又稱「…」」（APP_SPEC §4.6）。
 * 例：打「武昌市場」→「南京東路5段59巷27弄攤販集中場」，副標「臺北市松山區・又稱「武昌市場」」。
 */
import { shownAliases } from '@/lib/venueAliases';
import { aliasMatcher } from '@/lib/venueSearch';
import type { SearchResult } from '@/types/domain';

import { getVenueSearchPlaces } from './venueSearchPlaces';

export function withAliasHints(rows: readonly SearchResult[], q: string): SearchResult[] {
  const aliasOf = aliasMatcher(q, getVenueSearchPlaces());
  return rows.map((r) => {
    // 副標就是縣市＋區名：只多了縣市或區名的別名（「板橋黃石市場」）不寫
    const alias = aliasOf(r.title, shownAliases(r.title, r.aliases ?? [], r.subtitle ?? ''));
    return alias ? { ...r, subtitle: `${r.subtitle ? `${r.subtitle}・` : ''}又稱「${alias}」` } : r;
  });
}
