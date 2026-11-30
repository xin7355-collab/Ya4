/**
 * L3 真實地圖（react-native-maps；iOS = Apple Maps，免 API key，Expo Go 可用）。
 * - 標記用靜態 pin、tracksViewChanges={false}；畫面上限 150 個
 * - onRegionChangeComplete debounce 400ms 後回報 bbox
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';

import { AppText } from '@/components/common/AppText';
import { SESSION_TYPES } from '@/constants/kinds';
import { Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { bboxOfPoints, regionToBBox } from '@/lib/geo';

import { MAX_MARKERS, REGION_DEBOUNCE_MS, type VenueMapProps } from './VenueMap.types';

const MIN_DELTA = 0.02;

export function VenueMap({ venues, center, height, onBBoxChange, onSelectVenue }: VenueMapProps) {
  const { colors } = useAppTheme();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const handleRegionChange = useCallback(
    (region: Region) => {
      if (!onBBoxChange) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => onBBoxChange(regionToBBox(region)), REGION_DEBOUNCE_MS);
    },
    [onBBoxChange],
  );

  const shown = venues.slice(0, MAX_MARKERS);

  return (
    <View style={[styles.wrap, { height, borderColor: colors.border }]}>
      <MapView
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        onRegionChangeComplete={handleRegionChange}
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
      {venues.length > MAX_MARKERS ? (
        <View style={[styles.banner, { backgroundColor: colors.card }]}>
          <AppText variant="caption">
            範圍內有 {venues.length} 個場地，只顯示前 {MAX_MARKERS} 個，請放大地圖。
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: Radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  banner: {
    position: 'absolute',
    left: Spacing.sm,
    right: Spacing.sm,
    top: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
  },
});
