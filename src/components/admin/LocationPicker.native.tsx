/**
 * 新增場地、改位置的地圖選點（react-native-maps；iOS 為 Apple Maps，免 API key，Expo Go 可用）。
 * - 點地圖放標記、長按標記可以拖動微調；先放大地圖再點比較準
 * - 改位置時另畫一個淡灰色、不能拖的「原本的位置」：看得出要從哪裡移到哪裡；
 *   不能拖是為了不讓人把原本的標記當成新位置拖走（新位置一定是另外放的標記）
 * - 「用目前位置」「貼上座標」改變位置時（focus 換成新物件）地圖移過去並放大
 * - 不在 onRegionChangeComplete 自動取地圖中心：iOS 的 Apple Maps 分不出是手指移動還是程式移動，
 *   一打開畫面就會把預設的地圖中心當成場地位置；一定要明確點選
 * - 還沒選位置時框住 area（新增場地＝管理的縣市），沒給就框住臺灣本島
 */
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import MapView, { Marker, type MapPressEvent, type MarkerDragStartEndEvent } from 'react-native-maps';

import { Radius } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { PICK_ZOOM_DELTA, TAIWAN_REGION, type LocationPickerProps } from './LocationPicker.types';

export function LocationPicker({ value, focus, height, reference, area, onPick }: LocationPickerProps) {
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

  // 打開畫面時的範圍：已選的位置 → 原本的位置（改位置）放大到街道；都沒有就框住 area（管理的縣市）→ 臺灣本島
  const center = value ?? reference ?? null;

  return (
    <View style={[styles.wrap, { height, borderColor: colors.border }]}>
      <MapView
        ref={map}
        style={StyleSheet.absoluteFill}
        initialRegion={
          center
            ? { latitude: center.lat, longitude: center.lng, latitudeDelta: PICK_ZOOM_DELTA, longitudeDelta: PICK_ZOOM_DELTA }
            : (area ?? TAIWAN_REGION)
        }
        onPress={pick}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        accessibilityLabel={reference ? '地圖：點一下放上新的場地位置' : '地圖：點一下放上場地位置'}>
        {reference ? (
          <Marker
            coordinate={{ latitude: reference.lat, longitude: reference.lng }}
            pinColor={colors.legalUnknown}
            opacity={0.6}
            zIndex={0}
            title="原本的位置"
            description="不能拖動；請在地圖上點新的位置"
          />
        ) : null}
        {value ? (
          <Marker
            coordinate={{ latitude: value.lat, longitude: value.lng }}
            draggable
            onDragEnd={pick}
            pinColor={colors.primary}
            zIndex={1}
            title={reference ? '新的位置' : '場地位置'}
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
