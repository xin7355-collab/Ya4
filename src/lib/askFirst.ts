/**
 * 場地沒有電話時，可以先問誰（場地頁「地點與聯絡」；APP_SPEC §4.4、ADR-0014 補充二十六）。
 * 純函式，jest：__tests__/askFirst.test.ts。機關名單與出處在 src/constants/localOffices.ts。
 *
 * 為什麼要有：公開場地一半以上查不到電話（多半連管理單位都查不到），場地頁只剩「擺攤前請向主管機關確認」這句，
 * 攤販不知道要打給誰。只列「可以先問的機關」，不說它就是管理單位：民有市場、攤販集中區的經營者常常是別人，
 * 說滿了會害人找錯單位、以為政府准了。
 */
import { ASK_FIRST_CHECKED_ON, CITY_MARKET_OFFICES, COUNTY_SWITCHBOARDS, TOWN_OFFICE_PHONES } from '@/constants/localOffices';
import type { VenueDetail } from '@/types/domain';

import { dialablePhone, type ContactPhone } from './contactPhone';
import { formatTaipeiDate } from './datetime';

export type AskFirstVenue = Pick<
  VenueDetail,
  'contactPhone' | 'managerOrg' | 'isDemo' | 'status' | 'countyCode' | 'countyName' | 'districtCode' | 'districtName'
>;

export interface AskFirst {
  /** 為什麼列這個機關、打去問什麼 */
  intro: string;
  /** 機關全名 */
  office: string;
  phone: ContactPhone;
  /** 電話的出處與哪一天查到的 */
  note: string;
}

const TOWN_PHONES: ReadonlyMap<string, string> = new Map(TOWN_OFFICE_PHONES.flatMap((g) => Object.entries(g.phones)));

/** 市的市場主管單位 → 場地所在的鄉鎮市公所 → 縣政府總機；都沒有就是 null（不放沒有把握的號碼） */
export function localOfficeFor(
  place: Pick<AskFirstVenue, 'countyCode' | 'countyName' | 'districtCode' | 'districtName'>,
): { name: string; phone: string } | null {
  const city = CITY_MARKET_OFFICES[place.countyCode];
  if (city) return city;
  const town = TOWN_PHONES.get(place.districtCode);
  if (town) return { name: `${place.countyName}${place.districtName}公所`, phone: town };
  return COUNTY_SWITCHBOARDS[place.countyCode] ?? null;
}

/**
 * 不列的情況：
 * - 有撥得出去的電話：直接打給管理單位就好，再列一支會不知道該打哪一支。
 * - 示意資料：場地是假的，旁邊放真的機關電話會有人打去問不存在的市場。
 * - 已歇業：不能去擺攤了，打去問只會白打。暫停營業照列（要問什麼時候恢復）。
 */
export function askFirst(venue: AskFirstVenue): AskFirst | null {
  if (venue.isDemo || venue.status === 'permanently_closed' || dialablePhone(venue.contactPhone)) return null;
  const office = localOfficeFor(venue);
  const phone = office && dialablePhone(office.phone);
  if (!office || !phone) return null;
  return {
    intro: venue.managerOrg
      ? '還沒查到這個場地的電話。可以先打給下面的機關，問要找誰、怎麼申請擺攤。'
      : '還沒查到這裡歸誰管。可以先打給下面的機關，問管理單位是誰、能不能擺攤。',
    office: office.name,
    phone,
    note: `電話取自政府公開資料（${formatTaipeiDate(ASK_FIRST_CHECKED_ON)} 查）。`,
  };
}
