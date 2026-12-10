/**
 * 管理模式「新增場地」（路由 /new-venue；只在 iOS／Android，網頁版 NewVenueScreen.tsx 導回首頁，ADR-0003）。
 * 表單檢查在手機上先做一次（src/lib/adminVenue.ts），伺服器 admin_create_venue 再檢查一次並決定
 * 可信度、來源與行政區；權限以資料庫為準（管理員＋兩步驟驗證）。
 * 地圖先框住「管理的縣市」（#183）；建好的場地不在那個縣市時，成功畫面寫出要切到哪裡才找得到。
 */
import { router } from 'expo-router';
import { useState } from 'react';

import { CreatedVenueCard } from '@/components/admin/CreatedVenueCard';
import { NewVenueFormView } from '@/components/admin/NewVenueFormView';
import { AppText } from '@/components/common/AppText';
import { Screen } from '@/components/common/Screen';
import { AdminGate } from '@/features/admin/AdminGate';
import { adminCountyRegion, createdVenueCountyLine } from '@/features/admin/adminCounty';
import { ReLoginButton } from '@/features/admin/AdminErrorCard';
import { useCreateVenue } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import { emptyNewVenueForm, validateNewVenue, type CreatedVenue, type NewVenueForm } from '@/lib/adminVenue';
import { useAdminCountyCode } from '@/store/adminCounty';

function backToStaff() {
  if (router.canGoBack()) router.back();
  else router.replace('/staff');
}

export default function NewVenueScreen() {
  return (
    <AdminGate title="新增場地" needs="新增場地">
      <NewVenueContent />
    </AdminGate>
  );
}

function NewVenueContent() {
  const countyCode = useAdminCountyCode();
  const create = useCreateVenue();
  const [form, setForm] = useState<NewVenueForm>(emptyNewVenueForm);
  const [showErrors, setShowErrors] = useState(false);
  const [created, setCreated] = useState<CreatedVenue | null>(null);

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
      <AppText variant="title" accessibilityRole="header">
        新增場地
      </AppText>
      {created ? (
        <CreatedVenueCard
          venue={created}
          countyLine={createdVenueCountyLine(created.districtCode, countyCode)}
          onAddAnother={addAnother}
          onOpenVenue={() => router.push({ pathname: '/venue/[id]', params: { id: created.id } })}
          onManageVenue={() => router.push({ pathname: '/manage/[id]', params: { id: created.id } })}
          onAddSession={() =>
            router.push({ pathname: '/manage/[id]/new-session', params: { id: created.id } })
          }
          onBackHome={backToStaff}
        />
      ) : (
        <NewVenueFormView
          form={form}
          mapArea={adminCountyRegion(countyCode)}
          onChange={update}
          errors={errors}
          showErrors={showErrors}
          busy={create.isPending}
          submitError={errorInfo?.message || null}
          submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
          onSubmit={submit}
        />
      )}
    </Screen>
  );
}
