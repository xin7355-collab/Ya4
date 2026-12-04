/**
 * 管理模式「改行政區」（路由 /manage/[id]/district；只在 iOS／Android，網頁版 VenueDistrictScreen.tsx 導回首頁，ADR-0003）。
 * 讀 admin_venue_district_options、送 admin_set_venue_district（migration 20261204000011）；
 * 成功畫面的「位置沒錯」走 admin_accept_venue_location。規則在 src/lib/adminVenueDistrict.ts，伺服器再檢查一次。
 *
 * - 可以選的區與送出的版本號都看「打開畫面時」的選項（opened 快照）：背景重新整理不會讓清單在手指底下換掉；
 *   別人在這之間改過，伺服器擋下（PT409），不會蓋掉較新的內容。
 * - 管理清單的縣市（試點臺中市，TAICHUNG_COUNTY_CODE）以外的區不能選：改過去在 App 裡就找不到了（見 lib 檔頭）。
 * - 二次確認（APP_SPEC §4.10）：先跳確認對話框（districtSubmit 寫出攤販在哪一區找得到），按了才送出；
 *   對話框還開著時再按送出不會再跳一個（asking）。
 * - 成功畫面放在外層（done）：存好之後選項會重新整理，成功畫面不能跟著重畫。成功畫面按「改行政區」時，
 *   先重新讀選項（reloading）再顯示清單：版本號跟著改好之後的，不會拿舊的版本號送出被擋下。
 * - 送出不自動重試（retry: false）；網路斷在半路時的錯誤訊息會說明「可能已經改好了」。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { DistrictDoneCard } from '@/components/admin/DistrictDoneCard';
import { DistrictFormView } from '@/components/admin/DistrictFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAcceptVenueLocation, useSetVenueDistrict, useVenueDistrictOptions } from '@/features/admin/useAdmin';
import { AdminApiError, adminErrorInfo } from '@/lib/adminError';
import {
  acceptedDistrictDone,
  districtChoices,
  districtDone,
  districtSubmit,
  type DistrictDone,
  type DistrictPick,
  type VenueDistrictOptions,
} from '@/lib/adminVenueDistrict';
import { ACCEPTED_LOCATION_NOTICE } from '@/lib/adminVenueLocation';
import { TAICHUNG_COUNTY_CODE } from '@/services/admin/adminApi';

export default function VenueDistrictScreen() {
  return (
    <AdminGate title="改行政區" needs="改場地的行政區">
      <DistrictContent />
    </AdminGate>
  );
}

function DistrictContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const options = useVenueDistrictOptions(id, true);
  const [done, setDone] = useState<DistrictDone | null>(null);
  const [reloading, setReloading] = useState(false);

  if (done) {
    return (
      <DistrictDoneView
        done={done}
        onAccepted={setDone}
        onEditAgain={() => {
          setReloading(true);
          setDone(null);
          void options.refetch().finally(() => setReloading(false));
        }}
      />
    );
  }
  if (options.isPending || reloading) {
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  }
  // 讀不到（場地被刪除或合併）：伺服器回 PT404；PGRST202（還沒部署）也是 404，要分開，不能當成找不到場地
  const notFound = options.error instanceof AdminApiError && options.error.code === 'PT404';
  if (notFound || !options.data) {
    if (options.isError && !notFound) {
      return (
        <Screen>
          <AdminErrorCard error={options.error} action="load" onRetry={() => void options.refetch()} />
        </Screen>
      );
    }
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
  // key：換一個場地才重新開始；同一個場地背景重新整理（版本號變了）不洗掉已經選的區
  return <DistrictEditor key={options.data.id} original={options.data} onDone={setDone} />;
}

/** 成功畫面＋「位置沒錯」（改回自動判定後還在區界外時） */
function DistrictDoneView({
  done,
  onAccepted,
  onEditAgain,
}: {
  done: DistrictDone;
  onAccepted: (done: DistrictDone) => void;
  onEditAgain: () => void;
}) {
  const accept = useAcceptVenueLocation();
  const [notice, setNotice] = useState<string | null>(null);
  const acceptError = accept.error ? adminErrorInfo(accept.error, 'accept_location') : null;
  return (
    <Screen>
      <DistrictDoneCard
        done={done}
        accept={{
          busy: accept.isPending,
          notice,
          error: acceptError?.message || null,
          errorAction: acceptError?.signOut ? <ReLoginButton /> : null,
          onAccept: () => {
            if (accept.isPending) return;
            accept.mutate(
              { venueId: done.venueId, version: done.version },
              {
                onSuccess: (r) => {
                  onAccepted(acceptedDistrictDone(done, r));
                  setNotice(ACCEPTED_LOCATION_NOTICE);
                },
              },
            );
          },
        }}
        onEditAgain={onEditAgain}
        onBackToVenue={() => router.dismissTo({ pathname: '/manage/[id]', params: { id: done.venueId } })}
        onOpenPublic={() => router.push({ pathname: '/venue/[id]', params: { id: done.venueId } })}
      />
    </Screen>
  );
}

function DistrictEditor({ original, onDone }: { original: VenueDistrictOptions; onDone: (done: DistrictDone) => void }) {
  const update = useSetVenueDistrict();
  // 打開畫面那一刻的選項：清單、送出的版本號都跟它（見檔頭）
  const [opened] = useState(original);
  const [pick, setPick] = useState<DistrictPick | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const asking = useRef(false);

  const choices = districtChoices(opened, TAICHUNG_COUNTY_CODE);
  const result = districtSubmit(opened, pick, TAICHUNG_COUNTY_CODE);
  const errorInfo = update.error ? adminErrorInfo(update.error, 'set_district') : null;

  const choose = (next: DistrictPick) => {
    setPick(next);
    if (update.isError) update.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!result.ok || update.isPending || asking.current) return;
    const { request, confirm } = result;
    asking.current = true;
    Alert.alert(
      confirm.title,
      confirm.message,
      [
        {
          text: '取消',
          style: 'cancel',
          onPress: () => {
            asking.current = false;
          },
        },
        {
          text: confirm.confirmLabel,
          onPress: () => {
            asking.current = false;
            update.mutate(request, { onSuccess: (r) => onDone(districtDone(r)) });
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
    <Screen>
      <Stack.Screen options={{ title: '改行政區' }} />
      <DistrictFormView
        venueName={opened.name}
        choices={choices}
        pick={pick}
        onPick={choose}
        pickError={showErrors && !result.ok ? result.error : null}
        busy={update.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
