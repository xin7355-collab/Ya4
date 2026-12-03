/**
 * 「新增攤位費」表單（只負責顯示與輸入；檢查規則在 src/lib/feeInput.ts，送出在畫面）。
 * 順序照打電話問管理室的順序：哪一種攤位 → 要付哪些錢 → 有沒有電、水、有什麼限制 → 怎麼確認的。
 * 欄位錯誤在第一次按「新增攤位費」之後才顯示；預覽一直顯示，而且用跟公開場地頁一樣的寫法
 * （有電／無水／未提供資料、NT$3,000／月），送出前就看得到攤販會看到的樣子。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, Plus } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { FeeUtilities } from '@/components/venue/FeeUtilities';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import { GOODS_SCOPE_LABEL } from '@/lib/fee';
import {
  FEE_PLAN_LIMITS,
  GOODS_SCOPE_ORDER,
  TRI_STATE_LABEL,
  TRI_STATE_ORDER,
  addComponentDraft,
  feePlanDraftPreview,
  removeComponentDraft,
  triStateToValue,
  updateComponentDraft,
  type NewFeePlanErrors,
  type NewFeePlanField,
  type NewFeePlanForm,
  type TriState,
} from '@/lib/feeInput';
import type { GoodsScope } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { FeeComponentEditor } from './FeeComponentEditor';

const SCOPE_OPTIONS: readonly ChoiceOption<GoodsScope>[] = GOODS_SCOPE_ORDER.map((s) => ({
  value: s,
  label: GOODS_SCOPE_LABEL[s],
}));

const TRI_OPTIONS: readonly ChoiceOption<TriState>[] = TRI_STATE_ORDER.map((t) => ({
  value: t,
  label: TRI_STATE_LABEL[t],
}));

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  venueName: string;
  form: NewFeePlanForm;
  onChange: (patch: Partial<NewFeePlanForm>) => void;
  errors: NewFeePlanErrors;
  errorCount: number;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function NewFeePlanFormView({
  venueName,
  form,
  onChange,
  errors,
  errorCount,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const { colors } = useAppTheme();
  const err = (f: NewFeePlanField) => (showErrors ? (errors.fields[f] ?? null) : null);
  const preview = feePlanDraftPreview(form);
  const full = form.components.length >= FEE_PLAN_LIMITS.components;

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 哪一種攤位" subtitle={`場地：${venueName}`} />
          <TextField
            label="方案名稱"
            placeholder="例：一般攤位、固定攤、臨時攤"
            value={form.planLabel}
            onChangeText={(planLabel) => onChange({ planLabel })}
            maxLength={FEE_PLAN_LIMITS.planLabel + 20}
            error={err('planLabel')}
          />
          <ChoiceChips
            label="品項範圍"
            options={SCOPE_OPTIONS}
            value={form.goodsScope}
            onChange={(goodsScope) => onChange({ goodsScope })}
            hint="食品攤和非食品攤收費不一樣，就分開各新增一次。"
          />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="2. 要付哪些錢" subtitle="租金、管理費、清潔費、押金、抽成…一項一項加" />
          {form.components.map((d, i) => (
            <FeeComponentEditor
              key={d.key}
              index={i + 1}
              draft={d}
              errors={errors.components[d.key]}
              showErrors={showErrors}
              canRemove={form.components.length > 1}
              onChange={(patch) => onChange({ components: updateComponentDraft(form.components, d.key, patch) })}
              onRemove={() => onChange({ components: removeComponentDraft(form.components, d.key) })}
            />
          ))}
          {err('components') ? (
            <AppText variant="caption" color="danger" accessibilityRole="alert">
              {err('components')}
            </AppText>
          ) : null}
          <Button
            label={full ? `最多 ${FEE_PLAN_LIMITS.components} 項` : '再加一項費用'}
            icon={Plus}
            variant="outline"
            disabled={full}
            onPress={() => onChange({ components: addComponentDraft(form.components) })}
          />
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="3. 攤位條件" subtitle="不知道就選「不知道」，不要猜（攤販會看到「未提供資料」）" />
          <ChoiceChips label="有沒有電" options={TRI_OPTIONS} value={form.power} onChange={(power) => onChange({ power })} />
          <ChoiceChips label="有沒有水" options={TRI_OPTIONS} value={form.water} onChange={(water) => onChange({ water })} />
          <TextField
            label="限制（選填）"
            placeholder="例：不可用明火、不可用桶裝瓦斯、限非食品"
            value={form.restrictions}
            onChangeText={(restrictions) => onChange({ restrictions })}
            multiline
            maxLength={FEE_PLAN_LIMITS.restrictions + 20}
            error={err('restrictions')}
          />
          <View style={styles.pair}>
            <View style={styles.cell}>
              <TextField
                label="攤位寬（公尺，選填）"
                placeholder="例：2.5"
                value={form.stallWidth}
                onChangeText={(stallWidth) => onChange({ stallWidth })}
                keyboardType="decimal-pad"
                autoCorrect={false}
                maxLength={10}
                error={err('stallWidth')}
              />
            </View>
            <View style={styles.cell}>
              <TextField
                label="攤位深（公尺，選填）"
                placeholder="例：1.8"
                value={form.stallDepth}
                onChangeText={(stallDepth) => onChange({ stallDepth })}
                keyboardType="decimal-pad"
                autoCorrect={false}
                maxLength={10}
                error={err('stallDepth')}
              />
            </View>
          </View>
          <TextField
            label="尺寸說明（選填）"
            placeholder="例：約兩張桌子寬、角落攤位較大"
            value={form.sizeNote}
            onChangeText={(sizeNote) => onChange({ sizeNote })}
            maxLength={FEE_PLAN_LIMITS.sizeNote + 20}
            error={err('sizeNote')}
          />
        </View>
      </Card>

      <Card>
        <SectionHeader title="4. 備註（選填）" />
        <TextField
          label="備註"
          placeholder="例：過年期間另計、要先排隊登記"
          value={form.note}
          onChangeText={(note) => onChange({ note })}
          multiline
          maxLength={FEE_PLAN_LIMITS.note + 20}
          error={err('note')}
        />
      </Card>

      <Card>
        <SectionHeader title="5. 怎麼確認的" subtitle="會記成這筆攤位費的資料來源，確認時間是現在、今天開始適用" />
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
        <View style={styles.preview}>
          <AppText variant="captionStrong" color="textSecondary">
            會存成這樣（攤販看到的寫法）
          </AppText>
          <AppText variant="heading">{preview.title ?? '（方案名稱還沒填）'}</AppText>
          <AppText variant="caption" color="textSecondary" tabular>
            {preview.meta}
          </AppText>
          <FeeUtilities
            plan={{
              powerAvailable: triStateToValue(form.power),
              waterAvailable: triStateToValue(form.water),
              restrictions: preview.restrictions,
            }}
          />
          {preview.components.map((c) => (
            <View
              key={c.key}
              style={[styles.line, { borderBottomColor: colors.border }]}
              accessible
              accessibilityLabel={`${c.label}，${c.amount ?? '金額還沒填好'}${c.extra ? `，${c.extra}` : ''}`}>
              <View style={styles.flex}>
                <AppText variant="body">{c.label}</AppText>
                {c.extra ? (
                  <AppText variant="caption" color="textSecondary">
                    {c.extra}
                  </AppText>
                ) : null}
              </View>
              <AppText variant="bodyStrong" color={c.amount ? 'accentText' : 'textSecondary'} tabular style={styles.amount}>
                {c.amount ?? '（金額還沒填好）'}
              </AppText>
            </View>
          ))}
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
      <Button label="新增攤位費" icon={CirclePlus} loading={busy} disabled={busy} onPress={onSubmit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  // 一般 iPhone 兩格並排；最窄的 320pt（iPhone SE）或大字級時各佔一行
  cell: { flexGrow: 1, flexBasis: 140, minWidth: 140 },
  preview: { gap: Spacing.sm },
  line: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  flex: { flex: 1, gap: 2 },
  amount: { textAlign: 'right', flexShrink: 1, maxWidth: '60%' },
});
