/**
 * 管理模式「下架」（路由 /manage/[id]/takedown；只在 iOS／Android，網頁版 TakedownScreen.tsx 導回首頁，ADR-0003）。
 * 暫停營業／已歇業／恢復營業走 admin_set_venue_operating_status，刪除建錯的場地走 admin_delete_venue
 * （migration 20261203000012）。規則在 src/lib/adminTakedown.ts，伺服器再檢查一次。
 *
 * - 能選什麼、送出的版本號都看「打開畫面時」的場地（opened 快照）：背景重新整理不會讓選項在手指底下換掉；
 *   別人在這之間改過，伺服器擋下（PT409），不會蓋掉較新的狀態。
 * - 二次確認（APP_SPEC §4.10）：檢查通過後先跳確認對話框（takedownConfirmCopy），按了才送出；恢復營業以外是
 *   紅字按鈕。對話框還開著時再按送出不會再跳一個（asking）：連按兩下不會變成送兩次、第二次被版本號擋下的錯誤。
 * - 成功畫面放在外層（done）：改好之後管理頁資料會重新整理（刪除的話會讀不到），成功畫面不能跟著重畫。
 *   刪除後回場地清單（dismissTo('/manage')）：場地管理頁已經打不開了。
 * - 送出不自動重試（retry: false）；網路斷在半路時的錯誤訊息會說明「可能已經改好／刪掉了」。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { TakedownDoneCard } from '@/components/admin/TakedownDoneCard';
import { TakedownFormView } from '@/components/admin/TakedownFormView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useDeleteVenue, useSetVenueOperatingStatus } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import {
  deletedVenueDone,
  emptyTakedownForm,
  operatingStatusDone,
  takedownChoices,
  takedownConfirmCopy,
  takedownScreenTitle,
  validateTakedown,
  type TakedownDone,
  type TakedownErrors,
  type TakedownForm,
} from '@/lib/adminTakedown';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import type { VenueDetail } from '@/types/domain';

const NO_ERRORS: TakedownErrors = {};

export default function TakedownScreen() {
  return (
    <AdminGate title="下架" needs="下架或刪除場地">
      <TakedownContent />
    </AdminGate>
  );
}

function TakedownContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [done, setDone] = useState<TakedownDone | null>(null);

  if (done) {
    return (
      <Screen>
        <TakedownDoneCard
          done={done}
          onBackToVenue={() => router.dismissTo({ pathname: '/manage/[id]', params: { id: done.venueId } })}
          onBackToList={() => router.dismissTo('/manage')}
          onOpenPublic={() => router.push({ pathname: '/venue/[id]', params: { id: done.venueId } })}
        />
      </Screen>
    );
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
  // key：換一個場地才重新開始；同一個場地背景重新整理（版本號變了）不洗掉已經選的與打的字
  return <TakedownEditor key={venue.data.id} original={venue.data} onDone={setDone} />;
}

function TakedownEditor({ original, onDone }: { original: VenueDetail; onDone: (done: TakedownDone) => void }) {
  const setStatus = useSetVenueOperatingStatus();
  const remove = useDeleteVenue();
  // 打開畫面那一刻的場地：能選什麼、送出的版本號都跟它（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<TakedownForm>(emptyTakedownForm);
  const [showErrors, setShowErrors] = useState(false);
  const asking = useRef(false);

  const validation = validateTakedown(opened, form);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  // 同一時間只會有一個失敗（改任何東西都會清掉上一次的錯誤）
  const errorInfo = remove.error
    ? adminErrorInfo(remove.error, 'delete_venue')
    : setStatus.error
      ? adminErrorInfo(setStatus.error, 'set_operating_status')
      : null;
  const busy = setStatus.isPending || remove.isPending;

  const change = (patch: Partial<TakedownForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (setStatus.isError) setStatus.reset();
    if (remove.isError) remove.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || busy || asking.current) return;
    const s = validation.submit;
    const copy = takedownConfirmCopy(s, opened.name);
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
          style: copy.destructive ? 'destructive' : 'default',
          onPress: () => {
            asking.current = false;
            if (s.kind === 'delete') remove.mutate(s.request, { onSuccess: (r) => onDone(deletedVenueDone(r)) });
            else setStatus.mutate(s.request, { onSuccess: (r) => onDone(operatingStatusDone(r, new Date())) });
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
      <Stack.Screen options={{ title: takedownScreenTitle(opened.status) }} />
      <TakedownFormView
        venueName={opened.name}
        statusLabel={VENUE_STATUS_LABELS[opened.status]}
        choices={takedownChoices(opened)}
        form={form}
        onChange={change}
        errors={errors}
        showErrors={showErrors}
        busy={busy}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
