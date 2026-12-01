/**
 * 縣市圖下方的標記狀態：載入中／沒有符合的場地／地圖上有幾個場地；載入失敗時顯示錯誤與重試；
 * 超過標記上限時說明只畫前 N 個（不默默少畫）。
 */
import { AppText } from '@/components/common/AppText';
import { ErrorState } from '@/components/common/StateViews';
import { SESSION_TYPES, type DistrictTileType } from '@/constants/kinds';

interface MapMarkerStatusProps {
  countyName: string;
  tile: DistrictTileType | null;
  count: number;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  loadingMore: boolean;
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
        ? `${countyName}目前沒有收錄「${SESSION_TYPES[tile].label}」的場地`
        : `${countyName}目前沒有可標在地圖上的場地`
      : `地圖上有 ${count} 個場地${loadingMore ? '（載入中）' : ''}；有數字的圓圈代表這一帶有好幾個，點一下可放大`;
  return (
    <>
      <AppText variant="caption" color="textSecondary" tabular accessibilityLiveRegion="polite">
        {text}
      </AppText>
      {truncated ? (
        <AppText variant="caption" color="textSecondary">
          {`場地太多，地圖只畫前 ${maxMarkers} 個；完整清單請點下方鄉鎮市區或用「找攤位」。`}
        </AppText>
      ) : null}
    </>
  );
}
