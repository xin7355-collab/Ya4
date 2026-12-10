import { TAIWAN_CENTER } from '@/constants/regions';
import type { LngLat } from '@/lib/coordsInput';
import type { MapRegion } from '@/lib/geo';

export interface LocationPickerProps {
  /** 目前選定的位置（null＝還沒選） */
  value: LngLat | null;
  /**
   * 外部（用目前位置、貼上座標）要求地圖移過去並放大的位置。每次要求都給一個新物件（同一個座標再套用一次也會移）；
   * 點地圖或拖動標記不會改它，所以選點時畫面不會被拉走。null＝還沒有要求。
   */
  focus: LngLat | null;
  height: number;
  /**
   * 改位置時的原本位置：畫成淡灰色、不能拖的標記（「原本的位置」），還沒選新位置時地圖以它為中心。
   * 新增場地不給
   */
  reference?: LngLat | null;
  /**
   * 還沒選位置、也沒有原本的位置時，地圖先框住的範圍：新增場地給「管理的縣市」（adminCountyRegion，#183）。
   * 沒給就框住臺灣本島（TAIWAN_REGION）
   */
  area?: MapRegion | null;
  /** 點地圖或拖動標記 */
  onPick: (p: LngLat) => void;
}

/**
 * 沒有選定的位置、原本的位置，也沒給 area 時：框住臺灣本島（不偏向哪個縣市；ADR-0019）。
 * 以前固定從臺中市區開始，別的縣市的場地要先把地圖拖過去（#183）。
 */
export const TAIWAN_REGION: MapRegion = {
  latitude: TAIWAN_CENTER.lat,
  longitude: TAIWAN_CENTER.lng,
  latitudeDelta: 3.8,
  longitudeDelta: 2.4,
};
/** 移到選定位置時的縮放（約 300 公尺見方，看得到街道與攤位） */
export const PICK_ZOOM_DELTA = 0.003;
