/**
 * 管理表單的電話欄（新增場地、修改基本資料共用；ADR-0014 補充十六）。
 * - 撥號鍵盤；分機用 # 接在後面（iPhone 的撥號鍵盤打不出「-」與「轉」，貼上的也看得懂）。
 * - 底下即時顯示「會存成 04-2222-3333 轉 123」：存之前就看得到整理後的樣子；手機號碼另外提醒要是單位公開的電話
 *   （不擋）。看不懂的原因在第一次按送出之後才標紅，同表單其他欄位。規則在 src/lib/contactPhone.ts，說明文字在 contactPhoneAdmin.ts。
 * - 關掉自動填入：iOS 在電話欄建議的會是管理員自己的手機號碼（CLAUDE.md §8 不放個人的電話）。
 */
import { TextField } from '@/components/common/TextField';
import { CONTACT_PHONE_MAX_RAW } from '@/lib/contactPhone';
import { contactPhoneHint } from '@/lib/contactPhoneAdmin';

interface Props {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
}

export function ContactPhoneField({ value, onChange, error }: Props) {
  return (
    <TextField
      label="管理或主辦單位的電話（選填）"
      placeholder="例：04-2222-3333"
      hint={contactPhoneHint(value)}
      value={value}
      onChangeText={onChange}
      keyboardType="phone-pad"
      autoComplete="off"
      textContentType="none"
      autoCorrect={false}
      maxLength={CONTACT_PHONE_MAX_RAW + 20}
      error={error}
    />
  );
}
