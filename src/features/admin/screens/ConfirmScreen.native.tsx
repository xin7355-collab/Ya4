/**
 * 管理模式「確認資料仍正確」（路由 /manage/[id]/confirm；只在 iOS／Android，網頁版 ConfirmScreen.tsx 導回首頁，ADR-0003）。
 * 一個場地的基本資料、營業時段、攤位費、招商列成勾選清單；勾選確認過、內容沒變的那幾筆，選一次確認方式送出。
 *
 * - 清單與版本號是「打開畫面時」的快照（opened），背景重新整理不會改變畫面上要確認的內容：
 *   確認的就是看到的那一份；別人在這之間改過，伺服器用版本號擋下（PT409）。
 * - 一筆一筆送（src/lib/confirmFacts.ts 的 runConfirmBatch），結果逐筆列出；不自動重試。
 * - 「重新整理，再確認沒成功的」：重讀場地資料、重新拍快照，只把版本號沒變的那幾筆勾回去
 *   （版本號變了＝斷線前其實已經確認好了，或別人剛改過：讓人看過最新內容再決定）。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { ConfirmFactsFormView } from '@/components/admin/ConfirmFactsFormView';
import { ConfirmResultCard } from '@/components/admin/ConfirmResultCard';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useConfirmFacts } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import type { ConfirmMethod } from '@/lib/adminVenue';
import {
  carriedSelection,
  confirmGroupsOf,
  confirmItemsOf,
  confirmResultRows,
  summarizeConfirmOutcomes,
  toggleConfirmKey,
  unconfirmedPicks,
  validateConfirmForm,
  type CarriedPick,
  type ConfirmErrors,
  type ConfirmFactRequest,
  type ConfirmForm,
} from '@/lib/confirmFacts';
import type { VenueDetail } from '@/types/domain';

const NO_ERRORS: ConfirmErrors = {};

/** 再試一次時帶過去的：要勾回去的幾筆（含當時的版本號）、確認方式與公告網址 */
interface Carry {
  picks: CarriedPick[];
  method: ConfirmMethod | null;
  evidenceUrl: string;
}

const FRESH: Carry = { picks: [], method: null, evidenceUrl: '' };

export default function ConfirmScreen() {
  return (
    <AdminGate title="確認資料仍正確" needs="確認資料仍正確">
      <ConfirmContent />
    </AdminGate>
  );
}

function ConfirmContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [round, setRound] = useState<{ n: number; carry: Carry }>({ n: 0, carry: FRESH });
  const [retrying, setRetrying] = useState(false);
  const backToVenue = (venueId: string) => router.dismissTo({ pathname: '/manage/[id]', params: { id: venueId } });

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
          message="可能已經刪除或合併到別的場地，不用確認。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  const retry = (carry: Carry) => {
    setRetrying(true);
    // 重讀完才重新拍快照（key 換掉＝重新打開）；重讀失敗就用手上最新的資料，送出時伺服器一樣會比對版本號
    void venue.refetch().finally(() => {
      setRetrying(false);
      setRound((r) => ({ n: r.n + 1, carry }));
    });
  };
  return (
    <ConfirmEditor
      key={round.n}
      venue={v}
      carry={round.carry}
      retrying={retrying}
      onBack={() => backToVenue(v.id)}
      onRetry={retry}
    />
  );
}

function ConfirmEditor({
  venue: v,
  carry,
  retrying,
  onBack,
  onRetry,
}: {
  venue: VenueDetail;
  carry: Carry;
  retrying: boolean;
  onBack: () => void;
  onRetry: (carry: Carry) => void;
}) {
  const confirm = useConfirmFacts();
  // 打開畫面那一刻的清單與版本號（見檔頭）；再試一次時，版本號沒變的那幾筆勾回去
  const [opened] = useState(() => {
    const groups = confirmGroupsOf(v, new Date());
    return { groups, keys: confirmItemsOf(groups).map((i) => i.key), preselected: carriedSelection(groups, carry.picks) };
  });
  const [form, setForm] = useState<ConfirmForm>(() => ({
    selected: opened.preselected,
    method: carry.method,
    evidenceUrl: carry.evidenceUrl,
  }));
  const [showErrors, setShowErrors] = useState(false);
  const [sent, setSent] = useState<readonly ConfirmFactRequest[]>([]);

  const validation = validateConfirmForm(opened.groups, form);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const selectedCount = form.selected.filter((k) => opened.keys.includes(k)).length;

  const update = (patch: Partial<ConfirmForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (confirm.isError) confirm.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || confirm.isPending) return;
    setSent(validation.requests);
    confirm.mutate(validation.requests);
  };

  if (confirm.data) {
    const outcomes = confirm.data;
    const rows = confirmResultRows(outcomes, opened.groups);
    const picks = unconfirmedPicks(outcomes, sent);
    return (
      <Screen>
        <ConfirmResultCard
          summary={summarizeConfirmOutcomes(outcomes)}
          rows={rows}
          venueName={v.name}
          signOutAction={rows.some((r) => r.signOut) ? <ReLoginButton /> : null}
          retrying={retrying}
          onBackToVenue={onBack}
          onRetry={picks.length > 0 ? () => onRetry({ picks, method: form.method, evidenceUrl: form.evidenceUrl }) : null}
        />
      </Screen>
    );
  }

  // confirmFacts 把每筆的錯誤放在結果裡；這裡只會是意料之外的錯誤（例如沒設定雲端資料庫）
  const errorInfo = confirm.error ? adminErrorInfo(confirm.error, 'confirm') : null;
  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <ConfirmFactsFormView
        venueName={v.name}
        groups={opened.groups}
        form={form}
        selectedCount={selectedCount}
        totalCount={opened.keys.length}
        onToggle={(key) => update({ selected: toggleConfirmKey(form.selected, key) })}
        onSelectAll={(all) => update({ selected: all ? opened.keys : [] })}
        onChange={update}
        errors={errors}
        showErrors={showErrors}
        busy={confirm.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
