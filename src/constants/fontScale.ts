/**
 * 系統字級放大上限（maxFontSizeMultiplier）：DESIGN §3.1「字級上限的例外」表。
 * 預設一律不設上限，跟著 iPhone「更大的文字」放大（輔助字級最大約 3.6 倍）；只有下面這幾種位置可以設，
 * 而且同樣的資訊在別的地方能完整放大。程式裡的 maxFontSizeMultiplier 只能用這張表的值
 * （src/components/common/__tests__/fontScaling.test.ts 檢查，也檢查每一項 DESIGN 都有寫）。
 * 網頁版的大字體模擬（e2e/support/fontScale.ts）也照這裡的上限放大分頁標籤。
 */
export const FontScaleCap = {
  /** 分頁標籤：分頁列高度有限；開輔助字級時長按分頁，iOS 會在畫面中間顯示放大的標題（大型內容檢視器） */
  tabLabel: 1.5,
  /** chip 與「清單／地圖」切換：一列好幾個並排；同樣的選項在篩選面板裡是完整放大的清單 */
  chip: 1.5,
  /** 場地頁底部行動列：四格並排；同樣的按鈕在頁面內容裡都有 */
  actionBar: 1.5,
  /** 疊在地圖上的按鈕（看全縣市）：放太大會蓋住地圖 */
  mapControl: 1.5,
  /** 地圖標記裡的字（全台圖的縣市名稱與件數、群聚的件數）：泡泡一個挨一個，字放大會互相蓋住；同樣的資訊在清單與分類磚上可以完整放大 */
  mapMarker: 1.2,
} as const;
