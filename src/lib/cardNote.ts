/**
 * 清單卡片、地圖摘要卡上的現況：場地說明的開頭，約兩行（DESIGN §5.4）。純函式，jest：__tests__/cardNote.test.ts
 *
 * 為什麼：市場正在改建、這裡是中繼市場、只有特定身分才能申請，都寫在場地說明裡，以前要點進場地頁才看得到；
 * 卡片和一般市場長得一樣，攤販會照卡片白跑一趟。
 * 為什麼在這裡斷字、不靠畫面的 numberOfLines：字放到最大時一行只剩十來個字，兩行看不到重點；
 * VoiceOver 念的也要和畫面寫的一樣。
 */

/** 放得下幾個中文字寬（英文、數字、半形空格算 0.55 個字）：一般 iPhone 的卡片一行約 25 個字，剛好兩行 */
const MAX_WIDTH = 50;
const HALF_WIDTH = 0.55;
/** 新的一句只放得下開頭這幾個字時不寫（「…有沒有營業。去之前…」），停在上一句 */
const STUB_CHARS = 6;
/** 斷在標點時至少要留這麼多字，不然整段沒有標點的說明會只剩開頭兩三個字 */
const MIN_CHARS = 12;
const STOPS = '，、；：。！？';

/** 說明太長時斷在標點，結尾加「…」（點進去看得到全文）；沒有說明是 null */
export function cardNote(description: string | null | undefined): string | null {
  const chars = Array.from((description ?? '').replace(/\s+/g, ' ').trim());
  if (chars.length === 0) return null;

  let width = 0;
  let fits = 0;
  for (const ch of chars) {
    // 0x2000 以前是英文、數字、半形符號
    width += ch < '\u2000' ? HALF_WIDTH : 1;
    if (width > MAX_WIDTH) break;
    fits += 1;
  }
  if (fits === chars.length) return chars.join('').replace(/。$/, '');

  // 斷在放得下的最後一個標點（下一個字剛好是標點也算）；標點本身不寫
  const lastIndex = (test: (ch: string) => boolean, before: number): number => {
    for (let i = before; i >= 0; i -= 1) if (test(chars[i])) return i;
    return -1;
  };
  let cut = lastIndex((ch) => STOPS.includes(ch), fits);
  const sentence = lastIndex((ch) => ch === '。', cut - 1);
  if (sentence >= 0 && cut - sentence - 1 <= STUB_CHARS) cut = sentence;
  // 括號只寫了一半：從括號前面斷
  const open = lastIndex((ch) => ch === '（', cut - 1);
  if (open >= 0 && lastIndex((ch) => ch === '）', cut - 1) < open) cut = open;

  return `${chars.slice(0, cut >= MIN_CHARS ? cut : fits).join('')}…`;
}
