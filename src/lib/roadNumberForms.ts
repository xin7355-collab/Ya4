/**
 * 路名數字的兩種寫法（搜尋用；與 DB public.road_number_forms 同一套規則，migration 20261225000003）。
 *
 * 為什麼：地址與場地名稱裡的「幾段、幾路、幾街」各機關寫法不同（延平北路3段攤販集中場、重新路二段、大墩11街），
 * 攤販打另一種寫法就找不到。搜尋時把關鍵字換成每一種寫法一起比，資料與索引都不用改。
 *
 * 換的只有：緊接在「段／路／街」前面的數字，和「第」後面的數字，而且是 1–99。
 * - 三民路、五權路的「三、五」是路名，後面不是段路街，不換；100路、05街沒有國字的寫法，不換。
 * - 巷、弄、號不換：App 的資料幾乎都是阿拉伯數字，攤販也是這樣打。
 */
const HAN_DIGITS = ['一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;
const HAN_NUMBER = '[一二三四五六七八九]?十[一二三四五六七八九]?|[一二三四五六七八九]';
const NUMBER_PATTERN = new RegExp(`(${HAN_NUMBER}|[0-9]+)([段路街])|第(${HAN_NUMBER}|[0-9]+)`, 'g');

/** 1–99 的國字寫法：3→三、10→十、11→十一、20→二十、21→二十一 */
function toHan(n: number): string {
  if (n < 10) return HAN_DIGITS[n - 1] ?? '';
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${tens > 1 ? (HAN_DIGITS[tens - 1] ?? '') : ''}十${ones > 0 ? (HAN_DIGITS[ones - 1] ?? '') : ''}`;
}

/** 數字的值（1–99）；阿拉伯數字開頭是 0 或超過兩位＝null（不換） */
function toValue(num: string): number | null {
  if (/^[0-9]/.test(num)) return /^[1-9][0-9]?$/.test(num) ? Number(num) : null;
  const digit = (s: string) => HAN_DIGITS.findIndex((d) => d === s) + 1;
  const at = num.indexOf('十');
  if (at < 0) return digit(num);
  return 10 * (at > 0 ? digit(num.slice(0, at)) : 1) + digit(num.slice(at + 1));
}

/** 「段」與「路、街、第」各自選一種寫法：常見「四維三路2段」這種路名用國字、段用阿拉伯數字的，所以分成兩組 */
function rewrite(text: string, sectionHan: boolean, roadHan: boolean): string {
  return text.replace(NUMBER_PATTERN, (all: string, num: string | undefined, unit: string | undefined, ordinal: string | undefined) => {
    const raw = num ?? ordinal ?? '';
    const value = toValue(raw);
    if (value === null) return all;
    const written = (unit === '段' ? sectionHan : roadHan) ? toHan(value) : String(value);
    return unit === undefined ? `第${written}` : `${written}${unit}`;
  });
}

/**
 * 關鍵字的每一種寫法（輸入要先 normalizeZh）：第一個是原本的字，最多 5 種；沒有這種數字時只有原本的字。
 * 順序與 DB 相同（共用案例一起檢查：fixtures/search_cases.json 的 number_forms）。
 */
export function roadNumberForms(text: string): string[] {
  const forms = [text];
  for (const sectionHan of [false, true]) {
    for (const roadHan of [false, true]) {
      const form = rewrite(text, sectionHan, roadHan);
      if (!forms.includes(form)) forms.push(form);
    }
  }
  return forms;
}
