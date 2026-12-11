/**
 * 縣市舊名（2010 年改制前的名稱；連江縣另有「馬祖」）：搜尋「縣市名開頭」的拆解比對用（src/lib/venueSearch.ts）。
 * 台／臺 由 normalizeZh 處理，不必重複列。
 * 必須與 supabase/seed/02_reference_data.sql 的 counties.aliases 一字不差（伺服器的 search_venues 用那一份；
 * jest：src/constants/__tests__/countyAliases.test.ts 會擋住只改一邊）。
 */
export const COUNTY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  '65000': ['臺北縣'],
  '68000': ['桃園縣'],
  '66000': ['臺中縣'],
  '67000': ['臺南縣'],
  '64000': ['高雄縣'],
  '09007': ['馬祖'],
};
