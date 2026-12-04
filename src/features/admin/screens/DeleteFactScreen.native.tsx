/**
 * 管理模式「刪除（建錯了）」——營業時段、攤位費方案、招商（路由 /manage/[id]/delete-fact?type=種類&fid=那一筆的 id；
 * 只在 iOS／Android，網頁版 DeleteFactScreen.tsx 導回首頁，ADR-0003）。伺服器 admin_delete_fact
 * （migration 20261204000008）再檢查一次；規則與文字在 src/lib/adminDeleteFact.ts。
 *
 * - 從場地管理頁每一筆的「刪除（建錯了）」進來（已結束、App 改不了的方案也有這顆按鈕）。
 * - 要刪的那一筆與送出的版本號都看「打開畫面時」（opened 快照）：背景重新整理不會讓畫面上的內容在手指底下換掉；
 *   別人在這之間改過（例：剛按過確認仍正確），伺服器擋下（PT409），看過最新內容再決定。
 *   前後接著的期間與「刪掉就沒有了」的提醒用最新讀到的清單（別人剛新增的也算）。
 * - 二次確認（APP_SPEC §4.10）：原因檢查通過後先跳確認對話框（紅字「刪除」），按了才送出；對話框還開著時再按送出
 *   不會再跳一個（asking）：連按兩下不會變成送兩次、第二次被「找不到」擋下。
 * - 成功畫面放在外層（done）：刪好之後管理頁資料會重新整理、那一筆讀不到了，成功畫面不能跟著「找這一筆」。
 * - 送出不自動重試（retry: false）；網路斷在半路時的錯誤訊息會說明「找不到…」代表剛才其實已經刪掉了。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { DeleteFactFormView } from '@/components/admin/DeleteFactFormView';
import { DeletedFactCard } from '@/components/admin/DeletedFactCard';
import { Button } from '@/components/common/Button';
import { CalendarX, List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useDeleteFact } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import {
  deleteFactConfirmCopy,
  deleteFactScreenTitle,
  deleteFactWarnings,
  deleteTargetSummary,
  deletedFactDone,
  findDeleteTarget,
  parseDeletableFactType,
  validateDeleteFact,
  type DeleteFactDone,
  type DeleteFactErrors,
  type DeleteTarget,
} from '@/lib/adminDeleteFact';
import { adminErrorInfo } from '@/lib/adminError';
import type { VenueDetail } from '@/types/domain';

const NO_ERRORS: DeleteFactErrors = {};

type Params = { id: string; type?: string; fid?: string };

export default function DeleteFactScreen() {
  return (
    <AdminGate title="刪除資料" needs="刪除建錯的資料">
      <DeleteFactContent />
    </AdminGate>
  );
}

function DeleteFactContent() {
  const { id, type: rawType, fid } = useLocalSearchParams<Params>();
  const type = parseDeletableFactType(rawType);
  const venue = useAdminVenue(id, true);
  const [done, setDone] = useState<DeleteFactDone | null>(null);
  const backToVenue = (venueId: string) => router.dismissTo({ pathname: '/manage/[id]', params: { id: venueId } });

  if (done) {
    return (
      <Screen>
        <DeletedFactCard done={done} onBackToVenue={() => backToVenue(done.venueId)} />
      </Screen>
    );
  }
  if (venue.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  }
  if (venue.isError && !venue.data) {
    return (
      <Screen>
        <AdminErrorCard error={venue.error} action="load" onRetry={() => void venue.refetch()} />
      </Screen>
    );
  }
  if (!venue.data) {
    return (
      <Screen>
        <EmptyState
          icon={MapPinOff}
          title="找不到這個場地"
          message="可能已經刪除或合併到別的場地。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.dismissTo('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  const target = type ? findDeleteTarget(v, type, fid) : null;
  if (!target) {
    return (
      <Screen>
        <EmptyState
          icon={CalendarX}
          title="找不到這筆資料"
          message="可能已經刪除或更正過了。回到場地管理頁看最新的資料。"
          action={<Button label="回到場地" icon={List} onPress={() => backToVenue(v.id)} />}
        />
      </Screen>
    );
  }
  // key：換一筆才重新開始；同一筆背景重新整理（版本號變了）不洗掉正在打的原因
  return <DeleteFactEditor key={`${target.type}:${target.item.id}`} venue={v} target={target} onDone={setDone} />;
}

function DeleteFactEditor({
  venue: v,
  target,
  onDone,
}: {
  venue: VenueDetail;
  target: DeleteTarget;
  onDone: (done: DeleteFactDone) => void;
}) {
  const remove = useDeleteFact();
  // 打開畫面那一刻的那一筆與場地名稱：畫面上的摘要、送出的版本號都跟它（見檔頭）
  const [opened] = useState(target);
  const [venueName] = useState(v.name);
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const asking = useRef(false);
  // 徽章（已結束／還沒開始）、幾天前確認、招商截止：每分鐘更新的共用時鐘（與場地管理頁相同）
  const now = useClock('minute');

  const validation = validateDeleteFact(opened, { reason });
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = remove.error ? adminErrorInfo(remove.error, 'delete_fact') : null;

  const changeReason = (next: string) => {
    setReason(next);
    if (remove.isError) remove.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || remove.isPending || asking.current) return;
    const request = validation.request;
    const copy = deleteFactConfirmCopy(opened, venueName, request.reason);
    asking.current = true;
    Alert.alert(
      copy.title,
      copy.message,
      [
        {
          text: '取消',
          style: 'cancel',
          onPress: () => {
            asking.current = false;
          },
        },
        {
          text: copy.confirmLabel,
          style: 'destructive',
          onPress: () => {
            asking.current = false;
            remove.mutate(request, { onSuccess: (r) => onDone(deletedFactDone(opened, r)) });
          },
        },
      ],
      // Android 點對話框外面也算取消
      {
        cancelable: true,
        onDismiss: () => {
          asking.current = false;
        },
      },
    );
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <Stack.Screen options={{ title: deleteFactScreenTitle(opened.type) }} />
      <DeleteFactFormView
        type={opened.type}
        venueName={venueName}
        summary={deleteTargetSummary(opened, now)}
        warnings={deleteFactWarnings(opened, v, now)}
        reason={reason}
        onChangeReason={changeReason}
        errors={errors}
        showErrors={showErrors}
        busy={remove.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
