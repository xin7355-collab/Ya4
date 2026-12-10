/**
 * 全國轉檔的各縣市設定：用哪幾份資料集、門牌檔的欄位（npm run data:national；docs/DATA_SOURCES.md「全國」）。
 * 讀法在 datasets.ts（臺北市、新北市、經濟部夜市清單）、各縣市自己的檔案（taoyuan.ts、tainan.ts、hsinchu.ts、
 * chiayi.ts），只有經濟部清單的縣市在 moea.ts。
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
import { MOEA_ONLY_DATASETS } from './moea';
import { type DoorplateColumns } from './national';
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
  '65000': [NTPC_STALL_ZONES, NTPC_MARKETS, moeaNightMarkets()],
  '67000': TAINAN_DATASETS,
  '68000': TAOYUAN_DATASETS,
  '10018': HSINCHU_CITY_DATASETS,
  '10020': CHIAYI_CITY_DATASETS,
  ...MOEA_ONLY_DATASETS,
};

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
