/**
 * 這裡的攤位怎麼申請（場地頁「招商」最下面；APP_SPEC §4.4、ADR-0014 補充二十八、二十九、三十九）。
 * 純函式，jest：__tests__/stallApplication.test.ts。規定與出處：公有市場在 src/constants/stallApplication.ts，
 * 攤販集中區與合法夜市在 src/constants/zoneStallGuides.ts。
 *
 * 只給查不到正在招攤的場地：有「招商中」「常態招商」的，那一筆自己就寫了資格、文件和截止時間，
 * 再列一次整個縣市的規定，兩邊說得不完全一樣時會不知道要聽哪一個。
 */
import {
  CITY_STALL_GUIDES,
  OPERATOR_RUN_CHECKED_ON,
  OPERATOR_RUN_MARKETS,
  RETAIL_MARKET_ACT,
  STALL_GUIDE_CHECKED_ON,
  type StallGuideLine,
  type StallGuideLink,
} from '@/constants/stallApplication';
import {
  KAOHSIUNG_OFF_ROAD_GUIDE,
  ZONE_GUIDE_CHECKED_ON,
  ZONE_STALL_GUIDES,
  ZONES_WITH_OWN_RULES,
} from '@/constants/zoneStallGuides';
import type { VenueDetail } from '@/types/domain';

import { localOfficeFor } from './askFirst';
import { formatTaipeiDate } from './datetime';
import { effectiveRecruitmentStatus, isRecruiting } from './recruitment';
import { closedStatusOf } from './venueStatus';

export type StallGuideVenue = Pick<
  VenueDetail,
  | 'name'
  | 'address'
  | 'venueKind'
  | 'legalBasis'
  | 'status'
  | 'countyCode'
  | 'countyName'
  | 'districtCode'
  | 'districtName'
  | 'managerOrg'
  | 'recruitments'
>;

export interface StallGuide {
  title: string;
  /** 一定要先看到的：空攤什麼時候公告、誰可以申請、要問誰 */
  lines: readonly StallGuideLine[];
  /** 展開才看得到的：怎麼申請、要準備什麼、怎麼決定、拿到攤位以後、頂讓要注意什麼。規定很短的縣市沒有（空的） */
  steps: readonly StallGuideLine[];
  links: readonly StallGuideLink[];
  /** 依據哪些規定、哪一天查的 */
  note: string;
}

/**
 * 不列的情況：
 * - 暫停營業、已歇業：現在不收攤商。
 * - 正在招攤（實際狀態，過了截止時間就算截止）。
 * - 民有市場、私人場地、活動、合法性未查證：攤位由經營的人決定，沒有哪一套規定可以套，套錯會害人白跑。
 */
export function stallGuide(venue: StallGuideVenue, now: Date): StallGuide | null {
  if (closedStatusOf(venue.status)) return null;
  if (venue.recruitments.some((r) => isRecruiting(effectiveRecruitmentStatus(r, now)))) return null;
  switch (venue.legalBasis) {
    case 'public_market':
      // 類型也要是公有市場：建國假日花市的合法性標公有市場，但它是市集，不照零售市場管理條例配攤
      return venue.venueKind === 'public_market' ? publicMarketGuide(venue) : null;
    case 'vendor_zone':
      return zoneGuide(venue, '攤販集中區的攤位怎麼申請');
    case 'licensed_night_market':
      return zoneGuide(venue, '夜市的攤位怎麼申請');
    default:
      return null;
  }
}

