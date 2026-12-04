/**
 * L3 真實地圖（react-native-maps；iOS = Apple Maps，免 API key，Expo Go 可用）。
 * - 標記用靜態 pin、tracksViewChanges={false}；畫面上限 150 個（capMarkers），超過時提示放大地圖
 * - onRegionChangeComplete 停下 400ms 後才回報 bbox（連續拖動只回報最後一次；拖動時同時最多 1 個 bbox 請求）
 * - 地圖範圍查詢失敗（updateFailed）：標記由呼叫端維持上一次的，這裡提示「無法更新地圖範圍」＋重試（APP_SPEC §4.3）
 */
import { useEffect, useMemo } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';

import { AppText } from '@/components/common/AppText';
import { SESSION_TYPES } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { MAP_UPDATE_FAILED_TEXT, MAX_MARKERS, capMarkers } from '@/lib/bboxPins';
import { createTrailingDebounce } from '@/lib/debounce';
import { bboxOfPoints, regionToBBox } from '@/lib/geo';

import { REGION_DEBOUNCE_MS, type VenueMapProps } from './VenueMap.types';

const MIN_DELTA = 0.02;

export function VenueMap({
  venues,
  center,
  height,
  onBBoxChange,
  onSelectVenue,
  updateFailed = false,
  onRetryUpdate,
}: VenueMapProps) {
  const { colors } = useAppTheme();

  // 只在第一次決定初始範圍，之後由使用者操作
  const initialRegion = useMemo<Region>(() => {
    const box = bboxOfPoints(venues);
    if (!box) {
      return { latitude: center.lat, longitude: center.lng, latitudeDelta: 0.06, longitudeDelta: 0.06 };
    }
    return {
      latitude: (box.minLat + box.maxLat) / 2,
      longitude: (box.minLng + box.maxLng) / 2,
      latitudeDelta: Math.max(MIN_DELTA, (box.maxLat - box.minLat) * 1.6),
      longitudeDelta: Math.max(MIN_DELTA, (box.maxLng - box.minLng) * 1.6),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 每停下一次就觸發一次 onRegionChangeComplete：只在最後一次停下 400ms 後回報範圍；離開畫面時取消還沒送出的那次
  const regionDebounce = useMemo(
    () => createTrailingDebounce((region: Region) => onBBoxChange?.(regionToBBox(region)), REGION_DEBOUNCE_MS),
    [onBBoxChange],
  );
  useEffect(() => () => regionDebounce.cancel(), [regionDebounce]);

  // iOS 的 VoiceOver 不支援 live region：失敗提示出現時主動唸一次（Android 由 accessibilityLiveRegion 唸）
  useEffect(() => {
    if (updateFailed && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(MAP_UPDATE_FAILED_TEXT);
  }, [updateFailed]);

  const { shown, hidden } = capMarkers(venues);

  return (
    <View style={[styles.wrap, { height, borderColor: colors.border }]}>
      <MapView
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        onRegionChangeComplete={regionDebounce.call}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsPointsOfInterests={false}>
        {shown.map((v) => {
          const primary = v.sessionTypes[0];
          return (
            <Marker
              key={v.id}
              coordinate={{ latitude: v.lat, longitude: v.lng }}
              title={v.name}
              description={v.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、') + '・點此查看'}
              pinColor={primary ? SESSION_TYPES[primary].solid : colors.secondary}
              tracksViewChanges={false}
              onCalloutPress={() => onSelectVenue(v.id)}
            />
          );
        })}
      </MapView>
      {updateFailed || hidden > 0 ? (
        <View style={styles.notices} pointerEvents="box-none">
          {updateFailed ? (
            <View
              accessibilityLiveRegion="polite"
              style={[styles.notice, styles.failed, { backgroundColor: colors.warningBg, borderColor: colors.warningText }]}>
              <AppText variant="caption" color="warningText" style={styles.failedText}>
                {MAP_UPDATE_FAILED_TEXT}
              </AppText>
              {onRetryUpdate ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="重試"
                  accessibilityHint="重新查詢地圖範圍內的場地"
                  onPress={onRetryUpdate}
                  style={({ pressed }) => [styles.retry, { borderColor: colors.warningText, opacity: pressed ? 0.7 : 1 }]}>
                  <AppText variant="captionStrong" color="warningText">
                    重試
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {hidden > 0 ? (
            <View style={[styles.notice, { backgroundColor: colors.card }]}>
              <AppText variant="caption">
                範圍內有 {venues.length} 個場地，只顯示前 {MAX_MARKERS} 個，請放大地圖。
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: Radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  // 提示疊在地圖上方；空白處 box-none，不擋住拖動地圖
  notices: { position: 'absolute', left: Spacing.sm, right: Spacing.sm, top: Spacing.sm, gap: Spacing.xs },
  notice: { padding: Spacing.sm, borderRadius: Radius.sm },
  failed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.xs,
    borderWidth: StyleSheet.hairlineWidth,
  },
  failedText: { flex: 1 },
  retry: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
