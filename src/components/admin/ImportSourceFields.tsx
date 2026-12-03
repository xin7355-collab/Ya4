/**
 * 匯入的資料來源：會建成一筆來源，這次匯入的每個場地都記這個出處（場地頁的「資料來源」）。
 * 規則在 src/lib/adminImport.ts 的 validateImportSource（與伺服器相同）；
 * 欄位錯誤在第一次按「開始匯入」之後才顯示（不在還沒填時就一片紅）。
 */
import { StyleSheet, View } from 'react-native';

import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import {
  IMPORT_SOURCE_KINDS,
  IMPORT_SOURCE_LIMITS,
  sourceNeedsPublisher,
  sourceNeedsUrl,
  type ImportSourceField,
  type ImportSourceForm,
  type ImportSourceKind,
} from '@/lib/adminImport';
import { NEW_VENUE_LIMITS } from '@/lib/adminVenue';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

const KIND_OPTIONS: readonly ChoiceOption<ImportSourceKind>[] = IMPORT_SOURCE_KINDS.map((k) => ({
  value: k.value,
  label: k.label,
  hint: k.hint,
}));

interface Props {
  form: ImportSourceForm;
  onChange: (patch: Partial<ImportSourceForm>) => void;
  errors: Partial<Record<ImportSourceField, string>>;
  showErrors: boolean;
}

export function ImportSourceFields({ form, onChange, errors, showErrors }: Props) {
  const err = (f: ImportSourceField) => (showErrors ? (errors[f] ?? null) : null);
  const needsPublisher = sourceNeedsPublisher(form.kind);
  const needsUrl = sourceNeedsUrl(form.kind);
  return (
    <View style={styles.box}>
      <ChoiceChips
        label="資料從哪裡來"
        options={KIND_OPTIONS}
        value={form.kind}
        onChange={(kind) => onChange({ kind })}
        error={err('kind')}
      />
      <TextField
        label="資料名稱"
        placeholder="例：臺中市公有零售市場一覽表"
        value={form.title}
        onChangeText={(title) => onChange({ title })}
        maxLength={IMPORT_SOURCE_LIMITS.title + 20}
        error={err('title')}
      />
      <TextField
        label={needsPublisher ? '發布機關' : '發布單位（選填）'}
        placeholder="例：臺中市政府經濟發展局"
        value={form.publisher}
        onChangeText={(publisher) => onChange({ publisher })}
        maxLength={IMPORT_SOURCE_LIMITS.publisher + 20}
        error={err('publisher')}
      />
      <TextField
        label={needsUrl ? '網址' : '網址（選填）'}
        placeholder="https://"
        value={form.url}
        onChangeText={(url) => onChange({ url })}
        keyboardType="url"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={NEW_VENUE_LIMITS.url + 20}
        error={err('url')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
