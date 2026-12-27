/**
 * 分享出去的文字（傳到 LINE、訊息、記事本）：一個場地（場地頁右上角「分享」）、一份招商清單
 * （找攤位打開「只看招商中」後的「分享招商清單」）、網頁版場地頁的連結預覽。純函式，jest：__tests__/shareText.test.ts。
 *
 * 收到的人多半沒有這個 App，看到的就只有這段字，而且常常過幾天才看到，所以：
 * - 只寫日期，不寫「明天截止」「營業中」這種隔天就不對的話；寫出是哪一天整理的。
 * - 招商一定附公告的網址（沒有報名網址就用那筆資料的來源網址），讓人自己核對。
 * - 畫面上有標的，這裡也要寫：示意資料、合法性未查證、暫停營業與已歇業、近期休市、春節還沒公告、只適用部分品項、
 *   時段的備註（「沒寫營業日，本站當作每天」這種推定，省略就變成事實）；免責逐字用攤位費與招商區塊那一句（CLAUDE.md §8）。
 * - 沒有資料的項目整行不寫：收到的人沒有「見詳情」可以點。
 * - 不寫使用者的任何資料（位置、離我多遠、收藏）。
 * - 網頁版公開以後（WEB_LIVE_URL），附上網頁連結：收到的人不用裝 App 就能看整頁。
 */
import { DEMO_SHARE_NOTICE, DISCLAIMER_FEE_RECRUITMENT, LEGAL_UNKNOWN_NOTICE } from '@/constants/attribution';
import { LEGAL_BASIS, RECRUITMENT_STATUS, SESSION_TYPES, VENUE_KINDS } from '@/constants/kinds';
import { WEB_LIVE_URL } from '@/constants/webLive';
import type { FoundVenue, RecruitmentNotice, VenueDetail } from '@/types/domain';

import { askFirst } from './askFirst';
import { closureLines } from './closures';
import { dialablePhone } from './contactPhone';
import { formatDate, formatNearDate, taipeiToday, toTaipei } from './datetime';
import { cardFeeDisplay, planHasCommission, publicFeePlans } from './fee';
import { FIND_MAX_LIMIT } from './findVenues';
import { externalMapUrls, locationRange } from './geo';
import { newYearSentence, newYearToConfirm } from './newYear';
import {
  TENDER_DOCUMENTS_NOTE,
  effectiveRecruitmentStatus,
  isRecruiting,
  recruitmentLastDay,
  tenderDocumentsNote,
  type RecruitmentTiming,
} from './recruitment';
import {
  formatSessionWhen,
  isTypeOnlySession,
  publicSessions,
  sharedSessionNote,
  sharedSessionNoteText,
} from './schedule';
import { isHttpsLink } from './venueActions';
import { venueClosureNotice } from './venueStatus';

const APP_NAME = '攤販人生';

/** 沒有資料的項目（null）略過，其餘一項一行 */
const joinLines = (lines: readonly (string | null)[]) => lines.filter((line) => line !== null).join('\n');

/** 公告網址：報名網址優先，沒有就用那筆資料的來源；只收 https:// */
function noticeUrl(applyUrl: string | null, sourceUrl: string | null | undefined): string | null {
  return [applyUrl, sourceUrl].find(isHttpsLink) ?? null;
}

/** 一筆招商幾號幾點截止（只寫日期，不寫還剩幾天）。at 用來排先後：同一天的，有寫幾點的在前 */
function deadlineOf(r: RecruitmentTiming, now: Date): { text: string; at: string } | null {
  const last = recruitmentLastDay(r, now);
  if (last === null) return null;
  const day = formatNearDate(last, taipeiToday(now));
  // 截止時刻就在最後一天才寫幾點：報名期間先結束（或剛好半夜 0 點截止）時，那個時刻是別天的
  const moment = r.deadlineAt ? toTaipei(r.deadlineAt) : null;
  return moment?.date === last
    ? { text: `${day}${moment.time} 截止`, at: `${last} ${moment.time}` }
    : { text: `${day}截止`, at: `${last} 24:00` };
}

