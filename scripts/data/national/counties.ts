/**
 * 全國轉檔的各縣市設定：用哪幾份資料集、門牌檔的欄位（npm run data:national；docs/DATA_SOURCES.md「全國」）。
 * 讀法在 datasets.ts（臺北市、新北市、經濟部夜市清單）、各縣市自己的檔案（newtaipei.ts、taoyuan.ts、tainan.ts、
 * hsinchu.ts、chiayi.ts、kaohsiung.ts），只有經濟部清單的縣市在 moea.ts。沒有門牌檔的縣市（DOORPLATE_COLUMNS 沒有的）
 * 座標用環境部公廁資料（toilets.ts）。
 */
import {
  type DatasetDef,
  NTPC_MARKETS,
  NTPC_STALL_ZONES,
  TAIPEI_MARKETS,
  TAIPEI_NIGHT_MARKET_MATCH,
  TAIPEI_PRIVATE_MARKETS,
  TAIPEI_STALL_ZONES,
  moeaNightMarkets,
} from './datasets';
import { CHIAYI_CITY_DATASETS } from './chiayi';
import { HSINCHU_CITY_DATASETS } from './hsinchu';
import { KAOHSIUNG_DATASETS } from './kaohsiung';
import { MOEA_ONLY_DATASETS } from './moea';
import { type DoorplateColumns } from './national';
import {
  NTPC_MOEA_NIGHT_EXCLUDE,
  NTPC_NIGHT_MARKETS,
  NTPC_PUBLIC_MARKETS,
  NTPC_VENDOR_PAGES,
  NTPC_VENDOR_ROSTER,
} from './newtaipei';
import { TAINAN_DATASETS } from './tainan';
import { TAOYUAN_DATASETS } from './taoyuan';

/** 每個縣市用哪幾份資料集（陣列順序＝合併的優先順序：名稱、類型、地址取前面的） */
export const COUNTY_DATASETS: Readonly<Record<string, readonly DatasetDef[]>> = {
  '63000': [
    TAIPEI_MARKETS,
    TAIPEI_PRIVATE_MARKETS,
    TAIPEI_STALL_ZONES,
    moeaNightMarkets({ enrichOnly: true, matchNames: TAIPEI_NIGHT_MARKET_MATCH }),
  ],
  // 新北市：市場處網站的夜市（合法夜市；列管夜市標合法性未查證，ADR-0021）排在經濟部清單前面：營業時段用市場處寫明營業日的。
  // 市場處的市場頁只補營業時段（兩份清冊沒有營業時間），對不到清冊場地的不新增
  '65000': [
    NTPC_STALL_ZONES,
    NTPC_MARKETS,
    NTPC_NIGHT_MARKETS,
    NTPC_PUBLIC_MARKETS,
    moeaNightMarkets({ exclude: NTPC_MOEA_NIGHT_EXCLUDE }),
    // 集合攤販名冊在經濟部夜市清單之後：名冊的夜市都在略過表（App 已經有），名冊只新增攤集區、集合攤販；
    // 市場處「集合攤販」頁只補營業時段（enrichOnly），要排在名冊後面才找得到場地
    NTPC_VENDOR_ROSTER,
    NTPC_VENDOR_PAGES,
  ],
  '67000': TAINAN_DATASETS,
  '68000': TAOYUAN_DATASETS,
  '10018': HSINCHU_CITY_DATASETS,
  '10020': CHIAYI_CITY_DATASETS,
  // 高雄市：門牌檔下載不到，座標用環境部公廁資料（DOORPLATE_COLUMNS 沒有高雄市）
  '64000': KAOHSIUNG_DATASETS,
  ...MOEA_ONLY_DATASETS,
};

/**
 * 沒有門牌檔的縣市：座標只用環境部公廁資料（toilets.ts；轉檔給 VL_NAT_TOILETS）。高雄市、嘉義縣、屏東縣、澎湖縣的
 * 門牌檔下載不到，基隆市、宜蘭縣、連江縣找不到門牌檔（docs/DATA_SOURCES.md「全國」）。
 * COUNTY_DATASETS 的每個縣市不是有 DOORPLATE_COLUMNS 就是在這裡（Jest 檢查），不會默默換不到座標
 */
