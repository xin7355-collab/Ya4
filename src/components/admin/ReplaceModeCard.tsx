/**
 * 「修改這個方案」的第 1 段：原本的方案（名稱、適用期間、費用摘要）＋怎麼改（改價／更正）＋改價的生效日。
 * 規則在 src/lib/feeReplace.ts（與伺服器 admin_replace_fee_plan 相同）。
 * - 兩種改法的差別寫在選項說明：改價會留下原本的價錢當紀錄；更正會把填錯的換掉。選錯了歷史就不對，所以一定要選。
 * - 生效日寬鬆輸入（民國年、沒寫年份都可以，同招商日期），格子底下寫出整理後的完整日期與「當成哪一年」；
 *   快速選項（今天、下個月 1 日）只列這個方案能用的日期。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Chip } from '@/components/common/Chip';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { feeSummaryText } from '@/lib/adminFeePlans';
import { parseDateInput } from '@/lib/dateInput';
import { formatDate, formatDateRange, formatShortDate, taipeiToday } from '@/lib/datetime';
import { GOODS_SCOPE_LABEL } from '@/lib/fee';
import { REPLACE_MODE_OPTIONS, effectiveDateShortcuts, type ReplaceChoice, type ReplaceMode } from '@/lib/feeReplace';
import { dateInputHint } from '@/lib/recruitmentInput';
import type { StallFeePlan } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

const MODE_OPTIONS: readonly ChoiceOption<ReplaceMode>[] = REPLACE_MODE_OPTIONS;

interface Props {
  /** 打開表單時的方案 */
  original: StallFeePlan;
  choice: ReplaceChoice;
  onChange: (patch: Partial<ReplaceChoice>) => void;
  /** 第一次按送出之後才有錯誤訊息 */
  err: (f: 'mode' | 'effectiveFrom') => string | null;
  now: Date;
}

export function ReplaceModeCard({ original, choice, onChange, err, now }: Props) {
  const period = formatDateRange(original.validFrom, original.validUntil) ?? '沒有限定';
  const selected = REPLACE_MODE_OPTIONS.find((o) => o.value === choice.mode);
  const parsed = parseDateInput(choice.effectiveFrom, taipeiToday(now));
  const picked = parsed.ok ? parsed.value : null;
  const shortcuts = effectiveDateShortcuts(original, now);

  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="1. 怎麼改" subtitle={`原本：${original.planLabel}（${GOODS_SCOPE_LABEL[original.goodsScope]}）`} />
        <View style={styles.was}>
          <AppText variant="caption" color="textSecondary" tabular>
            適用期間：{period}
          </AppText>
          <AppText variant="body" tabular>
            {feeSummaryText(original)}
          </AppText>
        </View>
        <ChoiceChips
          label="修改方式"
          options={MODE_OPTIONS}
          value={choice.mode}
          onChange={(mode) => onChange({ mode })}
          hint={selected?.hint ?? '價錢改了，原本的價錢要留著當紀錄；原本填錯了，就直接換掉。'}
          error={err('mode')}
        />
        {choice.mode === 'change' ? (
          <View style={styles.box}>
            <TextField
              label="新價錢從哪一天開始"
              placeholder="例：116/1/1"
              value={choice.effectiveFrom}
              onChangeText={(effectiveFrom) => onChange({ effectiveFrom })}
              hint={dateInputHint(choice.effectiveFrom, now) ?? '可以是過去的日期（事後才知道漲價），最晚一年內。'}
              error={err('effectiveFrom')}
              keyboardType="numbers-and-punctuation"
              autoCorrect={false}
              maxLength={30}
            />
            {shortcuts.length > 0 ? (
              <View style={styles.wrap}>
                {shortcuts.map((s) => (
                  <Chip
                    key={s.value}
                    label={`${s.label} ${formatShortDate(s.value)}`}
                    selected={picked === s.value}
                    accessibilityHint="把新價錢的開始日填成這一天"
                    onPress={() => onChange({ effectiveFrom: formatDate(s.value) })}
                  />
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
        {choice.mode === 'correct' ? (
          <AppText variant="caption" color="textSecondary" tabular>
            適用期間不變：{period}。
          </AppText>
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  was: { gap: Spacing.xs },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
