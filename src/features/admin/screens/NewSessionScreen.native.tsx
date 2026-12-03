/**
 * 管理模式「新增營業時段」（路由 /manage/[id]/new-session；只在 iOS／Android，網頁版 NewSessionScreen.tsx 導回首頁，ADR-0003）。
 * 表單檢查在手機上先做一次（src/lib/sessionInput.ts），伺服器 admin_add_session 再檢查一次，
 * 並決定可信度、來源、確認時間與跨日；同一個時段重複新增會被伺服器擋下（PT409）。
 * 送出不自動重試（retry: false）：網路斷在半路時，伺服器可能已經存好，重送會變成「已經有一樣的時段」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AddedSessionCard } from '@/components/admin/AddedSessionCard';
import { NewSessionFormView } from '@/components/admin/NewSessionFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAddSession, useAdminVenue } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import { emptyNewSessionForm, validateNewSession, type AddedSession, type NewSessionForm } from '@/lib/sessionInput';

export default function NewSessionScreen() {
  return (
    <AdminGate title="新增營業時段" needs="新增營業時段">
      <NewSessionContent />
    </AdminGate>
  );
}

function NewSessionContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const add = useAddSession();
  const [form, setForm] = useState<NewSessionForm>(emptyNewSessionForm);
  const [showErrors, setShowErrors] = useState(false);
  const [added, setAdded] = useState<AddedSession | null>(null);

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
          message="可能已經刪除或合併到別的場地，不能新增時段。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }

  const v = venue.data;
  const validation = validateNewSession(v.id, form);
  const errors = validation.ok ? {} : validation.errors;
  const errorInfo = add.error ? adminErrorInfo(add.error, 'add_session') : null;

  const update = (patch: Partial<NewSessionForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (add.isError) add.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || add.isPending) return;
    add.mutate(validation.request, { onSuccess: setAdded });
  };
  const addAnother = () => {
    // 同一通電話常常問到好幾個時段：確認方式與公告網址留著，其他清空
    setForm((f) => ({ ...emptyNewSessionForm(), method: f.method, evidenceUrl: f.evidenceUrl }));
    setShowErrors(false);
    setAdded(null);
    add.reset();
  };
  // 從場地管理頁進來就退回那一頁；從「新增場地」成功畫面進來（堆疊裡沒有管理頁）就換成管理頁
  const backToVenue = () => router.dismissTo({ pathname: '/manage/[id]', params: { id: v.id } });

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true }}>
      {added ? (
        <AddedSessionCard session={added} venueName={v.name} onAddAnother={addAnother} onBackToVenue={backToVenue} />
      ) : (
        <NewSessionFormView
          venueName={v.name}
          form={form}
          onChange={update}
          errors={errors}
          showErrors={showErrors}
          busy={add.isPending}
          submitError={errorInfo?.message || null}
          submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
          onSubmit={submit}
        />
      )}
    </Screen>
  );
}