function publicMarketGuide(venue: StallGuideVenue): StallGuide {
  const city = CITY_STALL_GUIDES[venue.countyCode];
  // 縣的公有市場歸鄉鎮市公所管（條例第 4 條），所以不能一律寫「縣政府」
  const office = venue.managerOrg ?? localOfficeFor(venue)?.name ?? '管理這座市場的機關';

  const operatorRun = OPERATOR_RUN_MARKETS[venue.countyCode];
  if (operatorRun?.names.includes(venue.name)) return operatorRunGuide(office, operatorRun.basis);

  const steps: StallGuideLine[] = [{ label: '怎麼申請', text: city?.how ?? `向${office}填申請書。` }];
  if (city?.bring) steps.push({ label: '要準備', text: city.bring });
  // 有好幾種申請方式的（臺北）：怎麼決定寫在各自那一行，再套條例的優先順序會互相打架
  if (!city?.ways) {
    steps.push({
      label: '怎麼決定',
      text: city?.pick ?? '原本的使用人、政府安置的人、有攤販營業許可的人優先，再公開招攬其他人。',
    });
  }
  if (city?.fee) steps.push({ label: '使用費', text: city.fee });
  if (city?.discount) steps.push({ label: '優惠', text: city.discount });
  if (city?.grant) steps.push({ label: '補助', text: city.grant });
  steps.push(
    {
      label: '拿到以後',
      text: '簽約後 1 個月內加入市場的自治組織，才能開始營業。要自己經營，不能轉租或分租。一次最長 4 年。',
    },
    // 新手常遇到有人說要把攤位頂讓給他：沒有先經核准就付錢，攤位會被收回（條例第 10、23 條），所以寫成先問、不要先付錢
    {
      label: '頂讓攤位',
      text:
        `有人要把攤位頂讓給你，先問${office}能不能轉讓，不要先付錢。` +
        '原本的攤商用滿 2 年才能申請，核准了才算數；私下轉讓、轉租，限期不改就會收回攤位。',
    },
  );
  if (city?.transfer) steps.push({ label: '接手的人', text: city.transfer });

  return {
    title: '公有市場的攤位怎麼申請',
    lines: [
      { label: '空攤公告', text: city?.announce ?? `哪裡有空攤、什麼時候受理，要問${office}。` },
      ...(city?.ways ?? [
        { label: '申請資格', text: city?.who ?? `已成年、設籍${venue.countyName}；一戶一攤為原則。` },
      ]),
    ],
    steps,
    links: city?.links ?? [{ label: `看${RETAIL_MARKET_ACT.name}`, url: RETAIL_MARKET_ACT.url }],
    note:
      `依據：${city ? `${city.agency}的網站、` : ''}${RETAIL_MARKET_ACT.name}` +
      `（${formatTaipeiDate(STALL_GUIDE_CHECKED_ON)} 查）。規定和日期會變，以公告為準。` +
      '整座出租或委託民間經營的市場，攤位要問經營的廠商。',
  };
}

/**
 * 攤位區整個交給公司經營的市場：只寫跟誰租、先問誰。
 * 市府的空攤公告、設籍資格、申請步驟、頂讓規定都不列，那些是管市府自己出租的攤位。
 */
function operatorRunGuide(office: string, basis: string): StallGuide {
  return {
    title: '這座市場的攤位跟誰租',
    lines: [
      { label: '跟誰租', text: '市府把攤位區整個交給民間公司經營，攤位要跟那家公司談，不是向市府申請。' },
      { label: '先問誰', text: `現在是哪一家公司、還有沒有攤位，先問${office}。` },
    ],
    steps: [],
    links: [],
    note:
      `依據：${basis}（${formatTaipeiDate(OPERATOR_RUN_CHECKED_ON)} 查）。` +
      '經營的公司會換，契約到期後也可能改由市府自己管。',
  };
}

/** 高雄市政府名冊的地址會註明「(道路外)」 */
const OFF_ROAD_RE = /[(（]道路外[)）]/;

/** 縣市沒有寫攤販規定的、自己有一套管理辦法的，都不列 */
function zoneGuide(venue: StallGuideVenue, title: string): StallGuide | null {
  if (ZONES_WITH_OWN_RULES.includes(venue.name)) return null;
  const offRoad = venue.countyCode === '64000' && OFF_ROAD_RE.test(venue.address ?? '');
  const guide = offRoad ? KAOHSIUNG_OFF_ROAD_GUIDE : ZONE_STALL_GUIDES[venue.countyCode];
  if (!guide) return null;
  return {
    title,
    lines: guide.lines(venue.managerOrg),
    steps: guide.steps,
    links: guide.links,
    note: `依據：${guide.basis}（${formatTaipeiDate(ZONE_GUIDE_CHECKED_ON)} 查）。規定會變，以主管機關的公告為準。`,
  };
}
