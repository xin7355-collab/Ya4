/**
 * 輸入驗證器上的 6 位數驗證碼（設定時確認、之後每次登入都用）。
 * textContentType="oneTimeCode"：iOS 鍵盤可以直接建議「密碼」App 裡的驗證碼。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/common/Button';
import { ShieldCheck } from '@/components/common/icons';
import { TextField } from '@/components/common/TextField';
import { normalizeTotpCode } from '@/lib/staffAuth';
import { Spacing } from '@/constants/theme';

interface Props {
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (code: string) => void;
}

export function TotpCodeForm({ busy, error, submitLabel, onSubmit }: Props) {
  const [code, setCode] = useState('');
  const valid = normalizeTotpCode(code) !== null;
  const submit = () => {
    if (valid && !busy) onSubmit(code);
  };
  return (
    <View style={styles.box}>
      <TextField
        label="6 位數驗證碼"
        hint="打開「密碼」App 找「攤販人生」，輸入目前顯示的數字（每 30 秒換一次）。"
        value={code}
        onChangeText={setCode}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={7}
        returnKeyType="done"
        onSubmitEditing={submit}
        error={error}
      />
      <Button label={submitLabel} icon={ShieldCheck} loading={busy} disabled={!valid || busy} onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
