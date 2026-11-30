/**
 * P3 佔位：活動／宮廟慶典（event_series / event_occurrences）。
 */
import {
  CalendarClock,
} from '@/components/common/icons';

import { Screen } from '@/components/common/Screen';
import { EmptyState } from '@/components/common/StateViews';

export default function EventPlaceholder() {
  return (
    <Screen>
      <EmptyState
        icon={CalendarClock}
        title="活動頁面規劃中（Phase 3）"
        message="宮廟慶典、遶境與活動招商的日期與攤位資訊，將在第三階段推出。"
      />
    </Screen>
  );
}
