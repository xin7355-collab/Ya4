/**
 * 管理模式「別名與簡介」（路由 /manage/[id]/about）：表單、檢查規則、送出內容、預覽、提醒、回傳解析與成功畫面的說明（純函式）。
 *
 * 規則與伺服器 admin_update_venue_about（migration 20261204000007）相同，先在手機上擋下，讓創辦人當場看到哪裡要改；
 * 伺服器仍會再檢查一次（App 的檢查只是方便，不是安全邊界）。
 * - 別名一行一個；逗號、頓號、分號（, 、 ; ； ，）也當成分隔（與 CSV 匯入相同）：從公告或試算表複製的
 *   「逢甲商圈、逢甲夜市」會拆成兩個。伺服器不收含這些符號的別名（匯入用它們切別名，匯出再匯入會被切開），
 *   在這裡先拆開就不會被擋；別名欄底下的預覽「會存成 N 個別名」讓人看到拆完的結果。
 * - 整理方式同伺服器 private.clean_alias_list：去頭尾空白（含全形空白）、空的不算、一模一樣的只留第一個、順序照打的；
 *   一行裡的控制字元（從 PDF、Word 複製常帶 tab）先換成空白。
 * - 簡介可以分段：換行保留（\r\n、Unicode 行分隔字元統一成 \n），其他控制字元換成空白，去頭尾空白；
 *   空白＝沒有簡介（送 null）。
 * - 不算重新確認（APP_SPEC §5.3）：來源、可信度、確認時間都不動，所以表單沒有「怎麼確認的」。
 * - 「內容有沒有改」跟打開表單時的內容比，與伺服器相同（舊資料頭尾的空白、空的與重複的別名不算差別；
 *   別名換順序算有改）：沒改就先擋，不送出去才被伺服器退回。
 * - 簡介裡有電話號碼、LINE 或網址：提醒（不擋送出）。管理單位的電話與網站有自己的欄位（場地頁會變成按鈕），
 *   個人攤商的電話、LINE 不能放（CLAUDE.md §8）。
 */
import { charCount } from '@/lib/adminVenue';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import { toHalfWidth } from '@/lib/halfWidth';
import { LINE_BREAK_RE, controlsToSpace } from '@/lib/recruitmentInput';
import type { VenueDetail, VenueStatus, VerificationLevel } from '@/types/domain';

/** 與伺服器 admin_update_venue_about 相同的上限 */
export const ABOUT_LIMITS = { aliases: 20, alias: 100, description: 1000 } as const;

export interface VenueAboutForm {
  /** 使用者打的字（一行一個；送出前才整理） */
  aliases: string;
  description: string;
}

/** 表單用到的場地欄位（打開表單那一刻的快照） */
export type AboutVenue = Pick<VenueDetail, 'id' | 'version' | 'aliases' | 'description'>;

export type VenueAboutErrors = Partial<Record<'aliases' | 'description' | 'content', string>>;

export interface UpdateVenueAboutRequest {
  venueId: string;
  /** 打開表單時的版本號：別人在這之間改過（或剛才斷線前其實已經改好）→ PT409 */
  version: number;
  /** 整理好的別名（沒有就是空陣列；伺服器不收 null，免得少送一個參數就把別名清光） */
  aliases: string[];
  /** 整理好的簡介（沒有就是 null） */
  description: string | null;
}

export type VenueAboutValidation =
  | { ok: true; request: UpdateVenueAboutRequest }
  | { ok: false; errors: VenueAboutErrors };

// 與 CSV 匯入（importVenueCsv.ts 的 ALIAS_SPLIT_RE）、伺服器擋下的符號相同
const ALIAS_SEPARATOR_RE = /[,、;；，]/;

/** 伺服器 private.clean_alias_list 的 App 版：去頭尾空白、拿掉空的、一模一樣的只留第一個（不拆開、順序照原本） */
export function cleanAliasList(aliases: readonly string[]): string[] {
  return [...new Set(aliases.map((a) => a.trim()).filter((a) => a !== ''))];
}

/** 別名欄 → 要送出的別名：換行與 , 、 ; ； ， 都是分隔；控制字元換成空白後整理 */
export function splitAliasInput(raw: string): string[] {
  const parts = raw.split(LINE_BREAK_RE).flatMap((line) => line.split(ALIAS_SEPARATOR_RE));
  return cleanAliasList(parts.map(controlsToSpace));
}

