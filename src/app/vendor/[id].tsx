/**
 * P2 佔位：攤商頁（vendors，需認領/下架機制）。
 */
import {
  Store,
} from '@/components/common/icons';

import { Screen } from '@/components/common/Screen';
import { EmptyState } from '@/components/common/StateViews';

export default function VendorPlaceholder() {
  return (
    <Screen>
      <EmptyState
        icon={Store}
        title="攤商頁面規劃中（Phase 2）"
        message="攤商名錄將在第二階段推出，並提供攤商認領與下架機制。"
      />
    </Screen>
  );
}
