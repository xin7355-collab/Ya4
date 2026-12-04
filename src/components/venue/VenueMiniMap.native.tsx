/**
 * 場地頁「地點與聯絡」卡片最上面的小地圖（APP_SPEC §4.4 位置：「iOS／Android：小地圖（不可拖動、單一標記），
 * 點擊 → 地圖 App」）。react-native-maps：iOS 是 Apple 地圖，免 API key，Expo Go 可用。網頁版不畫（VenueMiniMap.web.tsx）。
 * - 地圖本身不接手勢（pointerEvents="none"）：夾在可以上下捲動的頁面裡，地圖能拖、能縮放的話會跟捲動頁面搶手勢，
 *   手指放在地圖上就滑不動頁面。整塊是一個按鈕，點了開地圖 App：iOS 開 Apple 地圖、其他開 Google 地圖
 *   （與行動列「導航」同一個網址，navigateAction），開之前記 outbound_click（與導航按鈕同一種，打不開也算意圖）。
 * - 單一標記：場地座標。範圍約 600 公尺見方（venueMiniMapRegion）；座標不在臺灣範圍就整塊不畫。
 *   與其他地圖同一套（DESIGN.md §6.2）：不顯示 POI、不能傾斜；Apple 地圖的「法律聲明」與標誌照常顯示、不遮住
 *   （地圖不接手勢，所以這裡點不到法律聲明；點地圖會開 Apple 地圖 App，在那裡看得到完整地圖與聲明）。
 * - VoiceOver 不讀這塊：地圖裡的街道、店家一個一個念沒有意義；同一件事下面就有「Apple 地圖」「Google 地圖」兩個按鈕，
 *   再多一個「地圖」按鈕只是多一站重複的（隱藏的是外層，iOS 的 accessibilityElementsHidden 對子元件一定有效）。
 * - 深色模式跟著 App 的主題（userInterfaceStyle），不跟系統：App 內可以和系統設定不同。
 * - Android 用 liteMode（只畫一張圖，不是完整的互動地圖）：P1 只做 iOS＋Web，這裡只是不讓 Android 多吃記憶體。
 */
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';

import { Radius } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { venueMiniMapRegion } from '@/lib/geo';
import { navigateAction } from '@/lib/venueActions';
import { trackOutboundClick } from '@/services/analytics';

import { openExternalMap } from './ExternalMapLinks';
import type { VenueMiniMapProps } from './VenueMiniMap.types';

/** 地圖高度：看得出路口與周邊，又不會把下面的地址與按鈕擠出第一屏太多 */
const MINI_MAP_HEIGHT = 160;

export function VenueMiniMap({ venueId, name, lat, lng }: VenueMiniMapProps) {
  const { colors, isDark } = useAppTheme();
  const region = venueMiniMapRegion(lat, lng);
  const navigate = navigateAction({ lat, lng, name }, Platform.OS);
  if (!region || !navigate) return null;

  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Pressable
        onPress={() => {
          trackOutboundClick(venueId, navigate.target, 'venue_detail');
          void openExternalMap(navigate.url);
        }}
        style={({ pressed }) => [styles.frame, { borderColor: colors.border, opacity: pressed ? 0.8 : 1 }]}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <MapView
            style={StyleSheet.absoluteFill}
            initialRegion={region}
            scrollEnabled={false}
            zoomEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            toolbarEnabled={false}
            showsPointsOfInterests={false}
            liteMode
            userInterfaceStyle={isDark ? 'dark' : 'light'}>
            <Marker coordinate={{ latitude: lat, longitude: lng }} pinColor={colors.primary} tracksViewChanges={false} />
          </MapView>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    height: MINI_MAP_HEIGHT,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
});
