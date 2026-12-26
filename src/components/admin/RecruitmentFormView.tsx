/**
 * 「新增／更新招商資訊」表單（只負責顯示與輸入；檢查規則在 src/lib/recruitmentInput.ts，送出在畫面）。
 * 順序照讀招商公告的順序：現在的狀態 → 報名時間 → 怎麼報名、怎麼選 → 條件與文件 → 聯絡 → 怎麼確認的。
 * 欄位錯誤在第一次按送出之後才顯示；預覽與提醒一直顯示。
 * 報名方式、甄選方式可以選「不知道」（送 null）：不知道不能猜成某一種。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check, CirclePlus, Info } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { RECRUITMENT_STATUS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import { APPLY_METHOD_LABEL, SELECTION_LABEL } from '@/lib/recruitment';
import {
  APPLY_METHOD_ORDER,
  RECRUITMENT_LIMITS,
  RECRUITMENT_STATUS_ORDER,
  SELECTION_ORDER,
  type RecruitmentErrors,
  type RecruitmentField,
  type RecruitmentForm,
} from '@/lib/recruitmentInput';
import type { ApplyMethod, Recruitment, RecruitmentStatus, SelectionMethod } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { RecruitmentPreviewCard } from './RecruitmentPreviewCard';
import { RecruitmentScheduleFields } from './RecruitmentScheduleFields';

const STATUS_HINT: Readonly<Record<RecruitmentStatus, string>> = {
  open: '現在可以報名（有截止日就填在下面）',
  always_open: '隨時可以報名、沒有截止日',
  not_announced: '這裡會招商，但下一期還沒公告',
  full: '這一期名額滿了',
  closed: '這一期報名結束了',
};

const STATUS_OPTIONS: readonly ChoiceOption<RecruitmentStatus>[] = RECRUITMENT_STATUS_ORDER.map((s) => ({
  value: s,
  label: RECRUITMENT_STATUS[s].label,
  hint: STATUS_HINT[s],
}));

/** 選填的種類多一個「不知道」（畫面用的值，送出時是 null） */
type OrUnknown<T extends string> = T | 'unknown';
const UNKNOWN = { value: 'unknown', label: '不知道' } as const;
const APPLY_OPTIONS: readonly ChoiceOption<OrUnknown<ApplyMethod>>[] = [
  ...APPLY_METHOD_ORDER.map((m) => ({ value: m, label: APPLY_METHOD_LABEL[m] })),
  UNKNOWN,
];
const SELECTION_OPTIONS: readonly ChoiceOption<OrUnknown<SelectionMethod>>[] = [
  ...SELECTION_ORDER.map((s) => ({ value: s, label: SELECTION_LABEL[s] })),
  UNKNOWN,
];
const orNull = <T extends string>(v: OrUnknown<T>): T | null => (v === 'unknown' ? null : (v as T));

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

/** 文字欄位可以多打一點：超過上限時看到錯誤訊息，而不是被默默截斷 */
const TEXT_MAX = RECRUITMENT_LIMITS.text + 20;
const DOCS_MAX = RECRUITMENT_LIMITS.documents * (RECRUITMENT_LIMITS.document + 1) + 200;

