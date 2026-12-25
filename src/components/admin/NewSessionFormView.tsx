/**
 * 營業時段表單（「新增營業時段」與「修改／結束這個時段」共用；只負責顯示與輸入，檢查規則在 src/lib/sessionInput.ts、
 * src/lib/sessionReplace.ts，送出在畫面）。
 * 順序照打電話問管理室的順序：哪一種時段 → 哪幾天 → 幾點到幾點 → 怎麼確認的（內容卡片在 SessionContentCards）。
 * 修改時最前面多一張「怎麼改」（intro），後面的編號往後排；選「這個時段不開了」時不用填時段內容（hideContent），
 * 只剩怎麼確認的。
 * 欄位錯誤在第一次按送出之後才顯示；預覽一直顯示，讓「翌日」「每天」在送出前就看得到。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, type LucideIcon } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import { sessionDraftPreview, type NewSessionField, type NewSessionForm } from '@/lib/sessionInput';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { SessionContentCards } from './SessionContentCards';

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  venueName: string;
  form: NewSessionForm;
  onChange: (patch: Partial<NewSessionForm>) => void;
  errors: Partial<Record<NewSessionField, string>>;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
  /** 標紅色的欄位有幾個；沒給就是 errors 的數量 */
  errorCount?: number;
  /** 修改時最前面的「怎麼改」卡片 */
  intro?: ReactNode;
  /** 結束營業：不顯示時段內容（類型、營業日、時間、備註）與預覽 */
  hideContent?: boolean;
  submitLabel?: string;
  submitIcon?: LucideIcon;
  methodSubtitle?: string;
  /** 不屬於任何一格的錯誤（內容跟原本一樣、會和另一個時段重疊），顯示在送出按鈕上方 */
  formError?: string | null;
}

export function NewSessionFormView({
  venueName,
  form,
  onChange,
  errors,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
  errorCount = Object.keys(errors).length,
  intro,
  hideContent = false,
  submitLabel = '新增時段',
  submitIcon = CirclePlus,
  methodSubtitle = '會記成這個時段的資料來源，確認時間是現在',
  formError,
}: Props) {
  const err = (f: NewSessionField) => (showErrors ? (errors[f] ?? null) : null);
  // 編號跟著顯示的卡片走：有「怎麼改」從 2 開始；結束營業只剩「怎麼確認的」
  const first = intro ? 2 : 1;
  const n = (i: number) => `${first + i}.`;

  return (
    <View style={styles.box}>
      {intro}
      {hideContent ? null : <SessionContentCards venueName={venueName} form={form} onChange={onChange} err={err} n={n} />}

      <Card>
        <SectionHeader title={`${n(hideContent ? 0 : 4)} 怎麼確認的`} subtitle={methodSubtitle} />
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

      {hideContent ? null : <SessionPreviewCard form={form} />}

      {formError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {formError}
        </AppText>
      ) : null}
      {showErrors && errorCount > 0 ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          還有 {errorCount} 個地方要修改（標紅色的欄位）。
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
      <Button label={submitLabel} icon={submitIcon} loading={busy} disabled={busy} onPress={onSubmit} />
    </View>
  );
}

/** 「會存成這樣」：表單目前內容的白話預覽（7 天全選寫「每天」、收攤比開始早寫「翌日」） */
function SessionPreviewCard({ form }: { form: NewSessionForm }) {
  const preview = sessionDraftPreview(form);
  const typeLabel = form.sessionType ? SESSION_TYPES[form.sessionType].label : '（還沒選類型）';
  const spoken = preview.when ?? `${preview.days ?? '營業日還沒選好'}，${preview.time ?? '時間還沒填好'}`;
  return (
    <Card>
      <View
        style={styles.preview}
        accessible
        accessibilityLabel={`預覽：${typeLabel}，${spoken}`}>
        <AppText variant="captionStrong" color="textSecondary">
          會存成這樣
        </AppText>
        <AppText variant="bodyStrong">{typeLabel}</AppText>
        <AppText variant="body" tabular>
          {preview.when ?? `${preview.days ?? '（營業日還沒選好）'}・${preview.time ?? '（時間還沒填好）'}`}
        </AppText>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  preview: { gap: Spacing.xs },
});
