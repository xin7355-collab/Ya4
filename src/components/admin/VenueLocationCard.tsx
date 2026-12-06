/**
 * 場地管理頁的「位置」：座標與行政區、位置要確認時的說明與「位置沒錯」、「改位置」與「改行政區」入口。
 * 位置要確認有兩種：在行政區界外（系統先歸到最近的區），或匯入時的位置是估計的（確認前不能發佈）；
 * 是哪一種要另外讀定位方式（info），還沒讀到時說明用兩種都適用的那一句（src/lib/adminVenueLocation.ts）。
 * 估計的位置（還沒讀到是哪一種時也一樣）按「位置沒錯」之前由畫面跳確認對話框（按下去就能發佈）。
 * （位置沒錯、區不對時用「改行政區」：人工指定，或改回依位置自動判定）。
 * 「位置沒錯」只清掉「位置要確認」（位置與行政區都不動），在區界外的不跳確認對話框；按過之後按鈕收起來，換成確認好的說明
 * （重新整理之前，畫面上的資料還是按之前的，不讓人再按一次、被版本號擋下）。
 * LocationAcceptBlock 也給「改位置」的成功畫面用（存好之後還在區界外，不必回管理頁找按鈕）。
 * 「位置沒錯」還在送的時候不能按「改位置」「改行政區」：那兩個畫面記下打開時的版本號，可能記到確認之前的，
 * 送出被擋下（說被別人改過）。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, LandPlot, MapPinned } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { venueLocationNote, type VenueLocationInfo } from '@/lib/adminVenueLocation';
import { formatLatLng } from '@/lib/coordsInput';
import type { VenueDetail } from '@/types/domain';

/** 「位置沒錯」的狀態與動作，由畫面管理（送出、結果） */
export interface LocationAcceptControl {
  busy: boolean;
  /** 按過「位置沒錯」之後的說明；有的話按鈕收起來 */
  notice: string | null;
  error: string | null;
  errorAction?: ReactNode;
  onAccept: () => void;
}

export function LocationAcceptBlock({ needsReview, accept }: { needsReview: boolean; accept: LocationAcceptControl }) {
  const { colors } = useAppTheme();
  if (accept.notice) {
    return (
      <View style={styles.row} accessibilityLiveRegion="polite">
        <CircleCheck size={20} color={colors.legal} />
        <AppText variant="body" color="legal" style={styles.flex}>
          {accept.notice}
        </AppText>
      </View>
    );
  }
  if (!needsReview) return null;
  return (
    <View style={styles.box}>
      <Button
        label="位置沒錯"
        icon={CircleCheck}
        variant="secondary"
        loading={accept.busy}
        disabled={accept.busy}
        accessibilityHint="位置和行政區都確認過沒錯，首頁不再提醒這個場地；位置不會改"
        onPress={accept.onAccept}
      />
      {accept.error ? (
        <View style={styles.box}>
          <AppText variant="body" color="danger" accessibilityRole="alert">
            {accept.error}
          </AppText>
          {accept.errorAction}
        </View>
      ) : null}
    </View>
  );
}

interface Props {
  venue: Pick<VenueDetail, 'lng' | 'lat' | 'districtName' | 'needsReview'>;
  /** 定位方式與誤差（是不是估計的位置）；還沒讀到、讀不到是 undefined 或 null */
  info: VenueLocationInfo | null | undefined;
  accept: LocationAcceptControl;
  /** 「改位置」畫面 */
  onEditLocation: () => void;
  /** 「改行政區」畫面 */
  onEditDistrict: () => void;
}

export function VenueLocationCard({ venue, info, accept, onEditLocation, onEditDistrict }: Props) {
  // 按過「位置沒錯」、重新整理之前：說明換成確認好的那一句（見檔頭）
  const note = accept.notice ? null : venueLocationNote(venue, info);
  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="位置" subtitle={`${formatLatLng(venue)}（${venue.districtName}）`} />
        {note ? (
          <AppText variant="body" color="warningText">
            {note.text}
          </AppText>
        ) : null}
        <LocationAcceptBlock needsReview={venue.needsReview} accept={accept} />
        <Button
          label="改位置"
          icon={MapPinned}
          variant="outline"
          disabled={accept.busy}
          accessibilityHint="在地圖上把場地的標記移到新的位置"
          onPress={onEditLocation}
        />
        <Button
          label="改行政區"
          icon={LandPlot}
          variant="outline"
          disabled={accept.busy}
          accessibilityHint="位置沒錯、但場地屬於隔壁的區時，指定場地歸哪一區"
          onPress={onEditDistrict}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
