/**
 * 中文搜尋正規化（必須與 DB 的 public.normalize_zh(text) 規則一致）：
 *
 * 1. Unicode NFKC（全形英數/標點 → 半形）
 * 2. 轉小寫
 * 3. 異體字對照：臺→台、峯→峰、舘→館
 * 4. 移除空白、零寬字元與常見標點（清單見 STRIP_PATTERN）
 *
 * 例：「臺中　第二市場（早市）」→「台中第二市場早市」
 */

/** 異體字對照表（左 → 右） */
export const ZH_VARIANT_MAP: Readonly<Record<string, string>> = {
  臺: '台',
  峯: '峰',
  舘: '館',
};

/**
 * 要移除的字元（與 DB normalize_zh 的 regexp 完全相同；migration 20261201000001）：
 * 空白 · ・ ‧ . , 。 、 ; : ! ? ' " ‘ ’ “ ” 「 」 『 』 ( ) [ ] 【 】 〔 〕 < > 《 》 〈 〉
 * - – — _ ~ 〜 / \ |
 * 零寬字元 U+200B 零寬空格、U+200C 零寬不連字、U+200D 零寬連字、U+2060 字連接符、U+FEFF（BOM）：
 * 明確列出，不依賴 JS 的 \s 與 DB 的 [[:space:]] 對「空白」的不同定義（ADV-07：JS 的 \s 含 U+FEFF，DB 不含）。
 * NFKC 之後全形括號、逗號、驚嘆號等已轉為 ASCII，因此一併被移除。
 * 兩邊共用的測試字串：src/lib/__tests__/fixtures/normalize_cases.json（jest 與 supabase/tests/25_normalize_shared.sql）。
 */
const STRIP_PATTERN = /[\s\u200B\u200C\u200D\u2060\uFEFF·・‧.,。、;:!?'"‘’“”「」『』()[\]【】〔〕<>《》〈〉\-–—_~〜/\\|]/g;

/** NFKC；執行環境不支援 normalize 時，至少把全形英數/標點/空白轉半形 */
function nfkc(s: string): string {
  try {
    return s.normalize('NFKC');
  } catch {
    return s
      .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
      .replace(/　/g, ' ');
  }
}

const VARIANT_PATTERN = new RegExp(`[${Object.keys(ZH_VARIANT_MAP).join('')}]`, 'g');

export function normalizeZh(input: string | null | undefined): string {
  if (!input) return '';
  return nfkc(input)
    .toLowerCase()
    .replace(VARIANT_PATTERN, (ch) => ZH_VARIANT_MAP[ch] ?? ch)
    .replace(STRIP_PATTERN, '');
}

/** 搜尋排序等級：0 完全符合、1 前綴、2 包含、-1 不符合（輸入須已正規化） */
export function matchRank(haystackNorm: string, needleNorm: string): number {
  if (!needleNorm || !haystackNorm) return -1;
  if (haystackNorm === needleNorm) return 0;
  if (haystackNorm.startsWith(needleNorm)) return 1;
  if (haystackNorm.includes(needleNorm)) return 2;
  return -1;
}
