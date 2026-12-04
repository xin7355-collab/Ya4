/**
 * 管理模式「新增攤位費」（路由 /manage/[id]/new-fee；只在 iOS／Android，網頁版 NewFeeScreen.tsx 導回首頁，ADR-0003）。
 * 表單檢查在手機上先做一次（src/lib/feeInput.ts，含「這個場地已經有同名方案」），伺服器 admin_add_fee_plan
 * 再檢查一次，並決定可信度、來源、確認時間與有效期間（今天開始）；同名同品項的現行方案會被伺服器擋下（PT409）。
 * 送出不自動重試（retry: false）：網路斷在半路時，伺服器可能已經存好，重送會變成「已經有…的現行方案」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AddedFeePlanCard } from '@/components/admin/AddedFeePlanCard';
import { NewFeePlanFormView } from '@/components/admin/NewFeePlanFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAddFeePlan, useAdminVenue } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import { adminErrorInfo } from '@/lib/adminError';
import {
  countFeePlanErrors,
  emptyNewFeePlanForm,
  validateNewFeePlan,
  type AddedFeePlan,
  type NewFeePlanErrors,
  type NewFeePlanForm,
} from '@/lib/feeInput';

const NO_ERRORS: NewFeePlanErrors = { fields: {}, components: {} };

export default function NewFeeScreen() {
  return (
    <AdminGate title="新增攤位費" needs="新增攤位費">
      <NewFeeContent />
    </AdminGate>
  );
}

function NewFeeContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const add = useAddFeePlan();
  const [form, setForm] = useState<NewFeePlanForm>(emptyNewFeePlanForm);
  // 「還沒結束的方案」看日期：換日時更新的共用時鐘
  const now = useClock('day');
  const [showErrors, setShowErrors] = useState(false);
  const [added, setAdded] = useState<AddedFeePlan | null>(null);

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
          message="可能已經刪除或合併到別的場地，不能新增攤位費。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }

  const v = venue.data;
  // 現有方案（含草稿場地的）一起傳入：同名同品項、還沒結束的先在手機上擋
  const validation = validateNewFeePlan(v.id, form, { existing: v.feePlans, now });
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = add.error ? adminErrorInfo(add.error, 'add_fee') : null;

  const update = (patch: Partial<NewFeePlanForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (add.isError) add.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || add.isPending) return;
    add.mutate(validation.request, { onSuccess: setAdded });
  };
  const addAnother = () => {
    // 同一通電話常常問到好幾種攤位：確認方式與公告網址留著，其他清空
    setForm((f) => ({ ...emptyNewFeePlanForm(), method: f.method, evidenceUrl: f.evidenceUrl }));
    setShowErrors(false);
    setAdded(null);
    add.reset();
  };
  const backToVenue = () => router.dismissTo({ pathname: '/manage/[id]', params: { id: v.id } });

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      {added ? (
        <AddedFeePlanCard plan={added} venueName={v.name} onAddAnother={addAnother} onBackToVenue={backToVenue} />
      ) : (
        <NewFeePlanFormView
          venueName={v.name}
          form={form}
          onChange={update}
          errors={errors}
          errorCount={countFeePlanErrors(errors)}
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