interface Props {
  venueName: string;
  mode: 'add' | 'update';
  form: RecruitmentForm;
  onChange: (patch: Partial<RecruitmentForm>) => void;
  errors: RecruitmentErrors;
  errorCount: number;
  showErrors: boolean;
  /** 「更新這筆」帶入現有內容時調整了什麼 */
  notes: readonly string[];
  warnings: readonly string[];
  preview: Recruitment | null;
  /** 更新時內容和原本一樣（送出＝重新確認） */
  unchanged: boolean;
  now: Date;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function RecruitmentFormView(p: Props) {
  const { colors } = useAppTheme();
  const { form, onChange } = p;
  const err = (f: RecruitmentField) => (p.showErrors ? (p.errors[f] ?? null) : null);

  return (
    <View style={styles.box}>
      {p.notes.length > 0 ? (
        <Card>
          <View style={styles.box}>
            <View style={styles.row}>
              <Info size={20} color={colors.accentText} />
              <AppText variant="bodyStrong" style={styles.flex}>
                帶入時調整了
              </AppText>
            </View>
            {p.notes.map((n) => (
              <AppText key={n} variant="body">
                {n}
              </AppText>
            ))}
          </View>
        </Card>
      ) : null}

      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 現在的狀態" subtitle={`場地：${p.venueName}`} />
          <ChoiceChips
            label="招商狀態"
            options={STATUS_OPTIONS}
            value={form.status}
            onChange={(status) => onChange({ status })}
            hint={form.status ? STATUS_HINT[form.status] : '沒在招商也可以記（選「尚未公告」），才看得出是查過了。'}
            error={err('status')}
          />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="2. 報名時間" subtitle="照公告寫；民國年、沒寫年份、「下午5時」都可以" />
          <RecruitmentScheduleFields form={form} onChange={onChange} err={err} now={p.now} />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="3. 怎麼報名、怎麼選" />
          <ChoiceChips
            label="報名方式"
            options={APPLY_OPTIONS}
            value={form.applyMethod ?? 'unknown'}
            onChange={(v) => onChange({ applyMethod: orNull(v) })}
          />
          <TextField
            label="報名網址（選填）"
            placeholder="https://"
            value={form.applyUrl}
            onChangeText={(applyUrl) => onChange({ applyUrl })}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={NEW_VENUE_LIMITS.url + 20}
            hint="報名表單或招商公告的網址；攤販在場地頁按「前往報名頁面」（現在不能報名時是「看招商說明」）會開這個。"
            error={err('applyUrl')}
          />
          <ChoiceChips
            label="甄選方式"
            options={SELECTION_OPTIONS}
            value={form.selection ?? 'unknown'}
            onChange={(v) => onChange({ selection: orNull(v) })}
          />
          <TextField
            label="名額（攤數，選填）"
            placeholder="例：30"
            value={form.quota}
            onChangeText={(quota) => onChange({ quota })}
            keyboardType="number-pad"
            maxLength={12}
            error={err('quota')}
          />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="4. 條件與文件（選填）" />
          <TextField
            label="品項限制"
            placeholder="例：限非食品、同品項不重複"
            value={form.goodsRestrictions}
            onChangeText={(goodsRestrictions) => onChange({ goodsRestrictions })}
            multiline
            maxLength={TEXT_MAX}
            error={err('goodsRestrictions')}
          />
          <TextField
            label="食安要求"
            placeholder="例：要有食品業者登錄字號"
            value={form.foodSafetyReq}
            onChangeText={(foodSafetyReq) => onChange({ foodSafetyReq })}
            multiline
            maxLength={TEXT_MAX}
            error={err('foodSafetyReq')}
          />
          <TextField
            label="應備文件（一行一項）"
            placeholder="例：身分證影本"
            value={form.requiredDocuments}
            onChangeText={(requiredDocuments) => onChange({ requiredDocuments })}
            multiline
            maxLength={DOCS_MAX}
            hint={`一行寫一項，最多 ${RECRUITMENT_LIMITS.documents} 項；開頭的「1.」「・」會自動去掉。`}
            error={err('requiredDocuments')}
          />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="5. 聯絡說明（選填）" />
          <TextField
            label="聯絡說明"
            placeholder="例：市場管理室 04-2222-0000（平日 9–17 時）"
            value={form.contactNote}
            onChangeText={(contactNote) => onChange({ contactNote })}
            multiline
            maxLength={TEXT_MAX}
            hint="只寫主辦或管理單位的聯絡方式；不要寫個人攤商的手機或 LINE。"
            error={err('contactNote')}
          />
        </View>
      </Card>

      <Card>
        <SectionHeader
          title="6. 怎麼確認的"
          subtitle={
            p.mode === 'update'
              ? '每次更新都要重選：會記成新的資料來源，確認時間是現在'
              : '會記成這筆招商的資料來源，確認時間是現在'
          }
        />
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

      <RecruitmentPreviewCard preview={p.preview} warnings={p.warnings} now={p.now} />

      {p.showErrors && p.errorCount > 0 ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          還有 {p.errorCount} 個地方要修改（標紅色的欄位）。
        </AppText>
      ) : null}
      {err('form') ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {err('form')}
        </AppText>
      ) : null}
      {p.unchanged ? (
        <AppText variant="body" color="textSecondary">
          內容沒有改：送出就是重新確認這筆資料（確認日期改成今天）。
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
      <Button
        label={p.mode === 'update' ? '儲存更新' : '新增招商資訊'}
        icon={p.mode === 'update' ? Check : CirclePlus}
        loading={p.busy}
        disabled={p.busy}
        onPress={p.onSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
