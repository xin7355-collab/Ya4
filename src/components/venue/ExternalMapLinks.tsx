/**
 * 外部地圖連結：Apple 地圖（iOS 會直接開啟地圖 App）與 Google 地圖。
 */
import {
  MapIcon,
  Navigation,
} from '@/components/common/icons';
import { Alert, Linking, StyleSheet, View } from 'react-native';

import { Button } from '@/components/common/Button';
import { Spacing } from '@/constants/theme';
import { externalMapUrls } from '@/lib/geo';

interface Props {
  lat: number;
  lng: number;
  label: string;
}

async function open(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('無法開啟地圖', '請確認裝置上有地圖 App 或瀏覽器。');
  }
}

export function ExternalMapLinks({ lat, lng, label }: Props) {
  const urls = externalMapUrls(lat, lng, label);
  return (
    <View style={styles.row}>
      <Button
        label="Apple 地圖"
        icon={MapIcon}
        variant="outline"
        onPress={() => open(urls.apple)}
        style={styles.flex}
        accessibilityHint={`在 Apple 地圖開啟${label}`}
      />
      <Button
        label="Google 地圖"
        icon={Navigation}
        variant="outline"
        onPress={() => open(urls.google)}
        style={styles.flex}
        accessibilityHint={`在 Google 地圖開啟${label}`}
      />
    </View>
  );
}

/** 每顆按鈕至少這麼寬才並排；320pt 螢幕或大字級時自動換成上下兩排 */
const MIN_BUTTON_WIDTH = 150;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  flex: { flexGrow: 1, flexBasis: MIN_BUTTON_WIDTH },
});