/** 簡介欄 → 要送出的簡介：換行統一成 \n、其他控制字元換成空白、去頭尾空白；空白＝沒有（null） */
export function normalizeDescription(raw: string): string | null {
  const text = raw.split(LINE_BREAK_RE).map(controlsToSpace).join('\n').trim();
  return text === '' ? null : text;
}

/** 打開表單時帶入：別名一行一個（整理過：舊資料頭尾的空白、空的與重複的不帶進來）、簡介原樣 */
export function venueToAboutForm(v: Pick<AboutVenue, 'aliases' | 'description'>): VenueAboutForm {
  return { aliases: cleanAliasList(v.aliases).join('\n'), description: v.description ?? '' };
}

/** 錯誤訊息裡引用太長的別名：只放前 8 個字，找得到是哪一個就好 */
function headOf(s: string): string {
  const chars = Array.from(s);
  return chars.length > 8 ? `${chars.slice(0, 8).join('')}…` : s;
}

function isSameAbout(opened: AboutVenue, aliases: readonly string[], description: string | null): boolean {
  const before = cleanAliasList(opened.aliases);
  return (
    before.length === aliases.length &&
    before.every((a, i) => a === aliases[i]) &&
    normalizeDescription(opened.description ?? '') === description
  );
}

export function validateVenueAbout(opened: AboutVenue, form: VenueAboutForm): VenueAboutValidation {
  const aliases = splitAliasInput(form.aliases);
  const description = normalizeDescription(form.description);
  const errors: VenueAboutErrors = {};

  const aliasProblems: string[] = [];
  if (aliases.length > ABOUT_LIMITS.aliases) {
    aliasProblems.push(`別名最多 ${ABOUT_LIMITS.aliases} 個（現在 ${aliases.length} 個）`);
  }
  const tooLong = aliases.find((a) => charCount(a) > ABOUT_LIMITS.alias);
  if (tooLong !== undefined) {
    aliasProblems.push(`每個別名最多 ${ABOUT_LIMITS.alias} 字（「${headOf(tooLong)}」有 ${charCount(tooLong)} 字）`);
  }
  if (aliasProblems.length > 0) errors.aliases = aliasProblems.join('；');

  const descriptionLength = description === null ? 0 : charCount(description);
  if (descriptionLength > ABOUT_LIMITS.description) {
    errors.description = `簡介最多 ${ABOUT_LIMITS.description} 字（現在 ${descriptionLength} 字）`;
  }
  // 欄位都對了才看「有沒有改」：先修好標紅色的欄位，不同時跳兩種錯
  if (!errors.aliases && !errors.description && isSameAbout(opened, aliases, description)) {
    errors.content = '內容和原本一樣，沒有要改的地方。';
  }
  if (errors.aliases || errors.description || errors.content) return { ok: false, errors };
  return { ok: true, request: { venueId: opened.id, version: opened.version, aliases, description } };
}

/** 標紅色的欄位有幾個（不含「內容和原本一樣」） */
export function countAboutFieldErrors(errors: VenueAboutErrors): number {
  return (errors.aliases ? 1 : 0) + (errors.description ? 1 : 0);
}

/** 別名欄底下的預覽：拆開、整理之後會存成什麼（讓人確認逗號、頓號有沒有拆對） */
export function aliasPreview(raw: string): string {
  const aliases = splitAliasInput(raw);
  return aliases.length === 0
    ? '不放別名：攤販要打場地名稱才搜尋得到。'
    : `會存成 ${aliases.length} 個別名：${aliases.join('、')}`;
}

/** 簡介欄底下的字數（整理後、送出去的字數；與伺服器的上限比） */
export function descriptionCountText(raw: string): string {
  const description = normalizeDescription(raw);
  return `${description === null ? 0 : charCount(description)}／${ABOUT_LIMITS.description} 字`;
}

// 電話號碼：市話（04-2222-3333、(04)2222-3333）與手機（0912-345-678、0912345678）；先轉半形再比
const PHONE_RE = /0\d{1,3}[-\s)）]{0,2}\d{3,4}[-\s]?\d{3,4}/;
const LINE_RE = /\bline\b/i;
const URL_RE = /https?:\/\/|www\./i;

