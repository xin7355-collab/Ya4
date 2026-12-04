/**
 * 管理模式「別名與簡介」（路由 /manage/[id]/about；只在 iOS／Android，網頁版 VenueAboutScreen.tsx 導回首頁，ADR-0003）。
 *
 * - 別名＝攤販搜尋用的其他名稱（舊名、俗稱、簡稱）；簡介＝場地頁標題下方的一段說明。以前只能用 CSV 匯入或請 Claude
 *   改資料庫，在 App 新增的場地完全沒有地方填別名（APP_SPEC §4.10 原本的已知限制）。
 * - 走 admin_update_venue_about（migration 20261204000007）：整份換掉別名清單與簡介，不算重新確認（來源、可信度、
 *   確認時間都不動，APP_SPEC §5.3）。規則在 src/lib/adminVenueAbout.ts，伺服器再檢查一次。
 * - 送出帶「打開表單時」的版本號（opened 快照，不跟著背景重新整理變）：別人在這之間改過、或剛按過「確認資料仍正確」，
 *   伺服器擋下（PT409），不會蓋掉較新的內容；背景重新整理也不會把正在打的字洗掉。「內容有沒有改」也跟打開時的比。
 * - 成功畫面放在外層（saved）：改好之後管理頁資料會重新整理、版本號會變，成功畫面不能跟著重新讀到的場地重畫。
 * - 送出不自動重試（retry: false）：網路斷在半路時伺服器可能已經改好，重送會被版本號擋下（PT409）；
 *   錯誤訊息與修改基本資料同一句（adminErrorInfo 'update_venue'，兩邊的按鈕都是「儲存修改」）。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { UpdatedAboutCard } from '@/components/admin/UpdatedAboutCard';
import { VenueAboutFormView } from '@/components/admin/VenueAboutFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useUpdateVenueAbout } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import {
  countAboutFieldErrors,
  validateVenueAbout,
  venueToAboutForm,
  type AboutVenue,
  type UpdatedVenueAbout,
  type VenueAboutErrors,
  type VenueAboutForm,
} from '@/lib/adminVenueAbout';

const NO_ERRORS: VenueAboutErrors = {};

export default function VenueAboutScreen() {
  return (
    <AdminGate title="別名與簡介" needs="修改場地的別名與簡介">
      <VenueAboutContent />
    </AdminGate>
  );
}

function VenueAboutContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [saved, setSaved] = useState<UpdatedVenueAbout | null>(null);

  if (saved) {
    return (
      <Screen>
        <UpdatedAboutCard
          venue={saved}
          onBackToVenue={() => router.dismissTo({ pathname: '/manage/[id]', params: { id: saved.id } })}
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
          message="可能已經刪除或合併到別的場地，不能修改。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  // key：換一個場地才重新帶入；同一個場地背景重新整理（版本號變了）不洗掉正在打的字
  return <AboutEditor key={venue.data.id} original={venue.data} venueName={venue.data.name} onSaved={setSaved} />;
}

function AboutEditor({
  original,
  venueName,
  onSaved,
}: {
  original: AboutVenue;
  venueName: string;
  onSaved: (updated: UpdatedVenueAbout) => void;
}) {
  const update = useUpdateVenueAbout();
  // 打開表單那一刻的場地：送出的版本號、「內容有沒有改」都跟它比（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<VenueAboutForm>(() => venueToAboutForm(opened));
  const [showErrors, setShowErrors] = useState(false);

  const validation = validateVenueAbout(opened, form);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = update.error ? adminErrorInfo(update.error, 'update_venue') : null;

  const change = (patch: Partial<VenueAboutForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (update.isError) update.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || update.isPending) return;
    update.mutate(validation.request, { onSuccess: onSaved });
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <VenueAboutFormView
        venueName={venueName}
        form={form}
        onChange={change}
        errors={errors}
        fieldErrorCount={countAboutFieldErrors(errors)}
        showErrors={showErrors}
        busy={update.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
