/**
 * 「新增休市」表單（只負責顯示與輸入；檢查規則在 src/lib/adminClosure.ts，送出在畫面）。
 * 順序照讀休市公告的順序：哪幾天 → 為什麼（＋給攤販看的說明）→ 怎麼確認的；最後是預覽與提醒。
 * - 日期是寬鬆輸入（民國年、沒寫年份都可以），格子底下寫出整理後的完整日期，沒寫年份時說明當成哪一年。
 * - 最後一天：預設「寫最後一天」；不知道哪天恢復要明確選「恢復日期未定」，空白不會被當成未定。
 * - 原因不預設（選錯比沒選更糟：場地頁會寫錯的原因）。
 * - 欄位錯誤在第一次按送出之後才顯示；預覽與提醒一直顯示。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import {
  CLOSURE_END_MODES,
  CLOSURE_LIMITS,
  CLOSURE_REASON_CHOICES,
  type ClosureEndMode,
  type ClosureErrors,
  type ClosureField,
  type ClosureForm,
} from '@/lib/adminClosure';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import type { ClosureLine } from '@/lib/closures';
import type { ClosureReason } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { ClosurePreviewCard } from './ClosurePreviewCard';

const END_OPTIONS: readonly ChoiceOption<ClosureEndMode>[] = CLOSURE_END_MODES;
const REASON_OPTIONS: readonly ChoiceOption<ClosureReason>[] = CLOSURE_REASON_CHOICES;
const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

/** 日期格：iPhone 先開數字與標點鍵盤（打得出 /），要打中文再切換 */
const DATE_INPUT = { keyboardType: 'numbers-and-punctuation', autoCorrect: false, maxLength: 30 } as const;

interface Props {
  venueName: string;
  form: ClosureForm;
  onChange: (patch: Partial<ClosureForm>) => void;
  errors: ClosureErrors;
  errorCount: number;
  showErrors: boolean;
  /** 日期格底下的說明（整理後的完整日期） */
  hints: { firstDay: string | null; lastDay: string | null };
  preview: ClosureLine | null;
  warnings: readonly string[];
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function ClosureFormView(p: Props) {
  const { form, onChange } = p;
  const err = (f: ClosureField) => (p.showErrors ? (p.errors[f] ?? null) : null);
  const reasonHint = CLOSURE_REASON_CHOICES.find((r) => r.value === form.reason)?.hint;

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 哪幾天休市" subtitle={`場地：${p.venueName}`} />
          <TextField
            label="休市第一天"
            placeholder="例：116/2/5 或 2/5"
            value={form.firstDay}
            onChangeText={(firstDay) => onChange({ firstDay })}
            hint={p.hints.firstDay ?? '照公告寫，民國年、沒寫年份都可以；已經開始的休市也可以登。'}
            error={err('firstDay')}
            {...DATE_INPUT}
          />
          <ChoiceChips
            label="恢復營業"
            options={END_OPTIONS}
            value={form.endMode}
            onChange={(endMode) => onChange({ endMode })}
            hint={form.endMode === 'open_ended' ? '知道哪天恢復時，回場地管理頁取消這段，再新增一段有最後一天的。' : null}
          />
          {form.endMode === 'last_day' ? (
            <TextField
              label="最後一天（含當天）"
              placeholder="例：2/9"
              value={form.lastDay}
              onChangeText={(lastDay) => onChange({ lastDay })}
              hint={p.hints.lastDay ?? '只休一天就填同一天。'}
              error={err('lastDay')}
              {...DATE_INPUT}
            />
          ) : null}
          {err('overlap') ? (
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {err('overlap')}
            </AppText>
          ) : null}
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="2. 為什麼休市" />
          <ChoiceChips
            label="休市原因"
            options={REASON_OPTIONS}
            value={form.reason}
            onChange={(reason) => onChange({ reason })}
            hint={reasonHint ?? '場地頁會寫在日期後面（例：春節休市）。'}
            error={err('reason')}
          />
          <TextField
            label="公開說明（選填）"
            placeholder="例：除夕到初四休市，初五照常營業"
            value={form.note}
            onChangeText={(note) => onChange({ note })}
            multiline
            maxLength={CLOSURE_LIMITS.note + 20}
            hint={`寫在場地頁休市日期的下面，最多 ${CLOSURE_LIMITS.note} 字；不要寫個人攤商的手機或 LINE。`}
            error={err('note')}
          />
        </View>
      </Card>

      <Card>
        <SectionHeader title="3. 怎麼確認的" subtitle="會記成這段休市的資料來源（場地頁「資料來源」看得到）" />
        <View style={styles.box}>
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

      <ClosurePreviewCard preview={p.preview} warnings={p.warnings} />

      {p.showErrors && p.errorCount > 0 ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          還有 {p.errorCount} 個地方要修改（標紅色的欄位）。
        </AppText>
      ) : null}
      {p.submitError ? (
        <Card>
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {p.submitError}
            </AppText>
            {p.submitAction}
          </View>
        </Card>
      ) : null}
      <Button label="新增休市" icon={CirclePlus} loading={p.busy} disabled={p.busy} onPress={p.onSubmit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
