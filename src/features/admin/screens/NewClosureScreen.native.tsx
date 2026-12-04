/**
 * 管理模式「新增休市」（路由 /manage/[id]/new-closure；只在 iOS／Android，網頁版 NewClosureScreen.tsx 導回首頁，ADR-0003）。
 * 春節、颱風、整修、節慶這種整個場地不開的日子：場地頁的營業時段下面列出今天起 60 天內的休市，休市當天標「今天休市」
 * （APP_SPEC §4.4）。以前 App 沒有地方登錄，只能請 Claude 改資料庫。
 *
 * - 走 admin_add_closure（migration 20261204000009）；規則與文字在 src/lib/adminClosure.ts，伺服器再檢查一次。
 * - 重疊檢查用最新讀到的休市清單（venue.data.closures，不用打開時的快照）：別人剛新增的也算；斷線但其實已經新增好時，
 *   重新整理後的清單就有剛才那一段，表單會直接說重疊了（與 adminErrorInfo 'add_closure' 的說明對得上）。
 *   表單內容是自己的 state，背景重新整理不會洗掉正在打的字。
 * - 成功畫面放在外層（saved）：「再新增一段」換一個新的表單（key 換掉，舊的字與錯誤一起清掉）。
 * - 送出不自動重試（retry: false）；按了送出、還在送的時候再按不會送第二次（busy 時按鈕停用＋isPending 檢查）。
 * - 「今天」用每天更新的共用時鐘（useClock('day')，ADR-0015）：過了午夜，已經過了、一年以後的判斷跟著換。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AddedClosureCard } from '@/components/admin/AddedClosureCard';
import { ClosureFormView } from '@/components/admin/ClosureFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAddClosure, useAdminVenue } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import {
  addedClosureDone,
  closureDateHints,
  closurePreview,
  closureWarnings,
  countClosureErrors,
  emptyClosureForm,
  validateClosureForm,
  type AddedClosureDone,
  type ClosureErrors,
  type ClosureForm,
} from '@/lib/adminClosure';
import { adminErrorInfo } from '@/lib/adminError';
import { taipeiToday } from '@/lib/datetime';
import type { VenueClosure } from '@/types/domain';

const NO_ERRORS: ClosureErrors = {};
const NO_CLOSURES: readonly VenueClosure[] = [];

export default function NewClosureScreen() {
  return (
    <AdminGate title="新增休市" needs="登錄場地的休市">
      <NewClosureContent />
    </AdminGate>
  );
}

function NewClosureContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [saved, setSaved] = useState<{ done: AddedClosureDone; venueName: string } | null>(null);
  // 「再新增一段」：換一個 key，整個表單重新開始
  const [formKey, setFormKey] = useState(0);

  if (saved) {
    return (
      <Screen>
        <AddedClosureCard
          done={saved.done}
          venueName={saved.venueName}
          onAddAnother={() => {
            setSaved(null);
            setFormKey((k) => k + 1);
          }}
          onBackToVenue={() => router.dismissTo({ pathname: '/manage/[id]', params: { id: saved.done.venueId } })}
        />
      </Screen>
    );
  }
  if (venue.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={3} />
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
          message="可能已經刪除或合併到別的場地，不能新增休市。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  return (
    <ClosureEditor
      key={`${v.id}:${formKey}`}
      venueId={v.id}
      venueName={v.name}
      existing={v.closures ?? NO_CLOSURES}
      onSaved={(done) => setSaved({ done, venueName: v.name })}
    />
  );
}

function ClosureEditor({
  venueId,
  venueName,
  existing,
  onSaved,
}: {
  venueId: string;
  venueName: string;
  existing: readonly VenueClosure[];
  onSaved: (done: AddedClosureDone) => void;
}) {
  const add = useAddClosure();
  const [form, setForm] = useState<ClosureForm>(emptyClosureForm);
  const [showErrors, setShowErrors] = useState(false);
  const today = taipeiToday(useClock('day'));

  const validation = validateClosureForm(venueId, form, existing, today);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = add.error ? adminErrorInfo(add.error, 'add_closure') : null;

  const change = (patch: Partial<ClosureForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (add.isError) add.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || add.isPending) return;
    add.mutate(validation.request, { onSuccess: (r) => onSaved(addedClosureDone(r, today)) });
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <ClosureFormView
        venueName={venueName}
        form={form}
        onChange={change}
        errors={errors}
        errorCount={countClosureErrors(errors)}
        showErrors={showErrors}
        hints={closureDateHints(form, today)}
        preview={closurePreview(form, today)}
        warnings={closureWarnings(form, today)}
        busy={add.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
