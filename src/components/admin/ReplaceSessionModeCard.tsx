/**
 * 「修改／結束這個時段」的第 1 段：原本的時段（類型、營業日・時間、期間）＋怎麼改（從某天起改／更正／結束營業）＋日期。
 * 規則在 src/lib/sessionReplace.ts（與伺服器 admin_replace_session 相同）。
 * - 三種改法的差別寫在選項說明：從某天起改會留下原本的時段當紀錄；更正會把填錯的換掉；不開了只要填最後一天。
 *   選錯了歷史就不對，所以一定要選。
 * - 日期寬鬆輸入（民國年、沒寫年份都可以，同招商日期），格子底下寫出整理後的完整日期與「當成哪一年」；
 *   快速選項只列這個時段能用的日期。
 * - 結束營業問「最後一天營業」（攤販與管理室習慣的說法），送出時才換成隔天（sessionReplace）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { Chip } from '@/components/common/Chip';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { parseDateInput } from '@/lib/dateInput';
import { formatDate, formatDateRange, formatShortDate, taipeiToday } from '@/lib/datetime';
import { dateInputHint } from '@/lib/recruitmentInput';
import { formatSessionWhen, isTypeOnlySession } from '@/lib/schedule';
import {
  SESSION_REPLACE_MODE_OPTIONS,
  replaceDateShortcuts,
  type SessionReplaceChoice,
  type SessionReplaceMode,
} from '@/lib/sessionReplace';
import type { VenueSession } from '@/types/domain';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

const MODE_OPTIONS: readonly ChoiceOption<SessionReplaceMode>[] = SESSION_REPLACE_MODE_OPTIONS;

const DEFAULT_HINT = '時間改了，原本的要留著當紀錄；原本填錯了就直接換掉；不開了就填最後一天。';
/** 原本只知道是哪一種市場、現在查到時間了：不是「改了」也不是「填錯了」，要說選哪一個 */
const TYPE_ONLY_HINT = '原本只知道是哪一種市場。查到哪幾天、幾點了，就選「原本就填錯了」，直接換成完整的內容。';

interface Props {
  /** 打開表單時的時段 */
  original: VenueSession;
  choice: SessionReplaceChoice;
  onChange: (patch: Partial<SessionReplaceChoice>) => void;
  /** 第一次按送出之後才有錯誤訊息 */
  err: (f: 'mode' | 'effectiveFrom' | 'lastDay') => string | null;
  now: Date;
}

export function ReplaceSessionModeCard({ original, choice, onChange, err, now }: Props) {
  const range = formatDateRange(original.validFrom, original.validUntil);
  const selected = SESSION_REPLACE_MODE_OPTIONS.find((o) => o.value === choice.mode);
  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="1. 怎麼改" subtitle={`原本：${SESSION_TYPES[original.sessionType].label}`} />
        <View style={styles.was}>
          <AppText variant="body" tabular>
            {formatSessionWhen(original)}
          </AppText>
          {range ? (
            <AppText variant="caption" color="textSecondary" tabular>
              期間：{range}
            </AppText>
          ) : null}
          {original.note?.trim() ? (
            <AppText variant="caption" color="textSecondary">
              備註：{original.note}
            </AppText>
          ) : null}
        </View>
        <ChoiceChips
          label="修改方式"
          options={MODE_OPTIONS}
          value={choice.mode}
          onChange={(mode) => onChange({ mode })}
          hint={selected?.hint ?? (isTypeOnlySession(original) ? TYPE_ONLY_HINT : DEFAULT_HINT)}
          error={err('mode')}
        />
        {choice.mode === 'change' ? (
          <DateField
            label="新的時間從哪一天開始"
            placeholder="例：116/1/1"
            value={choice.effectiveFrom}
            onChange={(effectiveFrom) => onChange({ effectiveFrom })}
            fallbackHint="可以是過去的日期（事後才知道改時間），前後一年內。"
            error={err('effectiveFrom')}
            shortcuts={replaceDateShortcuts('change', original, now)}
            shortcutHint="把新時間的開始日填成這一天"
            now={now}
          />
        ) : null}
        {choice.mode === 'end' ? (
          <DateField
            label="最後一天營業"
            placeholder="例：115/12/31"
            value={choice.lastDay}
            onChange={(lastDay) => onChange({ lastDay })}
            fallbackHint="打電話才知道早就不開了，填大概的最後一天（或昨天）就好；前後一年內。"
            error={err('lastDay')}
            shortcuts={replaceDateShortcuts('end', original, now)}
            shortcutHint="把最後一天營業填成這一天"
            now={now}
          />
        ) : null}
        {choice.mode === 'correct' ? (
          <AppText variant="caption" color="textSecondary" tabular>
            期間不變：{range ?? '沒有限定'}。
          </AppText>
        ) : null}
      </View>
    </Card>
  );
}

interface DateFieldProps {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  /** 還沒打字（或看不懂）時的說明；看得懂就換成整理後的完整日期 */
  fallbackHint: string;
  error: string | null;
  shortcuts: readonly { label: string; value: string }[];
  shortcutHint: string;
  now: Date;
}

function DateField({ label, placeholder, value, onChange, fallbackHint, error, shortcuts, shortcutHint, now }: DateFieldProps) {
  const parsed = parseDateInput(value, taipeiToday(now));
  const picked = parsed.ok ? parsed.value : null;
  return (
    <View style={styles.box}>
      <TextField
        label={label}
        placeholder={placeholder}
        value={value}
        onChangeText={onChange}
        hint={dateInputHint(value, now) ?? fallbackHint}
        error={error}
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
              accessibilityHint={shortcutHint}
              onPress={() => onChange(formatDate(s.value))}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  was: { gap: Spacing.xs },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
