/**
 * 管理模式「新增場地」（只在 iOS／Android；網頁版的 new-venue.tsx 導回首頁，ADR-0003）。
 * 表單檢查在手機上先做一次（src/lib/adminVenue.ts），伺服器 admin_create_venue 再檢查一次並決定
 * 可信度、來源與行政區；權限以資料庫為準（管理員＋兩步驟驗證）。
 */
import { Stack, router } from 'expo-router';
import { useState } from 'react';

import { CreatedVenueCard } from '@/components/admin/CreatedVenueCard';
import { NewVenueFormView } from '@/components/admin/NewVenueFormView';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Lock, LogIn } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { useMyRoles, useStaffActions, useStaffStep } from '@/features/account/useStaff';
import { useCreateVenue } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import { emptyNewVenueForm, validateNewVenue, type CreatedVenue, type NewVenueForm } from '@/lib/adminVenue';
import { isSupabaseConfigured } from '@/services/supabase/client';

function backToStaff() {
  if (router.canGoBack()) router.back();
  else router.replace('/staff');
}

export default function NewVenueScreen() {
  const step = useStaffStep();
  const ready = step.data?.kind === 'ready';
  const roles = useMyRoles(ready);
  const actions = useStaffActions();
  const create = useCreateVenue();
  const [form, setForm] = useState<NewVenueForm>(emptyNewVenueForm);
  const [showErrors, setShowErrors] = useState(false);
  const [created, setCreated] = useState<CreatedVenue | null>(null);

  const header = <Stack.Screen options={{ title: '新增場地' }} />;
  if (!isSupabaseConfigured) {
    return (
      <Screen>
        {header}
        <EmptyState icon={Lock} title="示意資料模式不能新增場地" message="這個版本沒有連線雲端資料庫。" />
      </Screen>
    );
  }
  if (step.isPending || (ready && roles.isPending)) {
    return (
      <Screen>
        {header}
        <ListSkeleton rows={3} />
      </Screen>
    );
  }
  if (!ready || !roles.data?.isAdmin) {
    return (
      <Screen>
        {header}
        <EmptyState
          icon={Lock}
          title={ready ? '這個帳號不是管理員' : '請先登入管理員'}
          message="新增場地需要管理員帳號並完成兩步驟驗證。"
          action={<Button label="前往管理員登入" icon={LogIn} onPress={() => router.replace('/staff')} />}
        />
      </Screen>
    );
  }

  const validation = validateNewVenue(form);
  const errors = validation.ok ? {} : validation.errors;
  const errorInfo = create.error ? adminErrorInfo(create.error, 'create') : null;

  const update = (patch: Partial<NewVenueForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (create.isError) create.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || create.isPending) return;
    create.mutate(validation.request, { onSuccess: setCreated });
  };
  const addAnother = () => {
    setForm(emptyNewVenueForm());
    setShowErrors(false);
    setCreated(null);
    create.reset();
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true }}>
      {header}
      <AppText variant="title" accessibilityRole="header">
        新增場地
      </AppText>
      {created ? (
        <CreatedVenueCard
          venue={created}
          onAddAnother={addAnother}
          onOpenVenue={() => router.push({ pathname: '/venue/[id]', params: { id: created.id } })}
          onBackHome={backToStaff}
        />
      ) : (
        <NewVenueFormView
          form={form}
          onChange={update}
          errors={errors}
          showErrors={showErrors}
          busy={create.isPending}
          submitError={errorInfo?.message || null}
          submitAction={
            errorInfo?.signOut ? (
              <Button
                label="重新登入"
                icon={LogIn}
                loading={actions.signOut.isPending}
                onPress={() => actions.signOut.mutate(undefined, { onSettled: () => router.replace('/staff') })}
              />
            ) : null
          }
          onSubmit={submit}
        />
      )}
    </Screen>
  );
}
