/**
 * 場地電話：只有管理畫面用的說明與比較（ADR-0014 補充十六）。規則本身在 contactPhone.ts。
 * 從 contactPhone.ts 分出來的原因：公開的場地頁只需要解析與撥號（dialablePhone），這些提示文字放在同一個檔案，
 * 會跟著場地頁打包進網頁版（ADR-0003：管理用的程式不進網頁版）。
 */
import { parseContactPhone } from '@/lib/contactPhone';

/** 手機號碼的提醒（只在 App 的管理表單顯示，不擋：不少市場自治會公開的就是手機） */
export const CONTACT_PHONE_MOBILE_WARNING =
  '這是手機號碼：請確認是管理或主辦單位公開的電話（不能放個人攤商的電話）。';

/** 管理表單電話欄的固定說明（還沒填、或還看不懂時） */
export const CONTACT_PHONE_HINT = '只填一支管理或主辦單位公開的電話；分機用 # 接在後面（例：0422223333#123）。';

/**
 * 管理表單電話欄底下的說明：看得懂就顯示會存成什麼（手機再加提醒，不擋）；空的或看不懂顯示固定說明
 * （看不懂的原因在第一次按送出之後才標紅，同表單其他欄位）。
 */
export function contactPhoneHint(raw: string): string {
  const r = parseContactPhone(raw);
  if (r.kind !== 'ok') return CONTACT_PHONE_HINT;
  const saved = `會存成 ${r.phone.text}。`;
  return r.phone.mobile ? `${saved}${CONTACT_PHONE_MOBILE_WARNING}` : saved;
}

/**
 * 比較兩支電話是不是同一支用：看得懂的用統一寫法（0422223333 與 04-2222-3333 是同一支）；看不懂的舊值用
 * 去頭尾空白後的原文；沒有電話是 null。與伺服器 admin_update_venue「內容和原本一樣」的比較相同
 * （新值整理成統一寫法；舊值看得懂就整理、看不懂就去頭尾空白）。
 */
export function contactPhoneKey(raw: string | null | undefined): string | null {
  const r = parseContactPhone(raw);
  if (r.kind === 'ok') return r.phone.text;
  if (r.kind === 'empty') return null;
  const t = (raw ?? '').trim();
  return t === '' ? null : t;
}

/**
 * 場地管理頁的電話那一行。看不懂的舊值（20261204000003 之前存的）標出來：場地頁不會顯示「打電話」，
 * 要管理員去改。沒有電話回 null（不顯示這一行）。
 */
export function contactPhoneManageLine(stored: string | null | undefined): { text: string; warn: boolean } | null {
  const r = parseContactPhone(stored);
  if (r.kind === 'empty') return null;
  if (r.kind === 'ok') return { text: `電話：${r.phone.text}`, warn: false };
  return {
    text: `電話：${(stored ?? '').trim()}（看不懂，場地頁不會顯示「打電話」：請按「修改基本資料」改好或清空）`,
    warn: true,
  };
}
