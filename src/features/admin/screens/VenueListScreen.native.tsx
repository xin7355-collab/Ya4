/**
 * 管理模式「場地清單」（路由 /manage；只在 iOS／Android，網頁版 VenueListScreen.tsx 導回首頁，ADR-0003）。
 * - 一次 30 筆，按「載入更多」才讀下一頁（免費方案：不一次載入全部）
 * - 搜尋停止打字 350ms 才送出；換篩選或搜尋字時，上一個請求會被取消（listVenues 有傳 signal）
 * - 「要處理」篩選（缺資料、位置要確認）在伺服器做，分頁才正確（在手機上篩會漏掉後面幾頁的場地）
 * 每列顯示營業時段／攤位費／招商是否在 30 天內確認過；點進去補資料。
 * - 網址參數 status、needs：打開時先篩好（CSV 匯入結果的「看草稿」、管理首頁提醒的「看位置要確認的場地」）；
 *   之後照手動選的篩選。看不懂的值當成沒帶（venueListFiltersFromParams）
 * - 篩「草稿」時清單上方多一顆「一次發佈草稿」（勾選後一次發佈，ADR-0014 補充二十二）
 * - 只列「管理的縣市」的場地（#183）：上方可以直接換縣市（和管理首頁同一個設定），換了就是另一份查詢；
 *   狀態、要處理、搜尋字都保留
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl } from 'react-native';

import { AdminVenueRow } from '@/components/admin/AdminVenueRow';
import { ChoiceChips, type ChoiceOption } from '@/components/admin/ChoiceChips';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { CirclePlus, Eye, Search } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { TextField } from '@/components/common/TextField';
import { AdminCountyPicker } from '@/features/admin/AdminCountyPicker';
import { AdminErrorCard } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenueList, type VenueListFilters } from '@/features/admin/useAdmin';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import {
  NEEDS_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  VENUE_LIST_QUERY_MAX,
  clampVenueListQuery,
  venueListEmptyText,
  venueListFiltersFromParams,
  venueListSummary,
  type ListStatusFilter,
  type NeedsFilter,
} from '@/lib/adminVenueList';
import { useAdminCountyCode } from '@/store/adminCounty';

// ChoiceChips 的值要是字串：「全部」（null）在畫面上用 'all' 代表
type StatusChoice = ListStatusFilter | 'all';
type NeedsChoice = NeedsFilter | 'all';
const STATUS_CHOICES: readonly ChoiceOption<StatusChoice>[] = STATUS_FILTER_OPTIONS.map((o) => ({
  value: o.value ?? 'all',
  label: o.label,
}));
const NEEDS_CHOICES: readonly ChoiceOption<NeedsChoice>[] = NEEDS_FILTER_OPTIONS.map((o) => ({
  value: o.value ?? 'all',
  label: o.label,
}));

export default function VenueListScreen() {
  return (
    <AdminGate title="場地清單" needs="管理場地">
      <VenueListContent />
    </AdminGate>
  );
}

function VenueListContent() {
  const params = useLocalSearchParams<{ status?: string; needs?: string }>();
  // 只在打開時讀一次網址參數：之後手動換篩選，不會被參數蓋回去
  const [initial] = useState(() => venueListFiltersFromParams(params));
  const [status, setStatus] = useState<StatusChoice>(initial.status ?? 'all');
  const [needs, setNeeds] = useState<NeedsChoice>(initial.needs ?? 'all');
  const [text, setText] = useState('');
  const [pulling, setPulling] = useState(false);
  const query = clampVenueListQuery(useDebouncedValue(text, 350));
  const countyCode = useAdminCountyCode();
  const filters: VenueListFilters = {
    countyCode,
    status: status === 'all' ? null : status,
    needs: needs === 'all' ? null : needs,
    query,
  };
  const list = useAdminVenueList(true, filters);
  const filtered = filters.status !== null || filters.needs !== null || query !== '';

  // 下拉重新整理只在使用者拉的時候轉圈；新增時段後回來的背景重讀不轉（isRefetching 會誤觸）
  const onRefresh = () => {
    setPulling(true);
    void list.refetch().finally(() => setPulling(false));
  };

  let body;
  if (list.isPending) {
    body = <ListSkeleton rows={4} />;
  } else if (list.items.length === 0 && list.isError) {
    body = <AdminErrorCard error={list.error} action="load" onRetry={() => void list.refetch()} />;
  } else if (list.items.length === 0) {
    body = filtered ? (
      <EmptyState icon={Search} {...venueListEmptyText(filters)} />
    ) : (
      <EmptyState
        title="還沒有場地"
        message="示意資料不會出現在這裡。先新增第一個場地。"
        action={<Button label="新增場地" icon={CirclePlus} onPress={() => router.push('/new-venue')} />}
      />
    );
  } else {
    body = (
      <>
        <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite" tabular>
          {venueListSummary(list.total ?? list.items.length, filters)}
        </AppText>
        {list.isRefetchError ? (
          <AdminErrorCard error={list.error} action="load" onRetry={() => void list.refetch()} />
        ) : null}
        {filters.status === 'draft' ? (
          <Button
            label="一次發佈草稿"
            icon={Eye}
            variant="outline"
            accessibilityHint="勾選要公開的草稿，一次發佈最多 50 個"
            onPress={() => router.push('/manage/publish')}
          />
        ) : null}
        {list.items.map((item) => (
          <AdminVenueRow
            key={item.id}
            item={item}
            onPress={() => router.push({ pathname: '/manage/[id]', params: { id: item.id } })}
          />
        ))}
        {list.isFetchNextPageError ? (
          <AdminErrorCard error={list.error} action="load" onRetry={() => void list.fetchNextPage()} />
        ) : list.hasNextPage ? (
          <Button
            label={`載入更多（已顯示 ${list.items.length}／${list.total ?? '?'}）`}
            variant="outline"
            loading={list.isFetchingNextPage}
            onPress={() => void list.fetchNextPage()}
          />
        ) : null}
      </>
    );
  }

  return (
    <Screen
      scrollProps={{
        keyboardDismissMode: 'on-drag',
        refreshControl: <RefreshControl refreshing={pulling} onRefresh={onRefresh} />,
      }}>
      <AppText variant="title" accessibilityRole="header">
        場地清單
      </AppText>
      <AdminCountyPicker />
      <TextField
        label="搜尋名稱、別名、地址或代碼"
        placeholder="例：第五市場、東區、k7m2q9xa"
        value={text}
        onChangeText={setText}
        maxLength={VENUE_LIST_QUERY_MAX}
        returnKeyType="search"
        clearButtonMode="while-editing"
        autoCorrect={false}
        autoCapitalize="none"
      />
      <ChoiceChips label="狀態" options={STATUS_CHOICES} value={status} onChange={setStatus} />
      <ChoiceChips
        label="要處理"
        options={NEEDS_CHOICES}
        value={needs}
        onChange={setNeeds}
        hint="「要補」＝還沒有資料，或超過 30 天沒確認；「位置要確認」＝位置在行政區界外，系統先歸到最近的區。"
      />
      {body}
    </Screen>
  );
}
