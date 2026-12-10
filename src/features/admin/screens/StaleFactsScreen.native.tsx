/**
 * 管理模式「待更新清單」（路由 /manage/stale；只在 iOS／Android，網頁版 StaleFactsScreen.tsx 導回首頁，ADR-0003）。
 * 跨場地列出該重新確認的那幾筆（營業時段、攤位費、招商、場地基本資料），最久沒確認的在前。
 * 哪些要列、怎麼排只由伺服器決定（admin_stale_facts，與管理首頁的「待更新」數同一份），App 不自己算。
 * - 一次 30 筆，按「載入更多」才讀下一頁（免費方案：不一次載入全部）
 * - 換類別時，篩選按鈕上的數量沿用上一個類別讀到的（四類數量不受篩選影響），清單先顯示骨架；
 *   不然每換一次，按鈕的字就會「時段 5 → 時段 → 時段 5」跳一下
 * - 點一下打開場地管理頁，在那裡看過內容再確認或修改；這裡不直接確認（確認畫面不預設勾選）
 * - 在管理頁確認或修改之後，這份清單跟著重新讀（invalidateAfterWrite），按返回就是最新的
 * - 只列「管理的縣市」（#183），畫面上寫出是哪個縣市；這一頁不能換縣市（換類別時沿用上一份數字，
 *   換縣市會先閃出別的縣市的數字），要換回管理首頁或場地清單
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';

import { ChoiceChips, type ChoiceOption } from '@/components/admin/ChoiceChips';
import { StaleFactRow } from '@/components/admin/StaleFactRow';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { Spacing } from '@/constants/theme';
import { AdminCountyNote } from '@/features/admin/AdminCountyPicker';
import { AdminErrorCard } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useStaleFacts } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import {
  staleEmptyText,
  staleFactKey,
  staleFilterOptions,
  staleIntro,
  staleSummary,
  type StaleFactType,
} from '@/lib/adminStaleFacts';
import { useAdminCountyCode } from '@/store/adminCounty';

// ChoiceChips 的值要是字串：「全部」（null）在畫面上用 'all' 代表
type FilterChoice = StaleFactType | 'all';

export default function StaleFactsScreen() {
  return (
    <AdminGate title="待更新清單" needs="管理場地">
      <StaleFactsContent />
    </AdminGate>
  );
}

function StaleFactsContent() {
  const [choice, setChoice] = useState<FilterChoice>('all');
  const [pulling, setPulling] = useState(false);
  const factType = choice === 'all' ? null : choice;
  const list = useStaleFacts(true, factType, useAdminCountyCode());
  const options: readonly ChoiceOption<FilterChoice>[] = staleFilterOptions(list.counts).map((o) => ({
    value: o.value ?? 'all',
    label: o.label,
  }));
  // 「幾天沒確認」只看日期：換日時更新的共用時鐘
  const now = useClock('day');

  // 下拉重新整理只在使用者拉的時候轉圈；從管理頁回來的背景重讀不轉（isRefetching 會誤觸）
  const onRefresh = () => {
    setPulling(true);
    void list.refetch().finally(() => setPulling(false));
  };

  let body;
  if (list.isPending || list.isPlaceholderData) {
    // 暫時資料是上一個類別的清單：只拿來顯示按鈕上的數量，清單本身等新的讀到
    body = <ListSkeleton rows={4} />;
  } else if (list.items.length === 0 && list.isError) {
    body = <AdminErrorCard error={list.error} action="load" onRetry={() => void list.refetch()} />;
  } else if (list.items.length === 0) {
    const empty = staleEmptyText(factType, list.dueDays);
    body = <EmptyState icon={CircleCheck} title={empty.title} message={empty.message} />;
  } else {
    body = (
      <>
        <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite" tabular>
          {staleSummary(list.total ?? list.items.length, factType)}
        </AppText>
        {list.isRefetchError ? (
          <AdminErrorCard error={list.error} action="load" onRetry={() => void list.refetch()} />
        ) : null}
        {list.items.map((item) => (
          <StaleFactRow
            key={staleFactKey(item)}
            item={item}
            now={now}
            onPress={() => router.push({ pathname: '/manage/[id]', params: { id: item.venueId } })}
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

  const intro = list.dueDays ? staleIntro(list.dueDays) : null;
  return (
    <Screen scrollProps={{ refreshControl: <RefreshControl refreshing={pulling} onRefresh={onRefresh} /> }}>
      <AppText variant="title" accessibilityRole="header">
        待更新清單
      </AppText>
      <AdminCountyNote />
      {intro ? (
        <Card>
          <View style={styles.intro}>
            <AppText variant="body">{intro[0]}</AppText>
            {intro.slice(1).map((line) => (
              <AppText key={line} variant="caption" color="textSecondary">
                {line}
              </AppText>
            ))}
          </View>
        </Card>
      ) : null}
      <ChoiceChips label="類別" options={options} value={choice} onChange={setChoice} />
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { gap: Spacing.sm },
});
