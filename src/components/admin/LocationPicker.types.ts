import type { LngLat } from '@/lib/coordsInput';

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
  /** 點地圖或拖動標記 */
  onPick: (p: LngLat) => void;
}

/** 還沒選位置時的地圖中心：臺中市區（試點縣市） */
export const TAICHUNG_CENTER: LngLat = { lng: 120.6736, lat: 24.1477 };
/** 移到選定位置時的縮放（約 300 公尺見方，看得到街道與攤位） */
export const PICK_ZOOM_DELTA = 0.003;
