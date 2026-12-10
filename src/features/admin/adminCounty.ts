/**
 * 管理模式「管理的縣市」（#183；ADR-0019 補充一）：管理首頁的數字、場地清單、一次發佈草稿、待更新清單
 * 一次只看一個縣市，由管理員自己切換。
 *
 * - 為什麼要切：開放資料已經寫進好幾個縣市（ADR-0017），以前管理模式寫死只看臺中市，
 *   別的縣市的草稿（例：臺南 44 個位置要確認）在 App 裡看不到、也發佈不了。
 * - 為什麼一次一個縣市、不做「全國一起看」：伺服器的管理查詢本來就依縣市查（p_county_code），
 *   全國一起看要改資料庫，上線門檻也是一個縣市一個縣市算的，混在一起反而看不出哪裡還缺。
 * - 選項＝全國 22 縣市（地圖的順序：北到南、東部、離島），沒資料的縣市也能選（ADR-0019：不寫死哪些縣市有資料），
 *   選了看到 0 就是還沒有資料。
 * - 預設臺中市（第一個有資料的縣市）。只記在記憶體（src/store/adminCounty.ts），App 重開回到臺中市：
 *   和找攤位的篩選一樣不存在手機裡；用到它的畫面一律寫出目前是哪個縣市，不會看錯。
 * - 新增場地的地圖先框住管理的縣市（adminCountyRegion），不再固定從臺中市區開始。
 * - 場地落在（或改到）別的縣市時寫出要切到哪裡才找得到（createdVenueCountyLine；改行政區見 src/lib/adminVenueDistrict.ts）。
 */
import { COUNTIES, countyCodeOfDistrict, getCounty } from '@/features/map/adminAreas';
import { countyListLine } from '@/lib/adminVenueLocation';
import { regionForPoints, type MapRegion } from '@/lib/geo';

/** 預設管理的縣市：臺中市（第一個有資料的縣市） */
export const ADMIN_DEFAULT_COUNTY_CODE = '66000';

export interface AdminCountyOption {
  value: string;
  label: string;
}

/** 「管理的縣市」的選項：全國 22 縣市，照地圖的順序 */
export const ADMIN_COUNTY_OPTIONS: readonly AdminCountyOption[] = COUNTIES.map((c) => ({ value: c.code, label: c.name }));

/** 是不是 22 縣市之一的代碼（狀態只收這些：選錯的值不會讓每個管理查詢都被伺服器擋下） */
export function isAdminCountyCode(code: unknown): code is string {
  return typeof code === 'string' && getCounty(code) !== null;
}

/** 縣市名稱；不認得的代碼原樣回傳（寧可顯示代碼，也不要顯示空白讓人以為沒選） */
export function adminCountyName(code: string): string {
  return getCounty(code)?.name ?? code;
}

/** 新增場地的地圖還沒選位置時：框住整個縣市（地圖資產的範圍，四周各留一點）；不認得的代碼＝null */
export function adminCountyRegion(code: string): MapRegion | null {
  const county = getCounty(code);
  if (!county) return null;
  const [minLng, minLat, maxLng, maxLat] = county.bbox;
  return regionForPoints([
    { lng: minLng, lat: minLat },
    { lng: maxLng, lat: maxLat },
  ]);
}

/**
 * 新增的場地不在管理的縣市（地圖點到縣界外、貼上別的縣市的座標）：成功畫面多一句要切到哪裡才找得到。
 * 在管理的縣市裡、沒判定到行政區＝null。
 */
export function createdVenueCountyLine(districtCode: string | null, adminCountyCode: string): string | null {
  if (!districtCode) return null;
  const county = getCounty(countyCodeOfDistrict(districtCode));
  if (!county || county.code === adminCountyCode) return null;
  return `這個場地在${county.name}：${countyListLine(county.name)}`;
}
