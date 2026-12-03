/**
 * CSV 匯入預覽的地圖（react-native-maps；iOS 為 Apple Maps，免 API key，Expo Go 可用）：
 * 把可以匯入的列標在地圖上，一眼看出座標有沒有寫錯（跑到海上、別的縣市、經緯度寫反）。
 * - 點的數量由 importMapPoints 限制在 150 個以內；標記靜態、tracksViewChanges={false}（畫太多手機會卡）
 * - 初始範圍包住所有點（regionForPoints），只在打開時決定一次，之後由手指操作
 * - 只能看，不能拖：位置要改，等匯入後在場地管理頁「改位置」
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, type Region } from 'react-native-maps';

import { Radius } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { regionForPoints } from '@/lib/geo';

import type { ImportPreviewMapProps } from './ImportPreviewMap.types';
import { TAICHUNG_CENTER } from './LocationPicker.types';

export function ImportPreviewMap({ points, height }: ImportPreviewMapProps) {
  const { colors } = useAppTheme();
  const [initialRegion] = useState<Region>(
    () =>
      regionForPoints(points) ?? {
        latitude: TAICHUNG_CENTER.lat,
        longitude: TAICHUNG_CENTER.lng,
        latitudeDelta: 0.08,
        longitudeDelta: 0.08,
      },
  );

  return (
    <View style={[styles.wrap, { height, borderColor: colors.border }]}>
      <MapView
        style={StyleSheet.absoluteFill}
        initialRegion={initialRegion}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsPointsOfInterests={false}
        accessibilityLabel={`地圖：標出 ${points.length} 個要匯入的場地`}>
        {points.map((p) => (
          <Marker
            key={p.rowNo}
            coordinate={{ latitude: p.lat, longitude: p.lng }}
            title={p.name}
            description={`第 ${p.rowNo} 列`}
            pinColor={colors.primary}
            tracksViewChanges={false}
          />
        ))}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: Radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
});