/** 招商中的在前、快截止的在前；沒有截止日的與常態招商在後。其餘照原本的順序（sort 是穩定排序） */
function byUrgency(a: RecruitmentTiming, b: RecruitmentTiming, now: Date): number {
  const key = (r: RecruitmentTiming) =>
    `${effectiveRecruitmentStatus(r, now) === 'open' ? 0 : 1}${deadlineOf(r, now)?.at ?? '9999'}`;
  const [x, y] = [key(a), key(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

// ---------- 一個場地 ----------

export type SharedVenue = Pick<
  VenueDetail,
  | 'shortId'
  | 'name'
  | 'venueKind'
  | 'countyCode'
  | 'countyName'
  | 'districtCode'
  | 'districtName'
  | 'address'
  | 'lng'
  | 'lat'
  | 'locationAccuracyM'
  | 'status'
  | 'isDemo'
  | 'legalBasis'
  | 'description'
  | 'sessions'
  | 'closures'
  | 'feePlans'
  | 'rentMin'
  | 'rentMax'
  | 'rentUnit'
  | 'hasFeePlan'
  | 'feeGoodsLimited'
  | 'recruitments'
  | 'managerOrg'
  | 'contactPhone'
  | 'websiteUrl'
  | 'socialUrl'
  | 'source'
>;

/**
 * 每個時段一行，備註接在下一行：「早市：週二至週日 06:00–13:00」「※一樓」。備註都一樣的只寫一次（同場地頁）。
 * 過年還沒公告的場地，照平常時段去會白跑一趟：後面加一句先問管理單位。
 */
function sessionLines(venue: SharedVenue, today: string): (string | null)[] {
  const shown = publicSessions(venue.sessions, today).filter(({ session }) => !isTypeOnlySession(session));
  if (shown.length === 0) return [];
  const shared = sharedSessionNote(shown.map(({ session }) => session));
  const newYear = newYearToConfirm({ closures: venue.closures ?? [], sessions: venue.sessions }, today);
  return [
    ...shown.flatMap(({ session: s, periodText }) => [
      `${SESSION_TYPES[s.sessionType].label}：${formatSessionWhen(s, ' ')}${periodText ? `（${periodText}）` : ''}`,
      s.note && !shared ? `※${s.note}` : null,
      s.recurrence.kind === 'lunar_monthly' ? '※農曆日期請以主辦單位公告為準。' : null,
    ]),
    shared ? `※${sharedSessionNoteText(shared, shown.length)}` : null,
    newYearSentence(newYear, today),
  ];
}

/**
 * 「近期休市：2027/01/07（四）、2027/02/06（六）–02/10（三） 春節休市」（今天起 60 天，同場地頁）。
 * 說明不一樣的各寫一行，才看得出哪一句是說哪一天。
 */
function closureShareLines(venue: SharedVenue, today: string): (string | null)[] {
  // 前面已經寫「近期休市」：沒有原因的（畫面寫「休市」）只留日期
  const lines = closureLines(venue.closures ?? [], today).map(({ text, note }) => ({ day: text.replace(/ 休市$/, ''), note }));
  if (lines.length === 0) return [];
  const [{ note }] = lines;
  const groups = lines.every((l) => l.note === note) ? [{ day: lines.map((l) => l.day).join('、'), note }] : lines;
  return groups.flatMap((g) => [`近期休市：${g.day}`, g.note ? `※${g.note}` : null]);
}

/** 「攤位費：月租 NT$6,000–9,000（只適用部分品項）」：和清單卡片同一個金額；沒有金額不寫 */
function feeLine(venue: SharedVenue, today: string): string | null {
  const current = publicFeePlans(venue.feePlans, today).filter((p) => !p.upcoming);
  const fee = cardFeeDisplay({ ...venue, hasCommission: current.some(({ plan }) => planHasCommission(plan)) });
  if (fee.lines.length === 0) return null;
  const notes = [fee.goodsNote, fee.commissionNote].filter((n) => n !== null);
  return `攤位費：${fee.lines.map((l) => l.text).join('；')}${notes.length > 0 ? `（${notes.join('，')}）` : ''}`;
}

/** 「管理或主辦單位：臺北市市場處（02-2365-0797）」；沒有電話的多一行可以先問的機關（同場地頁「地點與聯絡」） */
function contactLines(venue: SharedVenue): (string | null)[] {
  const phone = dialablePhone(venue.contactPhone)?.text;
  const ask = askFirst(venue);
  return [
    venue.managerOrg ? `管理或主辦單位：${venue.managerOrg}${phone ? `（${phone}）` : ''}` : phone ? `電話：${phone}` : null,
    ask ? `可以先問：${ask.office}（${ask.phone.text}）` : null,
  ];
}

/** 「資料來源：新北市政府經濟發展局「新北市公有市場及超市清冊」」＋網址。標題已經寫了機關的不再寫一次 */
function sourceLines({ source }: SharedVenue): (string | null)[] {
  if (!source) return [];
  const { title, publisher, url } = source;
  const quoted = `「${title.replace(/「/g, '『').replace(/」/g, '』')}」`;
  return [
    `資料來源：${publisher && !title.includes(publisher) ? `${publisher}${quoted}` : title}`,
    isHttpsLink(url) ? url : null,
  ];
}

/** 現在能報名的招商，快截止的在前：「招商中：12/28（一）17:00 截止」、公開標租要先領文件的提醒、公告網址 */
function recruitingItems(venue: SharedVenue, now: Date): { text: string; note: string | null; url: string | null }[] {
  return venue.recruitments
    .filter((r) => isRecruiting(effectiveRecruitmentStatus(r, now)))
    .sort((a, b) => byUrgency(a, b, now))
    .map((r) => {
      const deadline = deadlineOf(r, now)?.text;
      const status = RECRUITMENT_STATUS[r.status].label;
      return {
        text: deadline ? `${status}：${deadline}` : status,
        note: tenderDocumentsNote(r, now),
        url: noticeUrl(r.applyUrl, r.source?.url),
      };
    });
}

/** 「地圖：網址」。點是大概位置的（沿路擺的攤集區、夜市）寫出範圍：收到的人只有這個連結，看不到場地頁的說明 */
function mapLine(venue: SharedVenue): string {
  const range = locationRange(venue.locationAccuracyM);
  const label = range ? `地圖（大概位置，攤位可能在周圍${range}內）` : '地圖';
  return `${label}：${externalMapUrls(venue.lat, venue.lng, venue.name).google}`;
}

/** 場地頁「分享」的文字。webUrl：網頁版的網址（還沒公開是 null，不附連結） */
export function venueShareText(venue: SharedVenue, now: Date, webUrl: string | null = WEB_LIVE_URL): string {
  const today = taipeiToday(now);
  const closure = venueClosureNotice(venue.status);
  // 暫停營業、已歇業：時段、攤位費、招商都是以前的，傳出去只會讓人白跑一趟
  const open = closure === null;
  const recruiting = open ? recruitingItems(venue, now) : [];
  const website = isHttpsLink(venue.websiteUrl) ? venue.websiteUrl : null;
  const social = isHttpsLink(venue.socialUrl) ? venue.socialUrl : null;
  // 每一則至少有一個能查證的網址：沒有招商公告、官網可以附時，附場地資料的來源
  const hasLink = website !== null || social !== null || recruiting.some((r) => r.url !== null);

  return joinLines([
    venue.isDemo ? DEMO_SHARE_NOTICE : null,
    `${closure ? `【${closure.label}】` : ''}${venue.name}（${venue.countyName}${venue.districtName}）`,
    webUrl && venue.shortId && !venue.isDemo ? webVenueUrl(webUrl, venue.shortId) : null,
    venue.address ? `地址：${venue.address}` : null,
    venue.description || null,
    ...(open ? [...sessionLines(venue, today), ...closureShareLines(venue, today)] : []),
    open ? feeLine(venue, today) : null,
    ...recruiting.flatMap((r) => [r.text, r.note ? `※${r.note}` : null, r.url ? `詳情：${r.url}` : null]),
    ...contactLines(venue),
    website ? `官方網站：${website}` : null,
    social ? `社群專頁：${social}` : null,
    venue.status === 'permanently_closed' ? null : mapLine(venue),
    ...(hasLink ? [] : sourceLines(venue)),
    venue.legalBasis === 'unknown' ? LEGAL_UNKNOWN_NOTICE : null,
    '',
    DISCLAIMER_FEE_RECRUITMENT,
    `（${formatDate(today)} 從「${APP_NAME}」App 分享）`,
  ]);
}

/** 網頁版一個場地的網址。結尾有斜線：GitHub Pages 上是一個資料夾，少了會多轉一次 */
export function webVenueUrl(webUrl: string, shortId: string): string {
  return `${webUrl}venue/${shortId}/`;
}

/**
 * 網頁版場地頁的連結預覽（貼到 LINE 時，標題下面的說明）：類型、招商哪天截止、攤位費、什麼時候開。
 * 預覽是前一天產生的，聊天室裡還會留更久，所以和分享文字一樣只寫日期，不寫「營業中」。
 */
export function venueLinkSummary(venue: SharedVenue, now: Date): string {
  const today = taipeiToday(now);
  const closure = venueClosureNotice(venue.status);
  const sessions = publicSessions(venue.sessions, today)
    .filter(({ session }) => !isTypeOnlySession(session))
    .map(({ session: s }) => `${SESSION_TYPES[s.sessionType].label}：${formatSessionWhen(s, ' ')}`);
  return [
    venue.isDemo ? DEMO_SHARE_NOTICE : null,
    VENUE_KINDS[venue.venueKind].label,
    ...(closure
      ? [closure.label]
      : [...recruitingItems(venue, now).map((r) => r.text), feeLine(venue, today), ...sessions]),
    venue.legalBasis === 'unknown' ? LEGAL_BASIS.unknown.label : null,
  ]
    .filter((part) => part !== null)
    .join('｜');
}

// ---------- 一份招商清單 ----------

export type SharedListVenue = Pick<
  FoundVenue,
  'id' | 'name' | 'countyCode' | 'countyName' | 'districtName' | 'legalBasis' | 'isDemo'
>;

interface ListEntry {
  heading: string;
  venues: SharedListVenue[];
  deadline: string | null;
  url: string | null;
}

/** 一座寫「水源市場（臺北市中正區）」；同一份公告好幾座寫「臺北市：環南市場（萬華區）、中山市場（中山區）」 */
function venueNames(venues: readonly SharedListVenue[]): string {
  const [first] = venues;
  const sameCounty = venues.length > 1 && venues.every((v) => v.countyCode === first.countyCode);
  const names = venues.map((v) => {
    const area = sameCounty ? v.districtName : `${v.countyName}${v.districtName}`;
    return `${v.name}（${area}${v.legalBasis === 'unknown' ? `，${LEGAL_BASIS.unknown.label}` : ''}）`;
  });
  return `${sameCounty ? `${first.countyName}：` : ''}${names.join('、')}`;
}

/**
 * 找攤位「分享招商清單」的文字。招商中的在前、快截止的在前，常態招商在後；同一份公告、同一個截止日的場地併成一筆
 * （臺北市 13 座市場是同一份常年受理公告，一座一座列會把同一個網址貼 13 次）。
 *
 * venues、notices 都是按下分享時重讀的（src/features/venues/shareList.ts）：畫面上的清單可能放了很久，已經截止的不列；
 * 一筆都不能報名時回 null，由畫面說明，不送出空的清單。
 */
export function recruitingListText(
  venues: readonly SharedListVenue[],
  notices: readonly RecruitmentNotice[],
  now: Date,
  webUrl: string | null = WEB_LIVE_URL,
): string | null {
  const order = new Map(venues.map((v, i) => [v.id, i]));
  const ready = notices
    .filter((n) => order.has(n.venueId) && isRecruiting(effectiveRecruitmentStatus(n, now)))
    .sort((a, b) => byUrgency(a, b, now) || (order.get(a.venueId) ?? 0) - (order.get(b.venueId) ?? 0));
  if (ready.length === 0) return null;

  const entries = new Map<string, ListEntry>();
  for (const n of ready) {
    const venue = venues[order.get(n.venueId) as number];
    const heading = `【${RECRUITMENT_STATUS[n.status].label}】`;
    const deadline = deadlineOf(n, now)?.text ?? null;
    const url = noticeUrl(n.applyUrl, n.sourceUrl);
    // 沒有網址的不併：看不出是不是同一份公告
    const key = [heading, deadline, url ?? n.venueId].join('\n');
    const entry = entries.get(key) ?? { heading, venues: [], deadline, url };
    if (!entry.venues.includes(venue)) entry.venues.push(venue);
    entries.set(key, entry);
  }

  const list = [...entries.values()];
  return [
    list.some((e) => e.venues.some((v) => v.isDemo)) ? DEMO_SHARE_NOTICE : null,
    joinLines([
      `正在招攤位的場地（${formatDate(taipeiToday(now))} 整理）`,
      // 清單的查詢沒有讀甄選方式，不知道哪幾筆是標租：有寫截止時間的就在最前面說一次
      list.some((e) => e.deadline !== null) ? `※${TENDER_DOCUMENTS_NOTE}` : null,
    ]),
    ...list.map((e, i) =>
      joinLines([e.heading === list[i - 1]?.heading ? null : e.heading, `・${venueNames(e.venues)}`, e.deadline, e.url]),
    ),
    venues.length >= FIND_MAX_LIMIT ? `（一次最多列 ${FIND_MAX_LIMIT} 個場地，可能還有其他的）` : null,
    webUrl ? `更多擺攤地點：${webUrl}` : null,
    `${DISCLAIMER_FEE_RECRUITMENT}\n（「${APP_NAME}」App 整理）`,
  ]
    .filter((block) => block !== null)
    .join('\n\n');
}