export const TOILET_ONLY_COUNTIES: readonly string[] = ['64000', '10017', '10002', '10010', '10013', '10016', '09007'];

/** 欄名照臺北市門牌檔的寫法（桃園市、嘉義市相同；拆開「一欄地址」後的新竹市也是） */
const MOI_STYLE_COLUMNS: DoorplateColumns['columns'] = {
  districtCode: ['鄉鎮市區代碼'],
  street: ['街路段'],
  area: ['地區'],
  lane: ['巷'],
  alley: ['弄'],
  number: ['號'],
  lng: ['橫座標'],
  lat: ['縱座標'],
};

/**
 * 各縣市門牌檔的欄位（欄名照官方檔案第一列）。來源見 docs/DATA_SOURCES.md「全國」：
 * 都是 TWD97 二度分帶座標（金門縣是 119 度分帶，其他 121 度）；區碼有 8 碼與兩種 7 碼的寫法
 * （districtOfDoorplateCode），南投縣的區欄寫區名（districtBy: 'name'）。
 */
export const DOORPLATE_COLUMNS: Readonly<Record<string, DoorplateColumns>> = {
  '63000': { columns: MOI_STYLE_COLUMNS, villageColumns: ['村里'], crs: 'twd97' },
  '65000': {
    columns: {
      districtCode: ['areacode'],
      street: ['street、road、section'],
      area: ['area'],
      lane: ['lane'],
      alley: ['alley'],
      number: ['number'],
      lng: ['x_3826'],
      lat: ['y_3826'],
    },
    villageColumns: ['village'],
    crs: 'twd97',
  },
  '67000': {
    columns: {
      ...MOI_STYLE_COLUMNS,
      districtCode: ['地址-行政區域代碼'],
      lng: ['橫座標[E 坐標]'],
      lat: ['縱座標[N 坐標]'],
    },
    villageColumns: ['村里'],
    crs: 'twd97',
  },
  '68000': { columns: MOI_STYLE_COLUMNS, villageColumns: ['村里'], crs: 'twd97' },
  // 新竹市：門牌只有一欄完整地址（「三民路２巷１號」），逐行拆成街路段、地區、巷、弄、號（createAddressSplitter）
  '10018': { columns: MOI_STYLE_COLUMNS, villageColumns: ['村里'], crs: 'twd97', addressColumn: '地址' },
  '10020': { columns: MOI_STYLE_COLUMNS, villageColumns: ['村里'], crs: 'twd97' },
  // 新竹縣：「號」欄的「號」全部寫成「I-」（「１３９I-二樓」＝139號二樓），讀之前換回來
  '10004': {
    columns: { ...MOI_STYLE_COLUMNS, street: ['街或路段'] },
    villageColumns: ['村里'],
    crs: 'twd97',
    numberFix: { from: 'I-', to: '號' },
  },
  '10005': { columns: { ...MOI_STYLE_COLUMNS, street: ['街、路段'] }, villageColumns: ['村里'], crs: 'twd97' },
  // 彰化縣：官方檔案是 Big5，轉檔前先轉成 UTF-8（docs/DATA_SOURCES.md「全國」）
  '10007': { columns: { ...MOI_STYLE_COLUMNS, street: ['街、路段'] }, villageColumns: ['村里'], crs: 'twd97' },
  // 南投縣：區欄寫區名（「南投市」），不是代碼
  '10008': {
    columns: { ...MOI_STYLE_COLUMNS, districtCode: ['鄉鎮市區'], street: ['街或路段'] },
    villageColumns: ['村里'],
    crs: 'twd97',
    districtBy: 'name',
  },
  // 雲林縣：官方檔案是三份 xlsx（共約 28 萬列），轉檔前先轉成 UTF-8 CSV、三份一起傳入（docs/DATA_SOURCES.md「全國」）
  '10009': { columns: { ...MOI_STYLE_COLUMNS, street: ['街_路段'] }, villageColumns: ['村里'], crs: 'twd97' },
  '10014': {
    columns: { ...MOI_STYLE_COLUMNS, street: ['街、路段'], number: ['號樓'], lng: ['橫坐標'], lat: ['縱坐標'] },
    villageColumns: ['村里'],
    crs: 'twd97',
  },
  '10015': { columns: MOI_STYLE_COLUMNS, villageColumns: ['村里'], crs: 'twd97' },
  // 金門縣：英文欄名；官方檔案是 Big5，轉檔前先轉成 UTF-8（docs/DATA_SOURCES.md「全國」）；119 度分帶
  '09020': {
    columns: {
      districtCode: ['TownCode'],
      street: ['Road'],
      area: ['Area'],
      lane: ['Lane'],
      alley: ['Alley'],
      number: ['HouseNumber'],
      lng: ['XCoordinate'],
      lat: ['YCoordinate'],
    },
    villageColumns: ['Village'],
    crs: 'twd97-119',
  },
};

