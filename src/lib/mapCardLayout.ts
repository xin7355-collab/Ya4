/**
 * 地圖底部資訊卡最多多高（DESIGN §3.1；`MapBottomCard`）。
 *
 * 平常整張卡最多佔視窗的六成：地圖要露出來，才看得到點的是哪一個標記。
 * 標題列和「查看詳情」固定不捲、會跟著系統字級長高：字放到最大時光這兩樣就超過六成，中間的攤位費、時段一行都看不到，
 * 按鈕也被切掉（2026-12-27 用網頁版模擬最大字級量到）。所以內容區至少留視窗的三成，整張卡跟著變高，最多八成五。
 * 一般字級時標題列、按鈕加內容三成還不到六成：卡片和以前一樣高。
 */
const NORMAL_RATIO = 0.6;
const MIN_BODY_RATIO = 0.3;
const MAX_RATIO = 0.85;

/**
 * 卡片高度上限（pt）。
 * @param windowHeight 視窗高度
 * @param fixedHeight 不捲動的部分實際多高（標題列＋按鈕＋底部留白）；還沒量到時傳已知的部分，量到再算一次
 */
export function mapCardMaxHeight(windowHeight: number, fixedHeight: number): number {
  const needed = fixedHeight + windowHeight * MIN_BODY_RATIO;
  return Math.round(Math.min(windowHeight * MAX_RATIO, Math.max(windowHeight * NORMAL_RATIO, needed)));
}
