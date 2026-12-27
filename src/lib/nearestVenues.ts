/**
 * 離這一區最近的場地（純函式；APP_SPEC §4.3）：這一區一個場地都沒有、或沒有選的那一類時，接在空狀態下面。
 *
 * 為什麼：全國 368 個鄉鎮市區有 79 個沒有收錄場地（2026-12-27 量），點進去只剩「我要投稿」，攤販得退回地圖一區一區試。
 * 有場地的區也一樣：選「夜市」是 0 筆，看不出隔壁區有沒有。
 *
 * 用的是「找攤位」的查詢（find_venues，近的在前），起點是那一區的中心、不是使用者的位置，所以不用開定位。
 * 只找 30 公里內：綠島、蘭嶼、東引這些離島，最近的場地要搭船或飛機，列出來只會誤導，改請他看整個縣市。
 */
import { SESSION_TYPES, type DistrictTileType } from '@/constants/kinds';
import { sessionTypesOfTile } from '@/lib/mapMarkers';
import type { FindVenuesFilters } from '@/types/domain';
import type { LngLat } from '@/types/map';

export const NEAREST_RADIUS_KM = 30;
export const NEAREST_LIMIT = 5;

/** 卡片上的距離平常是「離你多遠」，這裡不是，要說清楚 */
export const NEAREST_SUBTITLE = '距離從這一區的中心算，是直線距離。';

/** 找攤位的條件：這一區的中心 30 公里內、選的那一類（沒選＝不限）；合法性未查證的也列，和這一頁的清單一樣 */
export function nearestFilters(center: LngLat, tile: DistrictTileType | null): FindVenuesFilters {
  return {
    near: { lng: center[0], lat: center[1] },
    radiusKm: NEAREST_RADIUS_KM,
    sessionTypes: sessionTypesOfTile(tile),
    includeUnknownLegal: true,
  };
}

/** 「場地」「夜市」；分類磚的「其他」包含假日市集、日間市場、廟會，單獨寫「其他」看不懂 */
const placeWord = (tile: DistrictTileType | null): string =>
  tile === null ? '場地' : tile === 'other' ? '其他場地' : SESSION_TYPES[tile].label;

export function nearestTitle(tile: DistrictTileType | null): string {
  return `離這裡最近的${placeWord(tile)}`;
}

export function nearestEmptyText(tile: DistrictTileType | null): string {
  return `${NEAREST_RADIUS_KM} 公里內也沒有收錄${placeWord(tile)}。`;
}
