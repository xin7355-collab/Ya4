/**
 * 別名要給人看的時候列哪些：場地頁的「又稱：…」（APP_SPEC §4.4）、搜尋結果的「又稱「…」」（§4.6）。純函式。
 *
 * 別名原本只給搜尋用，有兩種寫出來沒有意義、只佔位置的，不列：
 * - 已經包含在名稱裡：「楊梅第一公有零售市場」的「第一公有零售市場」、「六合二路攤販臨時集中場」的「六合二路」
 * - 只是在名稱前面加了所在的縣市或區名：「新竹市南門公有零售市場」「左營瑞豐夜市」「中壢市興仁市場」（升格前的寫法）——
 *   縣市與區名就寫在名稱下面。加的是別的地名就要列（「鄭仔寮花園夜市」「仁三路廟口夜市」）。
 */
import { normalizeZh } from '@/lib/normalizeZh';
import { charLength } from '@/lib/searchQuery';

/** 縣市名（「新竹市」「新竹」）或區名（「中壢區」「中壢市」「中壢」；兩個字的「東區」只認全名）的比對字串 */
function areaPattern(name: string, suffixes: string): string {
  const n = normalizeZh(name);
  return charLength(n) >= 3 && suffixes.includes(n.slice(-1)) ? `(?:${n.slice(0, -1)}[${suffixes}]?)?` : `(?:${n})?`;
}

/** area＝場地所在的縣市＋區名（「臺中市東區」，搜尋結果的副標就是這個）；讀不出縣市時只略過已經包含在名稱裡的 */
export function shownAliases(name: string, aliases: readonly string[], area: string): string[] {
  const own = normalizeZh(name);
  // 每個縣市名都是「…市」或「…縣」，中間沒有這兩個字：第一個「市／縣」就是縣市名的結尾
  const [, county, district] = /^(.+?[市縣])(.+)$/.exec(area) ?? [];
  // 頭尾都要對上：桃園市桃園區的「桃園區…」不能只認前面的「桃園」、留下一個「區」
  const prefix = county && district ? new RegExp(`^${areaPattern(county, '市縣')}${areaPattern(district, '區鄉鎮市')}$`) : null;
  return aliases.filter((a) => {
    const n = normalizeZh(a);
    if (own.includes(n)) return false;
    return !(prefix && n.endsWith(own) && prefix.test(n.slice(0, n.length - own.length)));
  });
}