/**
 * 各縣市門牌檔的資料集：資料名稱、提供機關照政府資料開放平臺（2026-12-10 核對；新竹市、新竹縣、金門縣在平臺只寫
 * 「民政處」，補上所屬的縣市政府）。門牌只用來換座標，不是場地資料的出處，但換出來的座標公開在地圖與場地頁，
 * 政府資料開放授權條款要求標示提供機關與資料名稱：App「關於」頁（src/constants/attribution.ts）列出每一份，
 * Jest 比對兩邊相同（counties.test.ts）。換門牌檔或新增縣市時兩邊一起改。
 */
export const DOORPLATE_DATASETS: Readonly<Record<string, { publisher: string; title: string; url: string }>> = {
  '63000': { publisher: '臺北市政府民政局', title: '臺北市門牌位置數值資料', url: 'https://data.gov.tw/dataset/155472' },
  '65000': { publisher: '新北市政府民政局', title: '新北市門牌位置數值資料', url: 'https://data.gov.tw/dataset/168887' },
  '67000': {
    publisher: '臺南市政府民政局',
    title: '臺南市門牌坐標資料-僅供參考',
    url: 'https://data.gov.tw/dataset/120044',
  },
  '68000': { publisher: '桃園市政府民政局', title: '桃園市門牌位置坐標資料', url: 'https://data.gov.tw/dataset/157689' },
  '10018': {
    publisher: '新竹市政府民政處',
    title: '新竹市門牌坐標資料-僅供參考',
    url: 'https://data.gov.tw/dataset/157547',
  },
  '10020': { publisher: '嘉義市政府', title: '嘉義市門牌位置', url: 'https://data.gov.tw/dataset/179401' },
  '10004': { publisher: '新竹縣政府民政處', title: '新竹縣門牌位置', url: 'https://data.gov.tw/dataset/172380' },
  '10005': {
    publisher: '苗栗縣政府',
    title: '苗栗縣迄115年6月30日門牌點位維護系統門牌座標資料',
    url: 'https://data.gov.tw/dataset/178083',
  },
  '10007': { publisher: '彰化縣政府民政處', title: '彰化縣門牌點位資料', url: 'https://data.gov.tw/dataset/170727' },
  '10008': { publisher: '南投縣政府', title: '南投縣門牌座標資料', url: 'https://data.gov.tw/dataset/179397' },
  '10009': { publisher: '雲林縣政府', title: '雲林縣門牌座標資料', url: 'https://data.gov.tw/dataset/166201' },
  '10014': { publisher: '臺東縣政府', title: '臺東縣市門牌坐標資料', url: 'https://data.gov.tw/dataset/165619' },
  '10015': { publisher: '花蓮縣政府', title: '花蓮縣門牌點位資料', url: 'https://data.gov.tw/dataset/175221' },
  '09020': { publisher: '金門縣政府民政處', title: '金門縣門牌位置數值資料', url: 'https://data.gov.tw/dataset/171571' },
};
