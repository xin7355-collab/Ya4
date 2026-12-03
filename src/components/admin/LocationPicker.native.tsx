/**
 * 新增場地的地圖選點（react-native-maps；iOS 為 Apple Maps，免 API key，Expo Go 可用）。
 * - 點地圖放標記、長按標記可以拖動微調；先放大地圖再點比較準
 * - 「用目前位置」「貼上座標」改變位置時（focus 換成新物件）地圖移過去並放大
 * - 不在 onRegionChangeComplete 自動取地圖中心：iOS 的 Apple Maps 分不出是手指移動還是程式移動，
 *   一打開畫面就會把預設的市區中心當成場地位置；一定要明確點選
 */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, type MapPressEvent, type MarkerDragStartEndEvent } from 'react-native-maps';

import { Radius } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { PICK_ZOOM_DELTA, TAICHUNG_CENTER, type LocationPickerProps } from './LocationPicker.types';

export function LocationPicker({ value, focus, height, onPick }: LocationPickerProps) {
  const { colors } = useAppTheme();
  const map = useRef<MapView>(null);

  // 只跟著 focus 移動（外部要求）；value 由點地圖改變時不移，畫面才不會在選點時被拉走
  useEffect(() => {
    if (!focus) return;
    map.current?.animateToRegion(
      { latitude: focus.lat, longitude: focus.lng, latitudeDelta: PICK_ZOOM_DELTA, longitudeDelta: PICK_ZOOM_DELTA },
      400,
    );
  }, [focus]);

  const pick = (e: MapPressEvent | MarkerDragStartEndEvent) => {
    const { latitude, longitude } = e.nativeEvent.coordinate;
    onPick({ lng: longitude, lat: latitude });
  };

  return (
    <View style={[styles.wrap, { height, borderColor: colors.border }]}>
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        initialRegion={{
          latitude: value?.lat ?? TAICHUNG_CENTER.lat,
          longitude: value?.lng ?? TAICHUNG_CENTER.lng,
          latitudeDelta: value ? PICK_ZOOM_DELTA : 0.08,
          longitudeDelta: value ? PICK_ZOOM_DELTA : 0.08,
        }}
        onPress={pick}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        accessibilityLabel="地圖：點一下放上場地位置">
        {value ? (
          <Marker
            coordinate={{ latitude: value.lat, longitude: value.lng }}
            draggable
            onDragEnd={pick}
            pinColor={colors.primary}
            title="場地位置"
            description="長按可以拖動微調"
          />
        ) : null}
      </MapView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: Radius.lg, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
});
