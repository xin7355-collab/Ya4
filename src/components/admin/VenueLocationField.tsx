/**
 * 新增場地、改位置的「位置」：三種方式擇一，結果都顯示成同一組座標。
 * 改位置時另給原本的位置（reference）：地圖上畫成淡灰色標記，新位置要另外點。
 * 1. 點地圖（可拖動標記微調）→ 地圖選點（pin）
 * 2. 用目前位置（人在場地現場）→ 手機定位（gps）；誤差大於 30 公尺時提醒在地圖上微調
 * 3. 貼上座標（Google 地圖、Apple 地圖複製的文字或網址）→ 地圖選點（pin）
 * 地圖選點不支援 VoiceOver 操作，「貼上座標」就是替代方式。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ClipboardList, LocateFixed, MapPin } from '@/components/common/icons';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatLatLng, parsePastedCoords, roundVenueCoord, type LngLat } from '@/lib/coordsInput';
import type { PickedLocationMethod } from '@/lib/adminVenue';
import type { MapRegion } from '@/lib/geo';
import { PRECISE_LOCATION_MESSAGES, getPreciseLocation } from '@/services/location';

import { LocationPicker } from './LocationPicker';

/** 手機定位誤差超過這個值就提醒微調 */
const GPS_ACCURACY_WARN_M = 30;

interface Props {
  value: LngLat | null;
  method: PickedLocationMethod;
  onChange: (value: LngLat, method: PickedLocationMethod) => void;
  error?: string | null;
  /** 改位置：原本的位置（見 LocationPickerProps.reference） */
  reference?: LngLat | null;
  /** 新增場地：還沒選位置時地圖框住的範圍（見 LocationPickerProps.area） */
  area?: MapRegion | null;
}

export function VenueLocationField({ value, method, onChange, error, reference, area }: Props) {
  const { colors } = useAppTheme();
  /** 要求地圖移過去的位置（每次都是新物件，見 LocationPickerProps.focus） */
  const [focus, setFocus] = useState<LngLat | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; tone: 'info' | 'warning' } | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteError, setPasteError] = useState<string | null>(null);

  const moveTo = (p: LngLat, m: PickedLocationMethod, n: typeof note) => {
    onChange(p, m);
    setFocus({ lng: p.lng, lat: p.lat });
    setNote(n);
  };

  const locateHere = async () => {
    setGpsBusy(true);
    setNote(null);
    const r = await getPreciseLocation();
    setGpsBusy(false);
    if (r.status === 'granted') {
      const acc = r.coords.accuracyM;
      const rounded = acc == null ? null : Math.round(acc);
      moveTo({ lng: r.coords.lng, lat: r.coords.lat }, 'gps', {
        text:
          rounded == null
            ? '已用手機定位。'
            : rounded > GPS_ACCURACY_WARN_M
              ? `手機定位誤差約 ${rounded} 公尺，偏大：請放大地圖，點一下攤位的正確位置。`
              : `已用手機定位（誤差約 ${rounded} 公尺）。`,
        tone: rounded != null && rounded > GPS_ACCURACY_WARN_M ? 'warning' : 'info',
      });
      return;
    }
    const text =
      r.status === 'denied'
        ? PRECISE_LOCATION_MESSAGES.denied
        : r.status === 'outside_taiwan'
          ? PRECISE_LOCATION_MESSAGES.outside
          : r.message;
    setNote({ text, tone: 'warning' });
  };

  const applyPaste = () => {
    const r = parsePastedCoords(pasteText);
    if (!r.ok) {
      setPasteError(r.error);
      return;
    }
    setPasteError(null);
    setPasteOpen(false);
    setPasteText('');
    moveTo(
      { lng: r.lng, lat: r.lat },
      'pin',
      r.coarse
        ? { text: '貼上的座標小數位數少，可能差幾十公尺：請放大地圖確認標記的位置。', tone: 'warning' }
        : { text: '已套用貼上的座標。', tone: 'info' },
    );
  };

  return (
    <View style={styles.box}>
      <AppText variant="body" color="textSecondary">
        {reference
          ? '淡灰色的標記是原本的位置。點地圖放上新的位置（先放大地圖比較準），長按新的標記可以拖動微調。'
          : '點地圖放上標記（先放大地圖比較準），長按標記可以拖動微調。'}
      </AppText>
      <LocationPicker
        value={value}
        focus={focus}
        height={280}
        reference={reference}
        area={area}
        onPick={(p) => {
          onChange({ lng: roundVenueCoord(p.lng), lat: roundVenueCoord(p.lat) }, 'pin');
          setNote(null);
        }}
      />
      {/* 放不下兩顆（320pt 寬或放大字級）時各占一整行，避免「用目前位置」被斷成「用目前位／置」 */}
      <View style={styles.buttons}>
        <Button
          label="用目前位置"
          icon={LocateFixed}
          variant="outline"
          loading={gpsBusy}
          onPress={() => void locateHere()}
          style={styles.half}
          accessibilityHint="人在場地現場時使用，會要求定位權限"
        />
        <Button
          label="貼上座標"
          icon={ClipboardList}
          variant="outline"
          onPress={() => setPasteOpen((o) => !o)}
          style={styles.half}
          accessibilityHint="貼上從 Google 地圖或 Apple 地圖複製的座標或網址"
        />
      </View>
      {pasteOpen ? (
        <View style={styles.box}>
          <TextField
            label="座標或地圖網址"
            hint="例：24.13716, 120.69786（Google 地圖長按位置、點上方的數字就會複製）"
            value={pasteText}
            onChangeText={setPasteText}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={applyPaste}
            error={pasteError}
          />
          <Button label="套用座標" onPress={applyPaste} disabled={pasteText.trim().length === 0} />
        </View>
      ) : null}
      {value ? (
        <View style={styles.row} accessibilityLiveRegion="polite">
          <MapPin size={18} color={colors.primary} />
          <AppText variant="body" tabular style={styles.flex}>
            {reference ? '新的位置：' : ''}
            {formatLatLng(value)}（{method === 'gps' ? '手機定位' : '地圖選點'}）
          </AppText>
        </View>
      ) : null}
      {note ? (
        <AppText
          variant="caption"
          color={note.tone === 'warning' ? 'warningText' : 'textSecondary'}
          accessibilityRole={note.tone === 'warning' ? 'alert' : undefined}>
          {note.text}
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="caption" color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  half: { flexGrow: 1, flexBasis: 150 },
  flex: { flex: 1 },
});
