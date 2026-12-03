/**
 * 「下架」表單（只負責顯示與輸入；規則在 src/lib/adminTakedown.ts，送出與二次確認在畫面）。
 * 1. 要做什麼（不預選，選了下面才出現要填的）→ 會發生什麼（takedownEffects，選之前就看得到後果）→
 * 2. 怎麼確認的（暫停營業、已歇業、恢復營業）或刪除原因（刪除）→ 送出按鈕（文字寫出要做的事，按了會先跳確認）。
 * 欄位錯誤在第一次按送出之後才顯示；少了哪個選項（草稿、合法性未查證、已合併）的原因一打開就顯示。
 * 選項用圖示＋文字（不只靠顏色）：暫停＝CirclePause、歇業＝DoorClosed、恢復＝RotateCcw、刪除＝Trash2。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePause, DoorClosed, RotateCcw, Trash2, type LucideIcon } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import {
  TAKEDOWN_REASON_MAX,
  takedownEffects,
  takedownSubmitLabel,
  type TakedownAction,
  type TakedownChoices,
  type TakedownErrors,
  type TakedownField,
  type TakedownForm,
} from '@/lib/adminTakedown';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, charCount, type ConfirmMethod } from '@/lib/adminVenue';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

export const TAKEDOWN_ICONS: Readonly<Record<TakedownAction, LucideIcon>> = {
  pause: CirclePause,
  close: DoorClosed,
  reopen: RotateCcw,
  delete: Trash2,
};

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  /** 打開時的場地名稱與狀態（「現在：暫停營業」） */
  venueName: string;
  statusLabel: string;
  choices: TakedownChoices;
  form: TakedownForm;
  onChange: (patch: Partial<TakedownForm>) => void;
  errors: TakedownErrors;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function TakedownFormView({
  venueName,
  statusLabel,
  choices,
  form,
  onChange,
  errors,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const err = (f: TakedownField) => (showErrors ? (errors[f] ?? null) : null);
  const options: readonly ChoiceOption<TakedownAction>[] = choices.options.map((o) => ({
    ...o,
    icon: TAKEDOWN_ICONS[o.value],
  }));
  const selected = choices.options.find((o) => o.value === form.action);
  const action = selected ? selected.value : null;

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 要做什麼" subtitle={`場地：${venueName}（現在：${statusLabel}）`} />
          {options.length > 0 ? (
            <ChoiceChips
              label="要做什麼"
              options={options}
              value={action}
              onChange={(next) => onChange({ action: next })}
              hint={selected?.hint ?? '先選一個，下面才會出現要填的欄位。'}
              error={err('action')}
            />
          ) : null}
          {choices.note ? (
            <AppText variant="body" color="warningText">
              {choices.note}
            </AppText>
          ) : null}
        </View>
      </Card>

      {action ? (
        <>
          <Card>
            <View style={styles.box}>
              <SectionHeader title="會發生什麼" />
              {takedownEffects(action).map((line) => (
                <AppText key={line} variant="body">
                  {line}
                </AppText>
              ))}
            </View>
          </Card>

          {action === 'delete' ? (
            <Card>
              <View style={styles.box}>
                <SectionHeader title="2. 刪除原因" subtitle="只有管理員看得到；日後要查為什麼刪掉，就看這裡" />
                <TextField
                  label="刪除原因"
                  placeholder="例：和「東區市場」重複建立"
                  hint={`最多 ${TAKEDOWN_REASON_MAX} 字（現在 ${charCount(form.reason.trim())} 字）`}
                  value={form.reason}
                  onChangeText={(reason) => onChange({ reason })}
                  multiline
                  maxLength={TAKEDOWN_REASON_MAX + 20}
                  error={err('reason')}
                />
              </View>
            </Card>
          ) : (
            <Card>
              <View style={styles.box}>
                <SectionHeader title="2. 怎麼確認的" subtitle="會記成這次的資料來源，確認時間是現在（場地頁會寫出確認日期）" />
                <ChoiceChips
                  label="確認方式"
                  options={METHOD_OPTIONS}
                  value={form.method}
                  onChange={(method) => onChange({ method })}
                  error={err('method')}
                />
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
          )}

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
          <Button
            label={takedownSubmitLabel(action)}
            icon={TAKEDOWN_ICONS[action]}
            variant={action === 'reopen' ? 'primary' : 'outline'}
            loading={busy}
            disabled={busy}
            accessibilityHint="按下去會先請你確認一次"
            onPress={onSubmit}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
