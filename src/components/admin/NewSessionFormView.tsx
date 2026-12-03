/**
 * 「新增營業時段」表單（只負責顯示與輸入；檢查規則在 src/lib/sessionInput.ts，送出在畫面）。
 * 順序照打電話問管理室的順序：哪一種時段 → 哪幾天 → 幾點到幾點 → 怎麼確認的。
 * 欄位錯誤在第一次按「新增時段」之後才顯示；預覽一直顯示，讓「翌日」「每天」在送出前就看得到。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { SESSION_TYPES, SESSION_TYPE_ORDER } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import { LUNAR_DAY_ZH, WEEKDAY_ZH } from '@/lib/schedule';
import {
  ALL_WEEKDAYS,
  DAY_MODES,
  LUNAR_DAY_OPTIONS,
  SESSION_LIMITS,
  sessionDraftPreview,
  type DayMode,
  type NewSessionField,
  type NewSessionForm,
} from '@/lib/sessionInput';
import type { IsoWeekday, SessionType } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { MultiChoiceChips, type MultiChoiceOption, type QuickPick } from './MultiChoiceChips';

const TYPE_OPTIONS: readonly ChoiceOption<SessionType>[] = SESSION_TYPE_ORDER.map((t) => ({
  value: t,
  label: SESSION_TYPES[t].label,
  icon: SESSION_TYPES[t].icon,
}));

const DAY_MODE_OPTIONS: readonly ChoiceOption<DayMode>[] = DAY_MODES;

const WEEKDAY_OPTIONS: readonly MultiChoiceOption<IsoWeekday>[] = ALL_WEEKDAYS.map((d) => ({
  value: d,
  label: `週${WEEKDAY_ZH[d]}`,
}));
const WEEKDAY_PICKS: readonly QuickPick<IsoWeekday>[] = [
  { label: '每天', values: ALL_WEEKDAYS },
  { label: '週二到週日', values: [2, 3, 4, 5, 6, 7] },
  { label: '週六、日', values: [6, 7] },
];

const LUNAR_OPTIONS: readonly MultiChoiceOption<number>[] = LUNAR_DAY_OPTIONS.map((d) => ({
  value: d,
  label: LUNAR_DAY_ZH[d] ?? String(d),
  a11y: `農曆${LUNAR_DAY_ZH[d] ?? d}`,
}));
const LUNAR_PICKS: readonly QuickPick<number>[] = [
  { label: '初一、十五', values: [1, 15] },
  { label: '初二、十六', values: [2, 16] },
];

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
}

export function NewSessionFormView({ venueName, form, onChange, errors, showErrors, busy, submitError, submitAction, onSubmit }: Props) {
  const err = (f: NewSessionField) => (showErrors ? (errors[f] ?? null) : null);
  const errorCount = Object.keys(errors).length;
  const preview = sessionDraftPreview(form);
  const typeLabel = form.sessionType ? SESSION_TYPES[form.sessionType].label : '（還沒選類型）';

  return (
    <View style={styles.box}>
      <Card>
        <SectionHeader title="1. 時段類型" subtitle={`場地：${venueName}`} />
        <ChoiceChips
          label="這是哪一種時段"
          options={TYPE_OPTIONS}
          value={form.sessionType}
          onChange={(sessionType) => onChange({ sessionType })}
          hint="同一個場地早上、傍晚都有開，就分成兩個時段各新增一次。"
          error={err('sessionType')}
        />
      </Card>

      <Card>
        <SectionHeader title="2. 營業日" />
        <View style={styles.box}>
          <ChoiceChips label="怎麼排的" options={DAY_MODE_OPTIONS} value={form.dayMode} onChange={(dayMode) => onChange({ dayMode })} />
          {form.dayMode === 'weekly' ? (
            <MultiChoiceChips
              label="每週哪幾天（可以多選）"
              options={WEEKDAY_OPTIONS}
              value={form.weekdays}
              onChange={(weekdays) => onChange({ weekdays })}
              quickPicks={WEEKDAY_PICKS}
              error={err('days')}
            />
          ) : form.dayMode === 'lunar' ? (
            <MultiChoiceChips
              label="農曆每月哪幾天（可以多選）"
              options={LUNAR_OPTIONS}
              value={form.lunarDays}
              onChange={(lunarDays) => onChange({ lunarDays })}
              quickPicks={LUNAR_PICKS}
              error={err('days')}
            />
          ) : (
            <TextField
              label="怎麼不定期（一句話）"
              placeholder="例：依廟方公告、颱風天不擺"
              value={form.irregularNote}
              onChangeText={(irregularNote) => onChange({ irregularNote })}
              maxLength={SESSION_LIMITS.irregularNote + 20}
              error={err('days')}
            />
          )}
        </View>
      </Card>

      <Card>
        <SectionHeader title="3. 營業時間" subtitle="不知道可以空白；看得懂 0600、6、17.30 這類寫法" />
        <View style={styles.box}>
          <View style={styles.timeRow}>
            <View style={styles.timeCell}>
              <TextField
                label="開始"
                placeholder="06:00"
                value={form.opensAt}
                onChangeText={(opensAt) => onChange({ opensAt })}
                keyboardType="numbers-and-punctuation"
                autoCorrect={false}
                maxLength={8}
                error={err('opensAt')}
              />
            </View>
            <View style={styles.timeCell}>
              <TextField
                label="收攤"
                placeholder="12:00"
                value={form.closesAt}
                onChangeText={(closesAt) => onChange({ closesAt })}
                keyboardType="numbers-and-punctuation"
                autoCorrect={false}
                maxLength={8}
                error={err('closesAt')}
              />
            </View>
          </View>
          {preview.closesNextDay ? (
            <AppText variant="caption" color="warningText" accessibilityLiveRegion="polite">
              收攤時間比開始早，會記成「隔天收攤」（跨過半夜）。不是的話請改時間。
            </AppText>
          ) : null}
        </View>
      </Card>

      <Card>
        <SectionHeader title="4. 備註（選填）" />
        <TextField
          label="備註"
          placeholder="例：過年休息一週、雨天照常"
          value={form.note}
          onChangeText={(note) => onChange({ note })}
          multiline
          maxLength={SESSION_LIMITS.note + 20}
          error={err('note')}
        />
      </Card>

      <Card>
        <SectionHeader title="5. 怎麼確認的" subtitle="會記成這個時段的資料來源，確認時間是現在" />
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

      <Card>
        <View style={styles.preview} accessible accessibilityLabel={`預覽：${typeLabel}，${preview.days ?? '營業日還沒選好'}，${preview.time ?? '時間還沒填好'}`}>
          <AppText variant="captionStrong" color="textSecondary">
            會存成這樣
          </AppText>
          <AppText variant="bodyStrong">{typeLabel}</AppText>
          <AppText variant="body" tabular>
            {preview.days ?? '（營業日還沒選好）'}・{preview.time ?? '（時間還沒填好）'}
          </AppText>
        </View>
      </Card>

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
      <Button label="新增時段" icon={CirclePlus} loading={busy} disabled={busy} onPress={onSubmit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  timeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  // 一般 iPhone 兩格並排；最窄的 320pt（iPhone SE）或大字級時各佔一行，錯誤訊息才不會擠成四行
  timeCell: { flexGrow: 1, flexBasis: 140, minWidth: 140 },
  preview: { gap: Spacing.xs },
});
