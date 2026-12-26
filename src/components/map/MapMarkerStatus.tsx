/**
 * 縣市圖下方的標記狀態：載入中／沒有符合的場地／地圖上有幾個場地；載入失敗時顯示錯誤與重試；
 * 超過標記上限時說明只畫前 N 個（不默默少畫）。
 *
 * 每一句自己一行、從載入中就在：標記是最後才回來的（一頁 50 個，最多抓三頁），這時下面的鄉鎮市區清單已經可以點了。
 * 以前圓圈的說明接在件數後面、「場地太多」等載完才出現，臺南市、高雄市、新北市的清單會再往下推 19＋54 像素——
 * 差不多一列，正要點的人會點到隔壁那一區（2026-12-26）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ErrorState } from '@/components/common/StateViews';
import { SESSION_TYPES, type DistrictTileType } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';

interface MapMarkerStatusProps {
  countyName: string;
  tile: DistrictTileType | null;
  count: number;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  loadingMore: boolean;
  /** 場地比標記上限多。呼叫端知道件數時就先算好，不等標記載完 */
  truncated: boolean;
  maxMarkers: number;
  onRetry: () => void;
}

export function MapMarkerStatus({
  countyName,
  tile,
  count,
  isPending,
  isError,
  error,
  loadingMore,
  truncated,
  maxMarkers,
  onRetry,
}: MapMarkerStatusProps) {
  if (isError) return <ErrorState title="場地標記載入失敗" error={error} onRetry={onRetry} />;
  const text = isPending
    ? '場地標記載入中…'
    : count === 0
      ? tile
        ? `${countyName}目前沒有「${SESSION_TYPES[tile].label}」的資料`
        : `${countyName}目前沒有可標在地圖上的場地`
      : `地圖上有 ${count} 個場地${loadingMore ? '（載入中）' : ''}`;
  return (
    <View style={styles.lines}>
      <AppText variant="caption" color="textSecondary" tabular accessibilityLiveRegion="polite">
        {text}
      </AppText>
      {isPending || count > 0 ? (
        <AppText variant="caption" color="textSecondary">
          有數字的圓圈代表這一帶有好幾個，點一下可放大。
        </AppText>
      ) : null}
      {truncated ? (
        <AppText variant="caption" color="textSecondary">
          {`場地太多，地圖只畫前 ${maxMarkers} 個；完整清單請點下方鄉鎮市區或用「找攤位」。`}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  lines: { gap: Spacing.xs },
});
