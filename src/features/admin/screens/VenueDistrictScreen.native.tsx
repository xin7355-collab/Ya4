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
 * - 只用「這一輪」讀到的選項（since＋districtLoadView）：打開畫面一定重讀（refetchOnMount: 'always'），
 *   讀到之前不顯示清單。快取裡的是上次打開時的：之後改過位置或按過「位置沒錯」，版本號是舊的（送出一定被擋下），
 *   附近的區也是照舊的位置列的。這一輪還沒讀到就失敗時給錯誤與「重新載入」，不退回快取裡上次的選項。
 * - 成功畫面放在外層（done）：存好之後選項會重新整理，成功畫面不能跟著重畫。成功畫面按「改行政區」＝新的一輪：
 *   since 換成按的時候，重新讀到改好之後的選項才顯示清單；讀不到給錯誤，不會拿改之前的版本號送出被擋下。
 *   「位置沒錯」還在送的時候不能按「改行政區」（DistrictDoneCard）：不然可能先讀到確認之前的版本號。
 * - 送出不自動重試（retry: false）；網路斷在半路時的錯誤訊息會說明「可能已經改好了」。
 * - 位置是匯入時估計的、還沒確認：改行政區不清掉「位置要確認」。成功畫面的「位置沒錯」先跳確認對話框
 *   （estimatedAcceptConfirmCopy：按下去就能發佈，攤販會照這個位置找過去），對話框還開著時再按不會再跳一個。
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
import { adminErrorInfo } from '@/lib/adminError';
import {
  acceptedDistrictDone,
  districtChoices,
  districtDone,
  districtLoadView,
  districtSubmit,
  type DistrictDone,
  type DistrictPick,
  type VenueDistrictOptions,
} from '@/lib/adminVenueDistrict';
import {
  ACCEPTED_ESTIMATED_LOCATION_NOTICE,
  ACCEPTED_LOCATION_NOTICE,
  estimatedAcceptConfirmCopy,
} from '@/lib/adminVenueLocation';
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
  // 這一輪開始時快取裡的選項是什麼時候讀到的：比它新的才能拿來選（見檔頭）
  const [since, setSince] = useState(options.dataUpdatedAt);

  if (done) {
    return (
      <DistrictDoneView
        done={done}
        onAccepted={setDone}
        onEditAgain={() => {
          setSince(options.dataUpdatedAt);
          setDone(null);
          // 改好之後已經在重讀的話沿用那一個（它是改好之後才送出的），不另外再送一次
          void options.refetch({ cancelRefetch: false });
        }}
      />
    );
  }
  const view = districtLoadView({
    since,
    updatedAt: options.dataUpdatedAt,
    hasData: options.data !== undefined,
    fetching: options.isFetching,
    error: options.error,
  });
  if (view === 'editor' && options.data) {
    // key：換一個場地才重新開始；同一個場地背景重新整理（版本號變了）不洗掉已經選的區
    return <DistrictEditor key={options.data.id} original={options.data} onDone={setDone} />;
  }
  if (view === 'not_found') {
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
  if (view === 'error') {
    return (
      <Screen>
        <AdminErrorCard error={options.error} action="load" onRetry={() => void options.refetch()} />
      </Screen>
    );
  }
  return (
    <Screen>
      <ListSkeleton rows={4} />
    </Screen>
  );
}

/** 成功畫面＋「位置沒錯」（改回自動判定後還在區界外，或位置是估計的、還沒確認時） */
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
  const asking = useRef(false);
  const acceptError = accept.error ? adminErrorInfo(accept.error, 'accept_location') : null;
  const send = () => {
    // 送出當下的成功畫面（done）：估計的位置確認好之後多說一句可以發佈了
    const estimated = done.locationEstimated;
    accept.mutate(
      { venueId: done.venueId, version: done.version },
      {
        onSuccess: (r) => {
          onAccepted(acceptedDistrictDone(done, r));
          setNotice(estimated ? ACCEPTED_ESTIMATED_LOCATION_NOTICE : ACCEPTED_LOCATION_NOTICE);
        },
      },
    );
  };
  const onAccept = () => {
    if (accept.isPending || asking.current) return;
    if (!done.locationEstimated) {
      send();
      return;
    }
    const copy = estimatedAcceptConfirmCopy(done.venueName, null);
    asking.current = true;
    const close = () => {
      asking.current = false;
    };
    Alert.alert(
      copy.title,
      copy.message,
      [
        { text: '取消', style: 'cancel', onPress: close },
        {
          text: copy.confirmLabel,
          onPress: () => {
            close();
            send();
          },
        },
      ],
      // Android 點對話框外面也算取消
      { cancelable: true, onDismiss: close },
    );
  };
  return (
    <Screen>
      <DistrictDoneCard
        done={done}
        accept={{
          busy: accept.isPending,
          notice,
          error: acceptError?.message || null,
          errorAction: acceptError?.signOut ? <ReLoginButton /> : null,
          onAccept,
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
            update.mutate(request, { onSuccess: (r) => onDone(districtDone(r, opened.locationEstimated)) });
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