/** 送出前的提醒（不擋送出）：簡介裡有電話號碼、LINE 或網址 */
export function aboutWarnings(form: Pick<VenueAboutForm, 'description'>): string[] {
  const text = toHalfWidth(form.description);
  const warnings: string[] = [];
  if (PHONE_RE.test(text) || LINE_RE.test(text)) {
    warnings.push(
      '簡介裡有電話號碼或 LINE：管理單位的電話請填在「修改基本資料」的電話欄（場地頁會變成可以直接撥打的按鈕）；個人攤商的電話、LINE 不能放。',
    );
  }
  if (URL_RE.test(text)) {
    warnings.push('簡介裡有網址：場地頁的簡介不會變成可以點的連結；官方網站、社群專頁請填在「修改基本資料」。');
  }
  return warnings;
}

/** admin_update_venue_about 的回傳（成功畫面顯示伺服器實際存下來的內容） */
export interface UpdatedVenueAbout {
  id: string;
  shortId: string | null;
  version: number;
  name: string;
  aliases: string[];
  description: string | null;
  status: VenueStatus;
  verificationLevel: VerificationLevel;
  /** 原本的確認時間（不算重新確認）；匯入後沒確認過的舊資料是 null */
  verifiedAt: string | null;
}

export class UpdatedVenueAboutFormatError extends Error {
  constructor() {
    super('修改別名與簡介的回傳格式不對');
    this.name = 'UpdatedVenueAboutFormatError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LEVELS: Readonly<Record<VerificationLevel, true>> = {
  official_confirmed: true,
  staff_verified: true,
  community_reported: true,
  unverified: true,
};
const isKey = <T extends string>(set: Readonly<Record<T, unknown>>, v: unknown): v is T =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(set, v);
/** null → null；字串 → 字串；其他（含沒有這個鍵）→ undefined（格式錯） */
const optText = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined);
const isVersion = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1;
const isAliasList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((a) => typeof a === 'string' && a.trim() !== '');

export function parseUpdatedVenueAbout(raw: unknown): UpdatedVenueAbout {
  if (!raw || typeof raw !== 'object') throw new UpdatedVenueAboutFormatError();
  const r = raw as Record<string, unknown>;
  const shortId = optText(r.short_id);
  const description = optText(r.description);
  const verifiedAt = optText(r.verified_at);
  if (
    typeof r.id !== 'string' ||
    !UUID_RE.test(r.id) ||
    shortId === undefined ||
    !isVersion(r.version) ||
    typeof r.name !== 'string' ||
    r.name.length === 0 ||
    !isAliasList(r.aliases) ||
    description === undefined ||
    description === '' ||
    !isKey(VENUE_STATUS_LABELS, r.status) ||
    !isKey(LEVELS, r.verification_level) ||
    verifiedAt === undefined ||
    verifiedAt === ''
  ) {
    throw new UpdatedVenueAboutFormatError();
  }
  return {
    id: r.id,
    shortId,
    version: r.version,
    name: r.name,
    aliases: r.aliases,
    description,
    status: r.status,
    verificationLevel: r.verification_level,
    verifiedAt,
  };
}

/** 成功畫面的說明：存了什麼、大家看不看得到（搜尋只找已發佈的場地，search_venues） */
export function updatedAboutOutcomeLines(v: Pick<UpdatedVenueAbout, 'aliases' | 'description' | 'status'>): string[] {
  const lines = [
    v.aliases.length > 0 ? `別名 ${v.aliases.length} 個：${v.aliases.join('、')}` : '沒有別名。',
    v.description ? `簡介 ${charCount(v.description)} 字（在下面）。` : '沒有簡介。',
  ];
  if (v.status === 'published') {
    lines.push('搜尋馬上用新的別名找得到這個場地，場地頁顯示新的簡介。');
  } else if (v.status === 'draft') {
    lines.push('這個場地還是草稿，只有管理員看得到；發佈之後攤販才搜尋得到、看得到簡介。');
  } else {
    lines.push(`這個場地目前是「${VENUE_STATUS_LABELS[v.status]}」：場地頁會顯示新的簡介；搜尋只找已發佈的場地，用別名也一樣。`);
  }
  return lines;
}
