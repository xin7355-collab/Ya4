/**
 * 好幾筆資料的公開說明一字不差時，回傳那句說明（畫面只在最後寫一次「以上 3 個…都適用」），否則 null（各寫各的）。
 * 攤位費方案（fee.ts sharedPlanNote）、休市（closures.ts sharedClosureNote）、營業時段（schedule.ts sharedSessionNote）共用。
 *
 * 為什麼：收費標準、市場處的整年休市日、平日與假日分成兩個時段的營業時間，說明常常是同一句。每筆都寫的話，手機上是好幾段
 * 一模一樣的字，攤販要找的金額、日期、時間反而被蓋過去，VoiceOver 也把同一句念好幾遍。
 * 只要有一筆不同或沒寫就不合併：寫成「都適用」會把一筆的條件套到別筆上。只有一筆的寫在自己下面。
 *
 * notes：每一筆的說明，先去掉前後空白，沒有寫的是 null。
 */
export function sharedNote(notes: readonly (string | null)[]): string | null {
  return notes.length > 1 && notes.every((n) => n === notes[0]) ? notes[0] : null;
}
