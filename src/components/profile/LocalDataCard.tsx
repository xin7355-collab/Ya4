/**
 * 「我的 → 本機資料」（APP_SPEC §4.9）：匿名使用統計的開關與重設 ID（ADR-0008），以及清除快取、清除收藏。
 * 兩個清除各自確認（ConfirmActionRow）；清除快取不會清掉收藏（收藏存在另一張表，見 clearQueryCache）。
 */
import { Card } from '@/components/common/Card';
import { RefreshCw, Trash2 } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { useClearCache, useClearFavorites } from '@/features/profile/useClearLocalData';
import { CLEAR_CACHE_TITLE, CLEAR_FAVORITES_TITLE } from '@/lib/localData';

import { AnalyticsSettings } from './AnalyticsSettings';
import { ConfirmActionRow } from './ConfirmActionRow';

export function LocalDataCard() {
  const cache = useClearCache();
  const favorites = useClearFavorites();
  return (
    <Card>
      <SectionHeader title="本機資料" />
      <AnalyticsSettings />
      <ConfirmActionRow icon={RefreshCw} title={CLEAR_CACHE_TITLE} view={cache.view} onConfirm={cache.run} />
      <ConfirmActionRow icon={Trash2} title={CLEAR_FAVORITES_TITLE} view={favorites.view} onConfirm={favorites.run} />
    </Card>
  );
}
