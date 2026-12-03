/**
 * 「新增攤位費」表單裡的一個費用項目（只負責顯示與輸入；規則在 src/lib/feeInput.ts）。
 * 順序照管理室講的順序：什麼費用 → 多少錢 → 怎麼算（每月、每營業日、每檔）。
 * 先選項目，金額與單位才出現（營業額抽成只有百分比、沒有單位；押金才有「可不可以退」；
 * 每度電、每盞燈只在電費出現），不讓人看到用不到的欄位。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { X } from '@/components/common/icons';
import { TextField } from '@/components/common/TextField';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { FEE_COMPONENT_LABEL, FEE_UNIT_LABEL } from '@/lib/fee';
import {
  FEE_COMPONENT_ORDER,
  FEE_PLAN_LIMITS,
  isPercentKind,
  unitOptionsFor,
  type FeeComponentDraft,
  type FeeComponentErrors,
  type FeeComponentField,
  type FeeComponentPatch,
} from '@/lib/feeInput';
import type { FeeComponentKind, FeeUnit } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

const KIND_OPTIONS: readonly ChoiceOption<FeeComponentKind>[] = FEE_COMPONENT_ORDER.map((k) => ({
  value: k,
  label: FEE_COMPONENT_LABEL[k],
}));

type Refund = 'yes' | 'no';
const REFUND_OPTIONS: readonly ChoiceOption<Refund>[] = [
  { value: 'yes', label: '可退還' },
  { value: 'no', label: '不退還' },
];

interface Props {
  /** 第幾項（從 1 開始，標題與刪除按鈕的讀螢幕文字用） */
  index: number;
  draft: FeeComponentDraft;
  errors: FeeComponentErrors | undefined;
  showErrors: boolean;
  canRemove: boolean;
  onChange: (patch: FeeComponentPatch) => void;
  onRemove: () => void;
}

export function FeeComponentEditor({ index, draft, errors, showErrors, canRemove, onChange, onRemove }: Props) {
  const { colors } = useAppTheme();
  const err = (f: FeeComponentField) => (showErrors ? (errors?.[f] ?? null) : null);
  const pct = isPercentKind(draft.component);
  const unitOptions: readonly ChoiceOption<FeeUnit>[] = unitOptionsFor(draft.component).map((u) => ({
    value: u,
    label: FEE_UNIT_LABEL[u],
  }));

  return (
    <View style={[styles.item, { borderColor: colors.border }]}>
      <View style={styles.head}>
        <AppText variant="bodyStrong" style={styles.flex} accessibilityRole="header">
          第 {index} 項{draft.component ? `：${FEE_COMPONENT_LABEL[draft.component]}` : ''}
        </AppText>
        {canRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`刪除第 ${index} 項費用`}
            onPress={onRemove}
            hitSlop={4}
            style={({ pressed }) => [styles.remove, { opacity: pressed ? 0.6 : 1 }]}>
            <X size={20} color={colors.textSecondary} />
            <AppText variant="caption" color="textSecondary">
              刪除
            </AppText>
          </Pressable>
        ) : null}
      </View>

      <ChoiceChips
        label="什麼費用"
        options={KIND_OPTIONS}
        value={draft.component}
        onChange={(component) => onChange({ component })}
        error={err('component')}
      />

      {draft.component ? (
        <>
          <View style={styles.pair}>
            <View style={styles.cell}>
              <TextField
                label={pct ? '營業額的幾 %' : '金額（元）'}
                placeholder={pct ? '例：5' : '例：3000'}
                value={draft.min}
                onChangeText={(min) => onChange({ min })}
                keyboardType={pct ? 'decimal-pad' : 'number-pad'}
                autoCorrect={false}
                maxLength={16}
                error={err('min')}
              />
            </View>
            <View style={styles.cell}>
              <TextField
                label="最高（有範圍才填）"
                placeholder={pct ? '例：8' : '例：3500'}
                value={draft.max}
                onChangeText={(max) => onChange({ max })}
                keyboardType={pct ? 'decimal-pad' : 'number-pad'}
                autoCorrect={false}
                maxLength={16}
                error={err('max')}
              />
            </View>
          </View>

          {pct ? null : (
            <ChoiceChips
              label="怎麼算"
              options={unitOptions}
              value={draft.unit}
              onChange={(unit) => onChange({ unit })}
              error={err('unit')}
            />
          )}

          {draft.component === 'deposit' ? (
            <ChoiceChips
              label="可不可以退"
              options={REFUND_OPTIONS}
              value={draft.refundable ? 'yes' : 'no'}
              onChange={(v) => onChange({ refundable: v === 'yes' })}
            />
          ) : null}

          <TextField
            label="這一項的備註（選填）"
            placeholder="例：依位置不同、夏天另計"
            value={draft.note}
            onChangeText={(note) => onChange({ note })}
            maxLength={FEE_PLAN_LIMITS.componentNote + 20}
            error={err('note')}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  item: { gap: Spacing.md, borderWidth: 1, borderRadius: Radius.md, padding: Spacing.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
  remove: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  // 一般 iPhone 兩格並排；最窄的 320pt（iPhone SE）或大字級時各佔一行
  cell: { flexGrow: 1, flexBasis: 140, minWidth: 140 },
});
