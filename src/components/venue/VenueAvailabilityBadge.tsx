/**
 * 場地營業狀態徽章：暫停營業／已歇業／已下架（場地頁標題列、收藏清單、搜尋結果）。
 * 文字來自 src/lib/venueStatus.ts（和測試同一份），顏色與圖示來自 VENUE_AVAILABILITY；圖示＋文字並用，不只靠顏色。
 */
import { Badge } from '@/components/common/Badge';
import { VENUE_AVAILABILITY } from '@/constants/kinds';
import { FAVORITE_AVAILABILITY_LABEL, type ClosedVenueStatus } from '@/lib/venueStatus';

export function VenueAvailabilityBadge({ availability }: { availability: ClosedVenueStatus | 'unlisted' }) {
  const meta = VENUE_AVAILABILITY[availability];
  const label = FAVORITE_AVAILABILITY_LABEL[availability];
  return <Badge label={label} icon={meta.icon} color={meta.solid} accessibilityLabel={`營業狀態：${label}`} />;
}
