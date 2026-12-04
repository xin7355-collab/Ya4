/**
 * 「修改基本資料」表單（只負責顯示與輸入；檢查規則在 src/lib/adminVenueEdit.ts，送出在畫面）。
 * 先選怎麼改（VenueEditModeCard）：查證後修改＝基本資料、聯絡方式（電話、網址）、怎麼確認的三段；只改錯字＝只有
 * 名稱、地址、管理單位（TypoFixCard）。還沒選之前不顯示欄位與送出按鈕。
 * 欄位錯誤在第一次按「儲存修改」之後才顯示（打開時內容本來就和原本一樣，不先跳「沒有要改的地方」）；
 * 「已公開的場地不能改回未查證」與「只改錯字存不了的修改」立即提示，因為那是選了就會被擋的組合。
 * 位置與狀態不在這裡：位置在場地管理頁的「改位置」，發佈／改回草稿也在場地管理頁。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import type { EditVenueErrors, EditVenueField, EditVenueForm, VenueEditMode } from '@/lib/adminVenueEdit';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { ContactPhoneField } from './ContactPhoneField';
import { TypoFixCard } from './TypoFixCard';
import { VenueEditModeCard } from './VenueEditModeCard';
import { KIND_OPTIONS, LEGAL_OPTIONS } from './venueOptions';

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  /** 打開時的場地名稱（改名稱時這裡還是原本的，才知道改的是哪一個） */
  venueName: string;
  mode: VenueEditMode | null;
  onModeChange: (mode: VenueEditMode) => void;
  /** 只改錯字：看得到哪幾格、底下的說明（依打開時的場地）、把存不了的修改改回原本的 */
  typoFields: { address: boolean; managerOrg: boolean };
  typoNote: string;
  onRevertTypoConflicts: () => void;
  form: EditVenueForm;
  onChange: (patch: Partial<EditVenueForm>) => void;
  /** 檢查結果；showErrors 為 false 時只顯示合法性的錯誤 */
  errors: EditVenueErrors;
  /** 標紅色的欄位有幾個（不含「內容和原本一樣」） */
  fieldErrorCount: number;
  showErrors: boolean;
  /** 合法性選項底下的說明（依打開時的狀態） */
  legalHint: string;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function EditVenueFormView({
  venueName,
  mode,
  onModeChange,
  typoFields,
  typoNote,
  onRevertTypoConflicts,
  form,
  onChange,
  errors,
  fieldErrorCount,
  showErrors,
  legalHint,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const err = (f: EditVenueField) => (showErrors || f === 'legalBasis' ? (errors[f] ?? null) : null);
  const contentError = showErrors ? (errors.content ?? null) : null;
  // 只改錯字時的 mode 錯誤＝存不了的修改（typoConflicts）：切過來就看得到，不等按送出
  const conflictMessage = mode === 'typo' ? (errors.mode ?? null) : null;

  return (
    <View style={styles.box}>
      <VenueEditModeCard
        venueName={venueName}
        mode={mode}
        onChange={onModeChange}
        conflictMessage={conflictMessage}
        onRevertConflicts={onRevertTypoConflicts}
      />
      {mode === 'typo' ? <TypoFixCard form={form} onChange={onChange} err={err} fields={typoFields} note={typoNote} /> : null}
      {mode === 'verified' ? <VerifiedFields form={form} onChange={onChange} err={err} legalHint={legalHint} /> : null}

      {mode !== null ? (
        <>
          {contentError ? (
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {contentError}
            </AppText>
          ) : null}
          {showErrors && fieldErrorCount > 0 ? (
            <AppText variant="body" color="danger" accessibilityRole="alert">
              還有 {fieldErrorCount} 個地方要修改（標紅色的欄位）。
            </AppText>
          ) : null}
          {submitError ? (
            <Card>
              <View style={styles.box}>
                <AppText variant="body" color="danger" accessibilityRole="alert">
                  {submitError}
                </AppText>
                {submitAction}
              </View>
            </Card>
          ) : null}
          <Button label="儲存修改" icon={Check} loading={busy} disabled={busy} onPress={onSubmit} />
        </>
      ) : null}
    </View>
  );
}

interface VerifiedFieldsProps {
  form: EditVenueForm;
  onChange: (patch: Partial<EditVenueForm>) => void;
  err: (f: EditVenueField) => string | null;
  legalHint: string;
}

/** 查證後修改：基本資料、聯絡方式、怎麼確認的三段（八個欄位整份送，確認方式必選） */
function VerifiedFields({ form, onChange, err, legalHint }: VerifiedFieldsProps) {
  return (
    <>
      <Card>
        <SectionHeader title="2. 基本資料" />
        <View style={styles.box}>
          <TextField
            label="場地名稱"
            value={form.name}
            onChangeText={(name) => onChange({ name })}
            maxLength={NEW_VENUE_LIMITS.name + 20}
            returnKeyType="done"
            error={err('name')}
          />
          <ChoiceChips label="場地類型" options={KIND_OPTIONS} value={form.venueKind} onChange={(venueKind) => onChange({ venueKind })} />
          <ChoiceChips
            label="合法性依據"
            options={LEGAL_OPTIONS}
            value={form.legalBasis}
            onChange={(legalBasis) => onChange({ legalBasis })}
            hint={legalHint}
            error={err('legalBasis')}
          />
          <TextField
            label="地址（選填）"
            value={form.address}
            onChangeText={(address) => onChange({ address })}
            maxLength={NEW_VENUE_LIMITS.address + 20}
            error={err('address')}
          />
          <TextField
            label="管理或主辦單位（選填）"
            placeholder="例：臺中市政府經濟發展局"
            value={form.managerOrg}
            onChangeText={(managerOrg) => onChange({ managerOrg })}
            maxLength={NEW_VENUE_LIMITS.managerOrg + 20}
            error={err('managerOrg')}
          />
          <AppText variant="caption" color="textSecondary">
            位置不在這裡改：回場地管理頁，在「位置」按「改位置」。
          </AppText>
        </View>
      </Card>

      <Card>
        <SectionHeader
          title="3. 聯絡方式（選填）"
          subtitle="場地頁會顯示成按鈕，攤販點了直接打電話或開網頁；要拿掉就清空"
        />
        <View style={styles.box}>
          <ContactPhoneField
            value={form.contactPhone}
            onChange={(contactPhone) => onChange({ contactPhone })}
            error={err('contactPhone')}
          />
          <TextField
            label="官方網站"
            placeholder="https://"
            value={form.websiteUrl}
            onChangeText={(websiteUrl) => onChange({ websiteUrl })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={NEW_VENUE_LIMITS.url + 20}
            error={err('websiteUrl')}
          />
          <TextField
            label="社群專頁"
            placeholder="https://www.facebook.com/…"
            hint="管理單位或主辦單位的粉絲專頁；不要放個人帳號"
            value={form.socialUrl}
            onChangeText={(socialUrl) => onChange({ socialUrl })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={NEW_VENUE_LIMITS.url + 20}
            error={err('socialUrl')}
          />
        </View>
      </Card>

      <Card>
        <SectionHeader title="4. 怎麼確認的" subtitle="會記成這次修改的資料來源，確認時間是現在" />
        <View style={styles.box}>
          <ChoiceChips label="確認方式" options={METHOD_OPTIONS} value={form.method} onChange={(method) => onChange({ method })} error={err('method')} />
          {form.method === 'official_notice' ? (
            <TextField
              label="公告網址"
              placeholder="https://"
              value={form.evidenceUrl}
              onChangeText={(evidenceUrl) => onChange({ evidenceUrl })}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={NEW_VENUE_LIMITS.url + 20}
              error={err('evidenceUrl')}
            />
          ) : null}
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
