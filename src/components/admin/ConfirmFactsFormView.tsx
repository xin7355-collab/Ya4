/**
 * 「確認資料仍正確」的表單（只負責顯示與輸入；規則在 src/lib/confirmFacts.ts，送出在畫面）。
 * 順序：說明 → 四個區段的勾選清單（基本資料、時段、攤位費、招商）→ 怎麼確認的 → 送出。
 * 預設一筆都不勾：「仍正確」是在說「我確認過了」（見 confirmFacts.ts 檔頭）。
 * 欄位錯誤在第一次按送出之後才顯示；送出鈕上寫勾了幾筆，按之前就知道會確認幾筆。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check, ListChecks } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import type { ConfirmErrors, ConfirmField, ConfirmForm, ConfirmGroup } from '@/lib/confirmFacts';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { ConfirmFactItem } from './ConfirmFactItem';

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  venueName: string;
  groups: readonly ConfirmGroup[];
  form: ConfirmForm;
  /** 畫面上有的勾選數（重新整理後消失的不算） */
  selectedCount: number;
  /** 可以勾的總數 */
  totalCount: number;
  onToggle: (key: string) => void;
  onSelectAll: (all: boolean) => void;
  onChange: (patch: Partial<Pick<ConfirmForm, 'method' | 'evidenceUrl'>>) => void;
  errors: ConfirmErrors;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction: ReactNode;
  onSubmit: () => void;
}

export function ConfirmFactsFormView(p: Props) {
  const { form } = p;
  const err = (k: ConfirmField) => (p.showErrors ? (p.errors[k] ?? null) : null);
  const allSelected = p.totalCount > 0 && p.selectedCount === p.totalCount;
  const checked = new Set(form.selected);

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <AppText variant="bodyStrong">{p.venueName}</AppText>
          <AppText variant="body">
            打電話、到現場或看了官方公告，確認內容都沒變，就勾選那幾筆。送出後確認日期改成今天，內容不會改。
          </AppText>
          <AppText variant="caption" color="textSecondary">
            內容有變不要勾：回場地管理頁，營業時段按那個時段的「修改／結束這個時段」、攤位費按那個方案的「修改這個方案」、招商按那一筆的「更新這筆」；名稱、地址等按「修改基本資料」，位置按「改位置」。
          </AppText>
          <Button
            label={allSelected ? '全部取消勾選' : `全部勾選（${p.totalCount} 筆）`}
            icon={ListChecks}
            variant="outline"
            disabled={p.busy || p.totalCount === 0}
            accessibilityHint={allSelected ? '取消所有勾選' : '一通電話全部問過、都沒變時才用'}
            onPress={() => p.onSelectAll(!allSelected)}
          />
        </View>
      </Card>

      {p.groups.map((g) => (
        <Card key={g.type}>
          <View style={styles.box}>
            <SectionHeader title={g.label} subtitle={g.items.length > 0 ? `${g.items.length} 筆可確認` : undefined} />
            {g.items.length > 0 ? (
              <AppText variant="caption" color="textSecondary">
                {g.hint}
              </AppText>
            ) : null}
            {g.items.length === 0 ? (
              <AppText variant="body" color="textSecondary">
                {g.emptyText}
                {g.endedCount > 0 ? `（已結束的 ${g.endedCount} 個不用確認）` : ''}
              </AppText>
            ) : (
              g.items.map((item) => (
                <ConfirmFactItem
                  key={item.key}
                  item={item}
                  checked={checked.has(item.key)}
                  disabled={p.busy}
                  onToggle={() => p.onToggle(item.key)}
                />
              ))
            )}
          </View>
        </Card>
      ))}

      <Card>
        <SectionHeader title="怎麼確認的" subtitle="勾選的每一筆都會記成這次的資料來源，確認時間是現在" />
        <View style={styles.box}>
          <ChoiceChips
            label="確認方式"
            options={METHOD_OPTIONS}
            value={form.method}
            onChange={(method) => p.onChange({ method })}
            error={err('method')}
          />
          {form.method === 'official_notice' ? (
            <TextField
              label="公告網址"
              placeholder="https://"
              value={form.evidenceUrl}
              onChangeText={(evidenceUrl) => p.onChange({ evidenceUrl })}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={NEW_VENUE_LIMITS.url + 20}
              error={err('evidenceUrl')}
            />
          ) : null}
        </View>
      </Card>

      <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite">
        已勾選 {p.selectedCount} 筆
      </AppText>
      {err('selected') ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {err('selected')}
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
        label={p.selectedCount > 0 ? `確認這 ${p.selectedCount} 筆仍正確` : '確認仍正確'}
        icon={Check}
        loading={p.busy}
        disabled={p.busy}
        onPress={p.onSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
