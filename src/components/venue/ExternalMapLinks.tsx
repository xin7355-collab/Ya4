/**
 * 外部地圖連結：Apple 地圖（iOS 會直接開啟地圖 App）與 Google 地圖。
 * 有 `venueId` 時按下就記一筆 outbound_click（北極星，ADR-0008），在開啟連結**之前**送（打不開也算意圖）；
 * 沒有場地的「此區域」連結不記。
 */
import {
  MapIcon,
  Navigation,
} from '@/components/common/icons';
import { Alert, Linking, StyleSheet } from 'react-native';

import { Button } from '@/components/common/Button';
import { HalfGrid } from '@/components/common/HalfGrid';
import { Spacing } from '@/constants/theme';
import type { OutboundSurface, OutboundTarget } from '@/lib/analyticsEvents';
import { externalMapUrls } from '@/lib/geo';
import { trackOutboundClick } from '@/services/analytics';

interface Props {
  lat: number;
  lng: number;
  label: string;
  /** 這是哪個場地的導航（記錄可行動點擊用）；沒有就不記 */
  venueId?: string;
  /** 按鈕出現在哪裡（場地頁、網頁版地圖清單…） */
  surface?: OutboundSurface;
}

/** 開地圖 App（或瀏覽器）；打不開時說明原因（場地頁小地圖 VenueMiniMap 也用這個，失敗時說法一致） */
export async function openExternalMap(url: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('無法開啟地圖', '請確認裝置上有地圖 App 或瀏覽器。');
  }
}

export function ExternalMapLinks({ lat, lng, label, venueId, surface = 'venue_detail' }: Props) {
  const urls = externalMapUrls(lat, lng, label);
  const go = (url: string, target: OutboundTarget) => {
    if (venueId) trackOutboundClick(venueId, target, surface);
    void openExternalMap(url);
  };
  return (
    <HalfGrid>
      <Button
        label="Apple 地圖"
        icon={MapIcon}
        variant="outline"
        onPress={() => go(urls.apple, 'navigate_apple')}
        style={styles.button}
        accessibilityHint={`在 Apple 地圖開啟${label}`}
      />
      <Button
        label="Google 地圖"
        icon={Navigation}
        variant="outline"
        onPress={() => go(urls.google, 'navigate_google')}
        style={styles.button}
        accessibilityHint={`在 Google 地圖開啟${label}`}
      />
    </HalfGrid>
  );
}

const styles = StyleSheet.create({
  // 左右留白比一般按鈕少 4pt：375pt 寬、一般字級時「Google 地圖」才放得進半排（少了就斷成「Google 地」「圖」）
  button: { flexGrow: 1, paddingHorizontal: Spacing.md },
});
