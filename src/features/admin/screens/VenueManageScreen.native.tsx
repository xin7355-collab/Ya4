/**
 * 管理模式「場地管理頁」（路由 /manage/[id]；只在 iOS／Android，網頁版 VenueManageScreen.tsx 導回首頁，ADR-0003）。
 * 一個場地的「修改基本資料」、「修改別名與簡介」、位置（「改位置」、位置在區界外時的「位置沒錯」）、
 * 資料完整度（營業時段／攤位費／招商）
 * 與「確認資料仍正確」、營業時段、攤位費與招商清單、
 * 「新增營業時段」「新增攤位費」「新增招商資訊」、每個時段的「修改／結束這個時段」、每個方案的「修改這個方案」、
 * 每筆招商的「更新這筆」、每一筆時段／方案／招商的「刪除（建錯了）」、休市（「新增休市」、每段還沒結束的
 * 「取消這段休市」），以及發佈／改回草稿與「下架」（暫停營業、已歇業、恢復營業、刪除建錯的場地）的入口。
 * 資料用公開場地頁同一個 getVenue（管理員透過 RLS 也讀得到草稿），快取放在管理模式的 key 底下：
 * 登出時清掉、不寫進手機的離線快取。
 * 發佈／改回草稿會改變攤販看不看得到，按下去先跳確認對話框；送出帶這一頁讀到的版本號，不管成功或失敗都重新整理
 * （useSetVenueStatus），畫面上的狀態以伺服器為準。
 * 「位置沒錯」只清掉「位置要確認」、位置與行政區都不動；送出帶這一頁讀到的版本號。在區界外的直接送；
 * 估計的位置（CSV 匯入時用門牌估計，確認之前不能發佈）先跳確認對話框，因為按下去就能發佈、攤販會照這個位置找過去；
 * 還沒讀到是哪一種（定位方式另外讀，useVenueLocationInfo）也先確認。對話框還開著時再按不會再跳一個（askingAccept）。
 * 按過之後（伺服器回傳的版本號不比畫面上的舊）按鈕收起來、顯示確認好的說明：重新整理之前畫面上還是舊資料，
 * 不讓人再按一次、被版本號擋下；之後位置又被改到區界外（版本號更新），按鈕會再出現。
 * 按過之後、重新整理之前，定位方式也當作已經確認（不再說「估計的」、發佈按鈕不再擋）。
 * 「取消這段休市」整段刪除、App 裡不能復原：先跳確認對話框（紅字「取消休市」，關掉的按鈕叫「返回」），對話框還開著時
 * 再按不會再跳一個（asking）；送出中所有取消按鈕都停用。成功後的說明用伺服器回傳的那一段（不是畫面上的舊資料），
 * 不管成功失敗都重新整理（useDeleteClosure）。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, RefreshControl } from 'react-native';
import { useRef, useState } from 'react';

import { VenueManageView } from '@/components/admin/VenueManageView';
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
  useDeleteClosure,
  useSetVenueStatus,
  useVenueLocationInfo,
} from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import { cancelClosureConfirmCopy, deletedClosureNotice, type ManagedClosureRow } from '@/lib/adminClosure';
import { adminErrorInfo } from '@/lib/adminError';
import { statusConfirmCopy, venueStatusDoneText, type SetVenueStatusRequest } from '@/lib/adminVenueEdit';
import {
  ACCEPTED_ESTIMATED_LOCATION_NOTICE,
  ACCEPTED_LOCATION_NOTICE,
  acceptLocationConfirmCopy,
  isEstimatedLocation,
} from '@/lib/adminVenueLocation';
import { taipeiToday } from '@/lib/datetime';
import type { VenueDetail } from '@/types/domain';

export default function VenueManageScreen() {
  return (
    <AdminGate title="場地管理" needs="管理場地">
      <VenueManageContent />
    </AdminGate>
  );
}

function VenueManageContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const setStatus = useSetVenueStatus();
  const accept = useAcceptVenueLocation();
  const removeClosure = useDeleteClosure();
  // 定位方式（是不是估計的位置）：只有位置要確認的場地才讀；版本號變了就讀新的
  const info = useVenueLocationInfo(venue.data?.id, venue.data?.version ?? null, venue.data?.needsReview === true);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [closureNotice, setClosureNotice] = useState<string | null>(null);
  // 送出「位置沒錯」時是不是估計的位置：確認好的說明要不要多說「可以發佈了」
  const [acceptedEstimated, setAcceptedEstimated] = useState(false);
  const askingClosure = useRef(false);
  const askingAccept = useRef(false);
  const [pulling, setPulling] = useState(false);
  // 招商截止（到分鐘）、時段與方案結束了沒：每分鐘更新的共用時鐘
  const now = useClock('minute');
  const onRefresh = () => {
    setPulling(true);
    void venue.refetch().finally(() => setPulling(false));
  };
  const statusError = setStatus.error ? adminErrorInfo(setStatus.error, 'set_venue_status') : null;
  const acceptError = accept.error ? adminErrorInfo(accept.error, 'accept_location') : null;
  const closureError = removeClosure.error ? adminErrorInfo(removeClosure.error, 'delete_closure') : null;
  const cancelClosure = (row: ManagedClosureRow, name: string) => {
    if (removeClosure.isPending || askingClosure.current) return;
    const copy = cancelClosureConfirmCopy(row, name);
    askingClosure.current = true;
    const done = () => {
      askingClosure.current = false;
    };
    Alert.alert(
      copy.title,
      copy.message,
      [
        { text: copy.dismissLabel, style: 'cancel', onPress: done },
        {
          text: copy.confirmLabel,
          style: 'destructive',
          onPress: () => {
            done();
            setClosureNotice(null);
            removeClosure.mutate(row.id, {
              // 說明用伺服器回傳的那一段；「今天」用按下去那一刻（事件處理裡可以讀時鐘，ADR-0015）
              onSuccess: (r) => setClosureNotice(deletedClosureNotice(r, taipeiToday(new Date()))),
            });
          },
        },
      ],
      // Android 點對話框外面也算關掉
      { cancelable: true, onDismiss: done },
    );
  };
  const acceptLocation = (v: VenueDetail) => {
    if (accept.isPending || askingAccept.current) return;
    const estimated = isEstimatedLocation(v.needsReview, info.data?.method);
    const send = () => {
      setAcceptedEstimated(estimated);
      accept.mutate({ venueId: v.id, version: v.version });
    };
    const copy = acceptLocationConfirmCopy(v.name, v.needsReview, info.data);
    if (!copy) {
      send();
      return;
    }
    askingAccept.current = true;
    const done = () => {
      askingAccept.current = false;
    };
    Alert.alert(
      copy.title,
      copy.message,
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: copy.confirmLabel,
          onPress: () => {
            done();
            send();
          },
        },
      ],
      // Android 點對話框外面也算取消
      { cancelable: true, onDismiss: done },
    );
  };
  const changeStatus = (kind: 'publish' | 'unpublish', request: SetVenueStatusRequest, name: string) => {
    if (setStatus.isPending) return;
    const copy = statusConfirmCopy(kind, name);
    Alert.alert(copy.title, copy.message, [
      { text: '取消', style: 'cancel' },
      {
        text: copy.confirmLabel,
        style: copy.destructive ? 'destructive' : 'default',
        onPress: () => {
          setStatusNotice(null);
          setStatus.mutate(request, { onSuccess: (r) => setStatusNotice(venueStatusDoneText(r)) });
        },
      },
    ]);
  };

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
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }

  const v = venue.data;
  // 剛按過「位置沒錯」：伺服器回傳的版本號不比畫面上的舊＝還沒有更新的修改（見檔頭）
  const accepted = accept.data != null && accept.data.id === v.id && accept.data.version >= v.version;
  // 按過之後、重新整理之前：定位方式當作已經確認（見檔頭；null＝不再說是估計的）
  const locationInfo = accepted ? null : info.data;
  return (
    <Screen scrollProps={{ refreshControl: <RefreshControl refreshing={pulling} onRefresh={onRefresh} /> }}>
      <Stack.Screen options={{ title: v.name }} />
      {venue.isRefetchError ? (
        <AdminErrorCard error={venue.error} action="load" onRetry={() => void venue.refetch()} />
      ) : null}
      <VenueManageView
        venue={v}
        now={now}
        onEditVenue={() => router.push({ pathname: '/manage/[id]/edit-venue', params: { id: v.id } })}
        onEditAbout={() => router.push({ pathname: '/manage/[id]/about', params: { id: v.id } })}
        onEditLocation={() => router.push({ pathname: '/manage/[id]/location', params: { id: v.id } })}
        onEditDistrict={() => router.push({ pathname: '/manage/[id]/district', params: { id: v.id } })}
        locationInfo={locationInfo}
        location={{
          busy: accept.isPending,
          notice: accepted ? (acceptedEstimated ? ACCEPTED_ESTIMATED_LOCATION_NOTICE : ACCEPTED_LOCATION_NOTICE) : null,
          error: acceptError?.message || null,
          errorAction: acceptError?.signOut ? <ReLoginButton /> : null,
          onAccept: () => acceptLocation(v),
        }}
        onAddSession={() => router.push({ pathname: '/manage/[id]/new-session', params: { id: v.id } })}
        onEditSession={(sid) => router.push({ pathname: '/manage/[id]/edit-session', params: { id: v.id, sid } })}
        onAddClosure={() => router.push({ pathname: '/manage/[id]/new-closure', params: { id: v.id } })}
        closures={{
          busyId: removeClosure.isPending ? (removeClosure.variables ?? null) : null,
          notice: closureNotice,
          error: closureError?.message || null,
          failedId: closureError ? (removeClosure.variables ?? null) : null,
          errorAction: closureError?.signOut ? <ReLoginButton /> : null,
          onCancel: (row) => cancelClosure(row, v.name),
        }}
        onAddFee={() => router.push({ pathname: '/manage/[id]/new-fee', params: { id: v.id } })}
        onEditFee={(pid) => router.push({ pathname: '/manage/[id]/edit-fee', params: { id: v.id, pid } })}
        onAddRecruitment={() => router.push({ pathname: '/manage/[id]/recruitment', params: { id: v.id } })}
        onUpdateRecruitment={(rid) =>
          router.push({ pathname: '/manage/[id]/recruitment', params: { id: v.id, rid } })
        }
        onDeleteFact={(type, fid) =>
          router.push({ pathname: '/manage/[id]/delete-fact', params: { id: v.id, type, fid } })
        }
        onConfirm={() => router.push({ pathname: '/manage/[id]/confirm', params: { id: v.id } })}
        onOpenPublic={() => router.push({ pathname: '/venue/[id]', params: { id: v.id } })}
        onTakedown={() => router.push({ pathname: '/manage/[id]/takedown', params: { id: v.id } })}
        status={{
          busy: setStatus.isPending,
          notice: statusNotice,
          error: statusError?.message || null,
          errorAction: statusError?.signOut ? <ReLoginButton /> : null,
          onChange: (kind, request) => changeStatus(kind, request, v.name),
        }}
      />
    </Screen>
  );
}
