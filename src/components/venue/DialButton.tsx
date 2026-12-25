/**
 * 撥電話的按鈕：場地自己的電話（ContactPhoneButton）與「可以先問的機關」（AskFirstContact）共用。
 * - tel: 只放主號碼的數字：iOS 遇到 # 或 * 會拒撥，沒辦法自動轉分機，所以有分機時在按鈕下面寫「接通後請轉分機」。
 * - 開不了（iPad、模擬器這類不能通話的裝置）：在按鈕下面寫號碼請他用手機撥，可以長按複製。
 *   不用 Alert：網頁版的 Alert.alert 沒有作用。
 */
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Phone } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import type { ContactPhone } from '@/lib/contactPhone';
import { dialExtensionHint, dialFailedMessage } from '@/lib/venueActions';

interface Props {
  phone: ContactPhone;
  /** 按鈕上的字：要寫出號碼（按下去之前就看得到會打給誰） */
  label: string;
  accessibilityHint: string;
  /** 開撥號之前要做的事（記使用統計） */
  onDial?: () => void;
}

export function DialButton({ phone, label, accessibilityHint, onDial }: Props) {
  const [failed, setFailed] = useState(false);
  const extHint = dialExtensionHint(phone);

  const onPress = () => {
    onDial?.();
    setFailed(false);
    Linking.openURL(phone.telUrl).catch(() => setFailed(true));
  };

  return (
    <View style={styles.wrap}>
      <Button label={label} icon={Phone} variant="outline" onPress={onPress} accessibilityHint={accessibilityHint} />
      {extHint ? (
        <AppText variant="caption" color="textSecondary" tabular>
          {extHint}
        </AppText>
      ) : null}
      {failed ? (
        <AppText variant="body" color="danger" accessibilityRole="alert" selectable>
          {dialFailedMessage(phone)}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.xs },
});
