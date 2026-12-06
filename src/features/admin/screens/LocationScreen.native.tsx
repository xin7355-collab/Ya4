/**
 * 管理模式「改位置」（路由 /manage/[id]/location；只在 iOS／Android，網頁版 LocationScreen.tsx 導回首頁，ADR-0003）。
 * 走 admin_update_venue_location（「位置沒錯」走 admin_accept_venue_location，migration 20261203000013）。
 * 規則在 src/lib/adminVenueLocation.ts，伺服器再檢查一次。
 *
 * - 原本的位置與送出的版本號都看「打開畫面時」的場地（opened 快照）：背景重新整理不會讓地圖上的灰色標記與
 *   距離在手指底下換掉；別人在這之間改過，伺服器擋下（PT409），不會蓋掉較新的位置。
 * - 二次確認（APP_SPEC §4.10）：檢查通過後先跳確認對話框（locationConfirmCopy，寫出移動距離），按了才送出。
 *   對話框還開著時再按送出不會再跳一個（asking）：連按兩下不會變成送兩次、第二次被版本號擋下的錯誤。
 * - 成功畫面放在外層（done）：存好之後管理頁資料會重新整理，成功畫面不能跟著重畫。
 *   成功畫面的「位置沒錯」送的是存好之後的版本號（done.version），按了之後換成伺服器回傳的結果；
 *   「改行政區」接著開改行政區的畫面（那邊重新讀場地的版本號與附近的區）。「位置沒錯」還在送的時候不能按
 *   「改行政區」（LocationDoneCard）：不然那邊可能先讀到確認之前的版本號。
 * - 從改行政區滑回這一頁時，場地已經又改過了（superseded：重新讀到的版本號比 done.version 新）：成功畫面寫的是
 *   改位置當時的結果，改成說明「之後又改過了」並收起「位置沒錯」（用舊的版本號送一定被擋下）。
 * - 送出不自動重試（retry: false）；網路斷在半路時的錯誤訊息會說明「可能已經改好了」。
 * - 原本的位置是匯入時估計的（位置要確認＋定位方式 geocode）：說明改成怎麼找到正確的位置（locationEditOriginalNote）；
 *   定位方式另外讀（useVenueLocationInfo），還沒讀到時用場地管理頁同一句。存好之後定位方式換成地圖選點或手機定位，
 *   就不是估計的了，成功畫面的「位置沒錯」只會是區界外那一種（不用另外確認）。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { LocationDoneCard } from '@/components/admin/LocationDoneCard';
import { LocationFormView } from '@/components/admin/LocationFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import {
  useAcceptVenueLocation,
  useAdminVenue,
  useUpdateVenueLocation,
  useVenueLocationInfo,
} from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import {
  ACCEPTED_LOCATION_NOTICE,
  acceptedLocationDone,
  emptyLocationForm,
  isLocationDoneSuperseded,
  locationConfirmCopy,
  locationDone,
  locationEditOriginalNote,
  validateLocationEdit,
  type LocationDone,
  type LocationErrors,
  type LocationForm,
  type VenueLocationInfo,
} from '@/lib/adminVenueLocation';
import type { VenueDetail } from '@/types/domain';

const NO_ERRORS: LocationErrors = {};

export default function LocationScreen() {
  return (
    <AdminGate title="改位置" needs="改場地的位置">
      <LocationContent />
    </AdminGate>
  );
}

function LocationContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  // 原本的位置是不是估計的（說明用）：只有位置要確認的場地才讀
  const info = useVenueLocationInfo(venue.data?.id, venue.data?.version ?? null, venue.data?.needsReview === true);
  const [done, setDone] = useState<LocationDone | null>(null);

  if (done) {
    const superseded = isLocationDoneSuperseded(done, venue.data?.version ?? null);
    return <LocationDoneView done={done} superseded={superseded} onAccepted={setDone} />;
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
  // key：換一個場地才重新開始；同一個場地背景重新整理（版本號變了）不洗掉已經選的位置
  return <LocationEditor key={venue.data.id} original={venue.data} originalInfo={info.data} onDone={setDone} />;
}

/** 成功畫面＋「位置沒錯」（存好之後還在區界外時） */
function LocationDoneView({
  done,
  superseded,
  onAccepted,
}: {
  done: LocationDone;
  superseded: boolean;
  onAccepted: (done: LocationDone) => void;
}) {
  const accept = useAcceptVenueLocation();
  const [notice, setNotice] = useState<string | null>(null);
  const acceptError = accept.error ? adminErrorInfo(accept.error, 'accept_location') : null;
  return (
    <Screen>
      <LocationDoneCard
        done={done}
        superseded={superseded}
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
                  onAccepted(acceptedLocationDone(done, r));
                  setNotice(ACCEPTED_LOCATION_NOTICE);
                },
              },
            );
          },
        }}
        onEditDistrict={() => router.push({ pathname: '/manage/[id]/district', params: { id: done.venueId } })}
        onBackToVenue={() => router.dismissTo({ pathname: '/manage/[id]', params: { id: done.venueId } })}
        onOpenPublic={() => router.push({ pathname: '/venue/[id]', params: { id: done.venueId } })}
      />
    </Screen>
  );
}

function LocationEditor({
  original,
  originalInfo,
  onDone,
}: {
  original: VenueDetail;
  /** 定位方式與誤差（還沒讀到、讀不到是 undefined 或 null） */
  originalInfo: VenueLocationInfo | null | undefined;
  onDone: (done: LocationDone) => void;
}) {
  const update = useUpdateVenueLocation();
  // 打開畫面那一刻的場地：原本的位置、送出的版本號都跟它（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<LocationForm>(emptyLocationForm);
  const [showErrors, setShowErrors] = useState(false);
  const asking = useRef(false);

  const validation = validateLocationEdit(opened, form);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = update.error ? adminErrorInfo(update.error, 'update_location') : null;

  const change = (patch: Partial<LocationForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (update.isError) update.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || update.isPending || asking.current) return;
    const { request, distanceM } = validation;
    const copy = locationConfirmCopy(request, opened.name, distanceM);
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
          onPress: () => {
            asking.current = false;
            update.mutate(request, { onSuccess: (r) => onDone(locationDone(r, request.mode, new Date())) });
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
      <Stack.Screen options={{ title: '改位置' }} />
      <LocationFormView
        venueName={opened.name}
        original={{ lng: opened.lng, lat: opened.lat }}
        districtName={opened.districtName}
        originalNote={locationEditOriginalNote(opened, originalInfo)}
        form={form}
        onChange={change}
        errors={errors}
        showErrors={showErrors}
        busy={update.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
