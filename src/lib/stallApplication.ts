/**
 * 公有市場的攤位怎麼申請（場地頁「招商」最下面；APP_SPEC §4.4、ADR-0014 補充二十八）。
 * 純函式，jest：__tests__/stallApplication.test.ts。各縣市的規定與出處在 src/constants/stallApplication.ts。
 *
 * 只給查不到正在招攤的公有市場：有「招商中」「常態招商」的，那一筆自己就寫了資格、文件和截止時間，
 * 再列一次整個縣市的規定，兩邊說得不完全一樣時會不知道要聽哪一個。
 */
import {
  CITY_STALL_GUIDES,
  RETAIL_MARKET_ACT,
  STALL_GUIDE_CHECKED_ON,
  type StallGuideLine,
  type StallGuideLink,
} from '@/constants/stallApplication';
import type { VenueDetail } from '@/types/domain';

import { localOfficeFor } from './askFirst';
import { formatTaipeiDate } from './datetime';
import { effectiveRecruitmentStatus, isRecruiting } from './recruitment';
import { closedStatusOf } from './venueStatus';

export type StallGuideVenue = Pick<
  VenueDetail,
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
  /** 一定要先看到的：空攤什麼時候公告、誰可以申請 */
  lines: StallGuideLine[];
  /** 展開才看得到的：怎麼申請、要準備什麼、怎麼決定、拿到攤位以後 */
  steps: StallGuideLine[];
  links: readonly StallGuideLink[];
  /** 依據哪些規定、哪一天查的 */
  note: string;
}

/**
 * 不列的情況：
 * - 不是公有市場：民有市場、攤販集中區、夜市的攤位不是向主管機關申請，套這份規定會害人白跑。
 *   類型與合法性都要是公有市場——建國假日花市的合法性標公有市場，但它是市集，不照零售市場管理條例配攤。
 * - 暫停營業、已歇業：現在不收攤商。
 * - 正在招攤（實際狀態，過了截止時間就算截止）。
 */
export function stallGuide(venue: StallGuideVenue, now: Date): StallGuide | null {
  if (venue.venueKind !== 'public_market' || venue.legalBasis !== 'public_market') return null;
  if (closedStatusOf(venue.status)) return null;
  if (venue.recruitments.some((r) => isRecruiting(effectiveRecruitmentStatus(r, now)))) return null;

  const city = CITY_STALL_GUIDES[venue.countyCode];
  // 縣的公有市場歸鄉鎮市公所管（條例第 4 條），所以不能一律寫「縣政府」
  const office = venue.managerOrg ?? localOfficeFor(venue)?.name ?? '管理這座市場的機關';

  const steps: StallGuideLine[] = [{ label: '怎麼申請', text: city?.how ?? `向${office}填申請書。` }];
  if (city?.bring) steps.push({ label: '要準備', text: city.bring });
  // 有好幾種申請方式的（臺北）：怎麼決定寫在各自那一行，再套條例的優先順序會互相打架
  if (!city?.ways) {
    steps.push({
      label: '怎麼決定',
      text: city?.pick ?? '原本的使用人、政府安置的人、有攤販營業許可的人優先，再公開招攬其他人。',
    });
  }
  if (city?.discount) steps.push({ label: '優惠', text: city.discount });
  steps.push({
    label: '拿到以後',
    text:
      '簽約後 1 個月內加入市場的自治組織，才能開始營業。要自己經營，不能轉租或分租；滿 2 年才能轉讓，而且要申請。' +
      '一次最長 4 年。',
  });

  return {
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
