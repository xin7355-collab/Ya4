/**
 * 「縣市」選單的選項（找攤位、首頁清單共用）：22 個縣市照縣市清單的順序，小字說有幾個場地（src/lib/counts.ts 的規則）。
 * 沒有場地的縣市也列出來：選單裡找不到，會以為 App 漏了那個縣市。
 */
import type { SheetOption } from '@/components/find/FilterSheet';
import { COUNTIES } from '@/features/map/adminAreas';
import { countyDataStatus, countyStatusText } from '@/lib/counts';

/**
 * @param counts 各縣市件數（只列 > 0 的縣市）；還沒取得時傳 undefined，就不寫小字（不知道≠沒有，ADR-0016）
 * @param sessionLabel 件數只算某個營業時段時傳它的名稱（例：夜市）
 */
export function countyOptions(
  counts: Readonly<Record<string, number>> | undefined,
  sessionLabel: string | null = null,
): SheetOption<string>[] {
  return COUNTIES.map((c) => ({
    value: c.code,
    label: c.name,
    hint: countyStatusText(countyDataStatus(counts, c.code), counts?.[c.code], sessionLabel) ?? undefined,
  }));
}
