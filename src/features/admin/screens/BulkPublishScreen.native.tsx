/**
 * 管理模式「一次發佈草稿」（路由 /manage/publish；只在 iOS／Android，網頁版 BulkPublishScreen.tsx 導回首頁，ADR-0003）。
 * 列出草稿（一次 50 個，最近更新的在前），勾選要公開的，按底部的「發佈 N 個場地」→ 確認 → 一次請求送出
 * （ADR-0014 補充二十二；規則在 src/lib/adminBulkPublish.ts）。
 *
 * - 預設一個都不勾：發佈＝對外公開，要看過再勾。「全選可以發佈的」一次勾滿（最多 50 個）。
 * - 每一列右邊的「打開」到場地管理頁看內容、補資料；回來時勾選還在（這個畫面沒有離開堆疊）。
 * - 送出不自動重試；不管成功失敗，清單都會重新讀取（發佈了的從草稿消失，沒發佈的版本號是最新的）。
 * - 結果逐個列出：沒發佈的在前、寫伺服器的原因，可以打開那個場地處理。
 * - 只列「管理的縣市」的草稿（#183），畫面上寫出是哪個縣市；這一頁不能換縣市（勾到一半換，勾選會跟清單對不起來），
 *   要換回管理首頁或場地清單。
 */
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, StyleSheet, View } from 'react-native';

import { BulkPublishBar } from '@/components/admin/BulkPublishBar';
import { BulkPublishResultCard } from '@/components/admin/BulkPublishResultCard';
import { PublishDraftRow } from '@/components/admin/PublishDraftRow';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, List, ListChecks } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { Spacing } from '@/constants/theme';
import { adminCountyName } from '@/features/admin/adminCounty';
import { AdminCountyNote } from '@/features/admin/AdminCountyPicker';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useDraftVenues, usePublishVenues } from '@/features/admin/useAdmin';
import {
  bulkPublishConfirmCopy,
  bulkPublishErrorInfo,
  bulkPublishRows,
  draftListSummary,
  publishCandidates,
  publishPicks,
  publishRequest,
  selectAllPublishable,
  selectionState,
  summarizeBulkPublish,
  togglePublishPick,
  type PublishPick,
} from '@/lib/adminBulkPublish';
import { useAdminCountyCode } from '@/store/adminCounty';

export default function BulkPublishScreen() {
  return (
    <AdminGate title="一次發佈草稿" needs="發佈場地">
      <BulkPublishContent />
    </AdminGate>
  );
}

function BulkPublishContent() {
  const countyCode = useAdminCountyCode();
  const drafts = useDraftVenues(true, countyCode);
  const publish = usePublishVenues();
  const [selected, setSelected] = useState<readonly string[]>([]);
  // 送出那一刻勾的場地（名稱、代碼）：結果畫面要列名稱，失敗的伺服器只回傳 id
  const [sent, setSent] = useState<readonly PublishPick[]>([]);
  const [pulling, setPulling] = useState(false);
  // 確認對話框開著時再按一次不會疊第二個
  const asking = useRef(false);

  const candidates = useMemo(() => publishCandidates(drafts.items), [drafts.items]);
  const state = selectionState(candidates, selected);
  const picks = publishPicks(candidates, selected);
  const busy = publish.isPending;
  const checked = new Set(selected);
  const openVenue = (id: string) => router.push({ pathname: '/manage/[id]', params: { id } });

  // 下拉重新整理只在使用者拉的時候轉圈（發佈後的背景重讀不轉）
  const onRefresh = () => {
    setPulling(true);
    void drafts.refetch().finally(() => setPulling(false));
  };
  const update = (next: readonly string[]) => {
    setSelected(next);
    if (publish.isError) publish.reset();
  };
  const submit = () => {
    if (picks.length === 0 || busy || asking.current) return;
    const copy = bulkPublishConfirmCopy(picks);
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    Alert.alert(
      copy.title,
      copy.message,
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: copy.confirmLabel,
          onPress: () => {
            done();
            setSent(picks);
            publish.mutate(publishRequest(picks));
          },
        },
      ],
      // Android 點對話框外面也算關掉
      { cancelable: true, onDismiss: done },
    );
  };

  if (publish.data) {
    return (
      <Screen>
        <BulkPublishResultCard
          summary={summarizeBulkPublish(publish.data)}
          rows={bulkPublishRows(publish.data, sent)}
          onOpenVenue={openVenue}
          onBackToList={() => {
            publish.reset();
            setSelected([]);
          }}
        />
      </Screen>
    );
  }

  const refreshControl = <RefreshControl refreshing={pulling} onRefresh={onRefresh} />;
  if (drafts.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  }
  if (drafts.items.length === 0 && drafts.isError) {
    return (
      <Screen>
        <AdminErrorCard error={drafts.error} action="load" onRetry={() => void drafts.refetch()} />
      </Screen>
    );
  }
  if (drafts.items.length === 0) {
    return (
      <Screen scrollProps={{ refreshControl }}>
        <EmptyState
          icon={CircleCheck}
          title={`${adminCountyName(countyCode)}沒有草稿`}
          message="這個縣市新增或匯入的場地都已經發佈了。別的縣市的草稿，回管理首頁按「換縣市」。示意資料不會出現在這裡。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }

  const errorInfo = publish.error ? bulkPublishErrorInfo(publish.error) : null;
  return (
    <Screen
      scrollProps={{ refreshControl }}
      footer={
        <BulkPublishBar
          picked={picks.length}
          atMax={state.atMax}
          busy={busy}
          error={errorInfo?.message || null}
          errorAction={errorInfo?.signOut ? <ReLoginButton /> : null}
          onSubmit={submit}
        />
      }>
      <AdminCountyNote />
      <Card>
        <View style={styles.box}>
          <AppText variant="body">
            勾選要公開的場地，按最下面的「發佈」。發佈後所有人都看得到：地圖、找攤位、搜尋與場地頁都會出現。
          </AppText>
          <AppText variant="caption" color="textSecondary">
            每一列標出時段、攤費、招商缺什麼；要先看內容或補資料，按那一列的「打開」。位置還沒確認的不能勾；合法性未查證的可以發佈，卡片與場地頁會標「合法性未查證」。
          </AppText>
        </View>
      </Card>
      <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite" tabular>
        {draftListSummary(drafts.total ?? drafts.items.length, candidates)}
      </AppText>
      {drafts.isRefetchError ? (
        <AdminErrorCard error={drafts.error} action="load" onRetry={() => void drafts.refetch()} />
      ) : null}
      <Button
        label={state.toggleAllLabel}
        icon={ListChecks}
        variant="outline"
        disabled={busy || state.publishable === 0}
        onPress={() => update(state.full ? [] : selectAllPublishable(candidates, selected))}
      />
      {candidates.map((c) => {
        const isChecked = checked.has(c.item.id);
        return (
          <PublishDraftRow
            key={c.item.id}
            candidate={c}
            checked={isChecked}
            disabled={busy || (!isChecked && state.atMax)}
            onToggle={() => update(togglePublishPick(candidates, selected, c.item.id))}
            onOpen={() => openVenue(c.item.id)}
          />
        );
      })}
      {drafts.isFetchNextPageError ? (
        <AdminErrorCard error={drafts.error} action="load" onRetry={() => void drafts.fetchNextPage()} />
      ) : drafts.hasNextPage ? (
        <Button
          label={`再列出 50 個（已列出 ${drafts.items.length}／${drafts.total ?? '?'}）`}
          variant="outline"
          loading={drafts.isFetchingNextPage}
          onPress={() => void drafts.fetchNextPage()}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
});
