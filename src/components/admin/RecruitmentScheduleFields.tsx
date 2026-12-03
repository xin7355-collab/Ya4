/**
 * 招商表單的「報名時間」：報名開始日、結束日（含當天）、截止時間（結束日的幾點）、結果公告日期與時間。
 * 日期、時間都是寬鬆輸入（民國年、沒寫年份、「下午5時」都可以），格子底下寫出整理後的完整日期，
 * 沒寫年份時說明當成哪一年（猜錯一年就差一整年，要讓人看到）。解析規則在 src/lib/dateInput.ts。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { dateInputHint, type RecruitmentField, type RecruitmentForm } from '@/lib/recruitmentInput';

interface Props {
  form: RecruitmentForm;
  onChange: (patch: Partial<RecruitmentForm>) => void;
  err: (f: RecruitmentField) => string | null;
  now: Date;
}

/** 日期、時間格：iPhone 先開數字與標點鍵盤（打得出 / 與 :），要打中文再切換 */
const DATE_INPUT = { keyboardType: 'numbers-and-punctuation', autoCorrect: false, maxLength: 30 } as const;

export function RecruitmentScheduleFields({ form, onChange, err, now }: Props) {
  const hint = (raw: string) => dateInputHint(raw, now) ?? undefined;
  return (
    <View style={styles.box}>
      <View style={styles.pair}>
        <View style={styles.cell}>
          <TextField
            label="報名開始日（選填）"
            placeholder="例：115/12/10"
            value={form.applyStart}
            onChangeText={(applyStart) => onChange({ applyStart })}
            hint={hint(form.applyStart)}
            error={err('applyStart')}
            {...DATE_INPUT}
          />
        </View>
        <View style={styles.cell}>
          <TextField
            label="報名結束日（含當天）"
            placeholder="例：12/31"
            value={form.applyEnd}
            onChangeText={(applyEnd) => onChange({ applyEnd })}
            hint={hint(form.applyEnd)}
            error={err('applyEnd')}
            {...DATE_INPUT}
          />
        </View>
      </View>
      <TextField
        label="截止時間（結束日的幾點，選填）"
        placeholder="例：17:00 或 下午5時"
        value={form.deadlineTime}
        onChangeText={(deadlineTime) => onChange({ deadlineTime })}
        hint="公告只寫日期就空白：結束日整天都能報名。"
        error={err('deadlineTime')}
        {...DATE_INPUT}
      />
      <View style={styles.pair}>
        <View style={styles.cell}>
          <TextField
            label="結果公告日（選填）"
            placeholder="例：116/1/5"
            value={form.resultDate}
            onChangeText={(resultDate) => onChange({ resultDate })}
            hint={hint(form.resultDate)}
            error={err('resultDate')}
            {...DATE_INPUT}
          />
        </View>
        <View style={styles.cell}>
          <TextField
            label="結果公告時間"
            placeholder="例：10:00"
            value={form.resultTime}
            onChangeText={(resultTime) => onChange({ resultTime })}
            error={err('resultTime')}
            {...DATE_INPUT}
          />
        </View>
      </View>
      <AppText variant="caption" color="textSecondary">
        公告寫「即日起」就把開始日空白；結果公告只寫日期、沒寫幾點，就兩格都空白（目前只能存到幾點幾分）。
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  pair: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  // 一般 iPhone 兩格並排；最窄的 320pt（iPhone SE）或大字級時各佔一行
  cell: { flexGrow: 1, flexBasis: 140, minWidth: 140 },
});
