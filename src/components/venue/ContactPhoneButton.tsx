/**
 * 場地頁「地點與聯絡」卡片的「打電話」：管理或主辦單位的電話（APP_SPEC §4.4、DESIGN §5.12；ADR-0014 補充十六）。
 * 底部行動列的「電話」（VenueActionBar）是同一支電話、同一套文字（src/lib/venueActions.ts）。
 * - 只有看得懂的電話才顯示（dialablePhone）：20261204000003 之前存的舊值可能是「請洽管理室」這種文字，
 *   寧可沒有按鈕，也不要一個撥不出去或撥錯的按鈕（管理頁會標出來讓管理員改）。沒有電話的場地改列
 *   可以先問的機關（AskFirstContact）。
 * - 按下先記 outbound_click（contact_phone，北極星；ADR-0008），再開 tel:（打不開也算意圖，同其他外部按鈕）；
 *   送出的統計只有場地 id 與按鈕種類，沒有電話號碼。
 */
import { DialButton } from '@/components/venue/DialButton';
import { dialablePhone } from '@/lib/contactPhone';
import { trackOutboundClick } from '@/services/analytics';

interface Props {
  venueId: string;
  /** 存在資料庫的電話（VenueDetail.contactPhone）；沒有或看不懂就不顯示 */
  phone: string | null;
}

export function ContactPhoneButton({ venueId, phone }: Props) {
  const dial = dialablePhone(phone);
  if (!dial) return null;
  return (
    <DialButton
      phone={dial}
      label={`打電話 ${dial.number}`}
      accessibilityHint={dial.ext ? `撥給管理或主辦單位，接通後請轉分機 ${dial.ext}` : '撥給管理或主辦單位'}
      onDial={() => trackOutboundClick(venueId, 'contact_phone', 'venue_detail')}
    />
  );
}
