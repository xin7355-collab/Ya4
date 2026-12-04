/**
 * 場地頁底部固定行動列（APP_SPEC §4.4 第 10 項、DESIGN §5.12）要放哪些按鈕。純函式，jest：__tests__/venueActions.test.ts。
 *
 * 行動列是攤販看完資料、決定要去之後最常按的幾個動作（北極星「可行動點擊」，ADR-0008）：導航｜電話｜報名／官網｜收藏。
 * 頁面內容（「地點與聯絡」卡片、招商模組）照樣有完整的按鈕與說明；行動列只是捲到哪裡都按得到的捷徑，所以寧缺勿錯：
 * - 沒有資料的按鈕不放（不放灰掉的按鈕，讓人以為壞了）。
 * - 電話：只放撥得出去的（dialablePhone；看不懂的舊值不放）。分機寫在無障礙名稱，按下時行動列上方也會提示。
 * - 「報名／官網」一格：目前能報名（實際狀態招商中或常態招商，與清單卡片同一條規則）、報名網址是 https:// 才放「報名」；
 *   否則放「官網」，再沒有放「社群」（很多市集只有粉絲專頁）。
 * - 暫停營業：不放「報名」（招商可能已經不適用；頁面的招商模組有提醒，行動列放不下提醒），改放官網／社群，
 *   讓人去看恢復營業的公告。
 * - 已歇業：「導航」「報名」都不放（已經不能來擺攤）；電話、官網留著（可以問搬到哪裡、看公告）。
 * - 導航：iOS 開 Apple 地圖（iPhone 內建），其他平台開 Google 地圖（APP_SPEC §4.4「導航連結」）。
 *   兩種都想要的人，在「地點與聯絡」卡片裡選。網址與卡片相同（externalMapUrls），目的地是場地座標，不送使用者位置。
 */
import type { OutboundTarget } from '@/lib/analyticsEvents';
import { dialablePhone, type ContactPhone } from '@/lib/contactPhone';
import { externalMapUrls } from '@/lib/geo';
import { effectiveRecruitmentStatus, isRecruiting } from '@/lib/recruitment';
import type { Recruitment, VenueDetail } from '@/types/domain';

/** 行動列需要的場地欄位（VenueDetail 的一部分，測試不必組整個場地） */
export type VenueActionInput = Pick<
  VenueDetail,
  'name' | 'lat' | 'lng' | 'status' | 'contactPhone' | 'websiteUrl' | 'socialUrl'
> & {
  recruitments: readonly Pick<Recruitment, 'id' | 'status' | 'applyUrl' | 'deadlineAt' | 'applyUntil'>[];
};

export interface NavigateAction {
  url: string;
  target: Extract<OutboundTarget, 'navigate_apple' | 'navigate_google'>;
  /** 會開哪個地圖（無障礙提示用） */
  app: 'Apple 地圖' | 'Google 地圖';
}

export interface LinkAction {
  kind: 'apply' | 'website' | 'social';
  /** 按鈕上的字（與頁面裡的「前往報名頁面」「官方網站」「社群專頁」不同字，螢幕閱讀器與測試才分得出是哪一顆） */
  label: '報名' | '官網' | '社群';
  url: string;
  target: Extract<OutboundTarget, 'apply_url' | 'website' | 'social'>;
}

export interface VenueActionBarModel {
  navigate: NavigateAction | null;
  call: ContactPhone | null;
  link: LinkAction | null;
}

/**
 * 只開 https:// 連結（CLAUDE.md §6）。資料表與管理 RPC 已經擋過，這裡是畫面上的最後一道：
 * 萬一有舊資料或別的寫入路徑漏了，寧可不顯示按鈕，也不開 http:、javascript: 這類網址。
 */
export function isHttpsLink(url: string | null | undefined): url is string {
  return typeof url === 'string' && /^https:\/\//i.test(url);
}

/**
 * 行動列「報名」要開哪一筆招商：目前能報名且有 https:// 報名網址的；招商中（有截止日、比較急）排在常態招商前面，
 * 同一種狀態取 id 最小的（資料庫讀回來的順序不固定，不讓按鈕每次重新整理開到不同頁）。都沒有回 null。
 */
export function applyRecruitment<R extends VenueActionInput['recruitments'][number]>(
  recruitments: readonly R[],
  now: Date = new Date(),
): R | null {
  let best: R | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const r of recruitments) {
    const status = effectiveRecruitmentStatus(r, now);
    if (!isRecruiting(status) || !isHttpsLink(r.applyUrl)) continue;
    const rank = status === 'open' ? 0 : 1;
    if (rank < bestRank || (rank === bestRank && best !== null && r.id < best.id)) {
      best = r;
      bestRank = rank;
    }
  }
  return best;
}

/** 導航開哪個地圖：iOS 開 Apple 地圖，其他（Android、網頁）開 Google 地圖 */
export function navigateAction(venue: Pick<VenueActionInput, 'lat' | 'lng' | 'name'>, platform: string): NavigateAction | null {
  if (!Number.isFinite(venue.lat) || !Number.isFinite(venue.lng)) return null;
  const urls = externalMapUrls(venue.lat, venue.lng, venue.name);
  return platform === 'ios'
    ? { url: urls.apple, target: 'navigate_apple', app: 'Apple 地圖' }
    : { url: urls.google, target: 'navigate_google', app: 'Google 地圖' };
}

/**
 * 行動列的內容。收藏一定有，不在這裡。
 * @param platform Platform.OS（'ios'、'android'、'web'…）
 * @param now 判斷招商是否已截止（台灣時間，與招商模組同一條規則）
 */
export function venueActionBar(venue: VenueActionInput, platform: string, now: Date = new Date()): VenueActionBarModel {
  const closed = venue.status === 'permanently_closed';
  const paused = venue.status === 'temporarily_closed';

  let link: LinkAction | null = null;
  const apply = closed || paused ? null : applyRecruitment(venue.recruitments, now);
  if (apply) link = { kind: 'apply', label: '報名', url: apply.applyUrl as string, target: 'apply_url' };
  else if (isHttpsLink(venue.websiteUrl)) link = { kind: 'website', label: '官網', url: venue.websiteUrl, target: 'website' };
  else if (isHttpsLink(venue.socialUrl)) link = { kind: 'social', label: '社群', url: venue.socialUrl, target: 'social' };

  return {
    navigate: closed ? null : navigateAction(venue, platform),
    call: dialablePhone(venue.contactPhone),
    link,
  };
}

/** 電話按鈕的無障礙名稱：開頭是畫面上的字「電話」，接號碼；有分機一起念（撥號網址放不進分機） */
export function callAccessibilityLabel(phone: ContactPhone): string {
  return phone.ext ? `電話 ${phone.number}，接通後轉分機 ${phone.ext}` : `電話 ${phone.number}`;
}

/** 撥號時行動列上方的提示：有分機才需要（iOS 跳出「撥打」確認時就看得到） */
export function dialExtensionHint(phone: ContactPhone): string | null {
  return phone.ext ? `接通後請轉分機 ${phone.ext}` : null;
}

/** 開不了撥號（iPad、電腦）時的說明：給完整號碼（含分機），可以長按複製 */
export function dialFailedMessage(phone: ContactPhone): string {
  return `這支裝置不能直接撥號，請用手機撥 ${phone.text}。`;
}
