/**
 * 「新增場地」表單（只負責顯示與輸入；檢查規則在 src/lib/adminVenue.ts，送出在畫面）。
 * 順序照現場作業：先定位置 → 名稱與類型 → 怎麼確認的 → 存草稿或發佈。
 * 欄位錯誤在第一次按「建立場地」之後才顯示（不在還沒填時就一片紅）；
 * 「合法性未查證不能發佈」立即提示，因為那是選了就會被擋的組合。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import {
  CONFIRM_METHODS,
  NEW_VENUE_LIMITS,
  canPublish,
  type ConfirmMethod,
  type NewVenueField,
  type NewVenueForm,
  type NewVenueStatus,
} from '@/lib/adminVenue';
import type { LegalBasis, VenueKind } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { VenueLocationField } from './VenueLocationField';

const KIND_OPTIONS: readonly ChoiceOption<VenueKind>[] = (Object.keys(VENUE_KINDS) as VenueKind[]).map((k) => ({
  value: k,
  label: VENUE_KINDS[k].label,
  icon: VENUE_KINDS[k].icon,
}));

/** 未查證放最後：先看到可以選的依據 */
const LEGAL_OPTIONS: readonly ChoiceOption<LegalBasis>[] = (Object.keys(LEGAL_BASIS) as LegalBasis[])
  .sort((a, b) => Number(a === 'unknown') - Number(b === 'unknown'))
  .map((k) => ({ value: k, label: LEGAL_BASIS[k].label, hint: LEGAL_BASIS[k].description }));

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

const STATUS_OPTIONS: readonly ChoiceOption<NewVenueStatus>[] = [
  { value: 'draft', label: '存草稿', hint: '只有管理員看得到，之後再補資料' },
  { value: 'published', label: '發佈', hint: '所有人都看得到' },
];

interface Props {
  form: NewVenueForm;
  onChange: (patch: Partial<NewVenueForm>) => void;
  /** 檢查結果；showErrors 為 false 時只顯示 status 的錯誤 */
  errors: Partial<Record<NewVenueField, string>>;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function NewVenueFormView({ form, onChange, errors, showErrors, busy, submitError, submitAction, onSubmit }: Props) {
  const err = (f: NewVenueField) => (showErrors || f === 'status' ? (errors[f] ?? null) : null);
  const errorCount = Object.keys(errors).length;

  return (
    <View style={styles.box}>
      <Card>
        <SectionHeader title="1. 位置" />
        <VenueLocationField
          value={form.location}
          method={form.locationMethod}
          onChange={(location, locationMethod) => onChange({ location, locationMethod })}
          error={err('location')}
        />
      </Card>

      <Card>
        <SectionHeader title="2. 基本資料" />
        <View style={styles.box}>
          <TextField
            label="場地名稱"
            placeholder="例：第五市場"
            value={form.name}
            onChangeText={(name) => onChange({ name })}
            maxLength={NEW_VENUE_LIMITS.name + 20}
            returnKeyType="done"
            error={err('name')}
          />
          <ChoiceChips label="場地類型" options={KIND_OPTIONS} value={form.venueKind} onChange={(venueKind) => onChange({ venueKind })} error={err('venueKind')} />
          <ChoiceChips
            label="合法性依據"
            options={LEGAL_OPTIONS}
            value={form.legalBasis}
            onChange={(legalBasis) => onChange({ legalBasis })}
            hint="只收錄有管理或主辦單位的地點。還沒查證就選「合法性未查證」，先存草稿。"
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
        </View>
      </Card>

      <Card>
        <SectionHeader title="3. 怎麼確認的" subtitle="會自動記成這筆資料的來源，確認時間是現在" />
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
        <SectionHeader title="4. 存草稿或發佈" />
        <ChoiceChips
          label="狀態"
          options={STATUS_OPTIONS}
          value={form.status}
          onChange={(status) => onChange({ status })}
          hint={canPublish(form.legalBasis) ? '發佈後所有人都看得到。' : '合法性還沒查證，只能先存草稿。'}
          error={err('status')}
        />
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
      <Button label="建立場地" icon={CirclePlus} loading={busy} disabled={busy} onPress={onSubmit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
