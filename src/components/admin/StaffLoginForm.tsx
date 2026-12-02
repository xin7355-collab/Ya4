/**
 * 管理員登入表單（Email＋密碼）。iOS 會依 textContentType 自動帶入「密碼」App 裡存的帳密。
 * 只在 iOS／Android 的管理畫面使用（ADR-0003）。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { LogIn } from '@/components/common/icons';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';

interface Props {
  busy: boolean;
  error: string | null;
  onSubmit: (email: string, password: string) => void;
}

export function StaffLoginForm({ busy, error, onSubmit }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const canSubmit = email.trim().length > 0 && password.length > 0 && !busy;
  const submit = () => {
    if (canSubmit) onSubmit(email, password);
  };

  return (
    <Card>
      <View style={styles.box}>
        <AppText variant="body" color="textSecondary">
          只限工作人員。登入後還要輸入兩步驟驗證碼。
        </AppText>
        <TextField
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="next"
        />
        <TextField
          label="密碼"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={submit}
          error={error}
        />
        <Button label="登入" icon={LogIn} loading={busy} disabled={!canSubmit} onPress={submit} />
        <AppText variant="caption" color="textSecondary">
          忘記密碼：到 Supabase 後台的 Authentication → Users 重設。
        </AppText>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
