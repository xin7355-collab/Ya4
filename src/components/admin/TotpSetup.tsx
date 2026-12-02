/**
 * 設定兩步驟驗證（TOTP）。創辦人只有一支 iPhone，掃不了自己螢幕上的 QR code，所以：
 * 1. 「加到『密碼』App」：開啟 otpauth:// 連結，iOS 會問要不要把驗證碼加進「密碼」App（iCloud 鑰匙圈，換手機也會跟著走）
 * 2. 開不了時，按「拷貝金鑰」到驗證器 App 手動輸入（金鑰完整換行顯示，也可以直接看著輸入）
 * 3. 輸入 6 碼確認，完成後 session 升到 aal2
 * 金鑰只在這個畫面出現；確認後無法再顯示（遺失驗證器時由 Claude 協助重設，見 docs/DEVELOPMENT.md）。
 */
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { TotpCodeForm } from '@/components/admin/TotpCodeForm';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check, KeyRound, RotateCcw } from '@/components/common/icons';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { TotpEnrollment } from '@/services/auth/staffAuth';

interface Props {
  enrollment: TotpEnrollment | null;
  starting: boolean;
  startError: string | null;
  onStart: () => void;
  verifying: boolean;
  verifyError: string | null;
  onVerify: (code: string) => void;
}

export function TotpSetup({ enrollment, starting, startError, onStart, verifying, verifyError, onVerify }: Props) {
  const { colors } = useAppTheme();
  const [openFailed, setOpenFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  if (!enrollment) {
    return (
      <Card>
        <View style={styles.box}>
          <AppText variant="body">
            管理員帳號必須開啟兩步驟驗證：除了密碼，每次登入還要輸入手機上產生的 6 位數驗證碼，密碼被偷也登不進來。
          </AppText>
          <AppText variant="body" color="textSecondary">
            驗證碼會存在 iPhone 內建的「密碼」App，不用另外安裝。
          </AppText>
          <Button label="開始設定" icon={KeyRound} loading={starting} onPress={onStart} />
          {startError ? (
            <AppText variant="caption" color="danger" accessibilityRole="alert">
              {startError}
            </AppText>
          ) : null}
        </View>
      </Card>
    );
  }

  const openPasswords = async () => {
    try {
      await Linking.openURL(enrollment.uri);
    } catch {
      setOpenFailed(true);
    }
  };
  const copySecret = async () => {
    setCopied(await Clipboard.setStringAsync(enrollment.secret));
  };
  // 每 4 個字一組只為了好讀；拷貝的是原本沒有空白的金鑰
  const grouped = enrollment.secret.replace(/(.{4})(?=.)/g, '$1 ');

  return (
    <Card>
      <View style={styles.box}>
        <AppText variant="heading">步驟 1：把驗證碼加到「密碼」App</AppText>
        <Button label="加到「密碼」App" icon={KeyRound} onPress={openPasswords} />
        <AppText variant="caption" color="textSecondary">
          iPhone 會問要不要設定驗證碼，選「攤販人生」相關的項目或新增一筆，存好後回到這裡。
        </AppText>

        <AppText variant="captionStrong">{openFailed ? '開不了「密碼」App？' : '或手動輸入金鑰'}</AppText>
        <AppText variant="caption" color="textSecondary">
          在驗證器 App 選「手動輸入」，帳號填「攤販人生」，金鑰貼上這一串：
        </AppText>
        <View style={[styles.secret, { backgroundColor: colors.surfaceMuted, borderColor: colors.border }]}>
          <AppText variant="bodyStrong" selectable accessibilityLabel={`兩步驟驗證金鑰：${enrollment.secret.split('').join(' ')}`}>
            {grouped}
          </AppText>
        </View>
        <Button
          label={copied ? '已拷貝金鑰' : '拷貝金鑰'}
          icon={copied ? Check : KeyRound}
          variant="outline"
          onPress={() => void copySecret()}
        />

        <AppText variant="heading">步驟 2：輸入驗證碼完成設定</AppText>
        <TotpCodeForm busy={verifying} error={verifyError} submitLabel="完成設定" onSubmit={onVerify} />
        <Button label="重新產生金鑰" icon={RotateCcw} variant="outline" disabled={starting || verifying} onPress={onStart} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  secret: {
    borderWidth: 1,
    borderRadius: Radius.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
});
