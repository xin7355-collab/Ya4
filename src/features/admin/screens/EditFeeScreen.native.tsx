/**
 * 管理模式「修改這個方案」（路由 /manage/[id]/edit-fee?pid=方案 id；只在 iOS／Android，網頁版 EditFeeScreen.tsx
 * 導回首頁，ADR-0003）。
 *
 * - 打開時把原本的方案帶進表單（feePlanToForm），先選怎麼改（改價／更正）；規則在 src/lib/feeReplace.ts，
 *   伺服器 admin_replace_fee_plan 再檢查一次（migration 20261203000007）。
 * - 送出帶「打開表單時」的版本號（opened 快照，不跟著背景重新整理變）：別人在這之間改過就被伺服器擋下
 *   （PT409），不會蓋掉較新的內容；背景重新整理也不會把正在打的字洗掉。
 * - 成功畫面放在外層（saved）：改好之後管理頁資料會重新整理，原本的方案可能已結束（改價）或已刪掉（更正），
 *   如果成功畫面跟著「找這個方案」，會被「找不到這個方案」蓋掉，看不到結果。
 * - 送出不自動重試（retry: false）：網路斷在半路時伺服器可能已經改好，重送會被版本號擋下（PT409）或找不到
 *   原本的方案（更正後已刪掉，PT404），錯誤訊息會說明「可能已經改好了」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AddedFeePlanCard } from '@/components/admin/AddedFeePlanCard';
import { NewFeePlanFormView } from '@/components/admin/NewFeePlanFormView';
import { ReplaceModeCard } from '@/components/admin/ReplaceModeCard';
import { Button } from '@/components/common/Button';
import { Check, List, MapPinOff, Wallet } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useReplaceFeePlan } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import { adminErrorInfo } from '@/lib/adminError';
import type { NewFeePlanForm } from '@/lib/feeInput';
import {
  countReplaceErrors,
  editBlockReason,
  emptyReplaceChoice,
  feePlanToForm,
  replaceOutcomeLines,
  validateReplaceFeePlan,
  type ReplaceChoice,
  type ReplaceFeePlanErrors,
  type ReplacedFeePlan,
} from '@/lib/feeReplace';
import type { StallFeePlan, VenueDetail } from '@/types/domain';

const NO_ERRORS: ReplaceFeePlanErrors = { fields: {}, components: {} };

type Params = { id: string; pid?: string };

interface Saved {
  plan: ReplacedFeePlan;
  venueId: string;
  venueName: string;
}

export default function EditFeeScreen() {
  return (
    <AdminGate title="修改攤位費" needs="修改攤位費">
      <EditFeeContent />
    </AdminGate>
  );
}

function EditFeeContent() {
  const { id, pid } = useLocalSearchParams<Params>();
  const venue = useAdminVenue(id, true);
  const [saved, setSaved] = useState<Saved | null>(null);
  // 只看日期（生效日、能不能改）：換日時更新的共用時鐘
  const now = useClock('day');
  const backToVenue = (venueId: string) => router.dismissTo({ pathname: '/manage/[id]', params: { id: venueId } });

  if (saved) {
    const title = saved.plan.mode === 'change' ? `已修改「${saved.plan.planLabel}」攤位費` : `已更正「${saved.plan.planLabel}」攤位費`;
    return (
      <Screen>
        <AddedFeePlanCard
          plan={saved.plan}
          venueName={saved.venueName}
          title={title}
          outcome={replaceOutcomeLines(saved.plan, now)}
          onBackToVenue={() => backToVenue(saved.venueId)}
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
          message="可能已經刪除或合併到別的場地，不能修改攤位費。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  const target = pid ? (v.feePlans.find((p) => p.id === pid) ?? null) : null;
  const blocked = target ? editBlockReason(target, now) : null;
  if (!target || blocked) {
    return (
      <Screen>
        <EmptyState
          icon={Wallet}
          title={target ? '這個方案不能在 App 修改' : '找不到這個攤位費方案'}
          message={blocked ?? '可能已經修改或刪除。回到場地管理頁看最新的攤位費。'}
          action={<Button label="回到場地" icon={List} onPress={() => backToVenue(v.id)} />}
        />
      </Screen>
    );
  }
  // key：換一個方案才重新帶入；同一個方案背景重新整理（版本號變了）不洗掉正在打的字
  return (
    <FeePlanEditor
      key={target.id}
      venue={v}
      original={target}
      onSaved={(plan) => setSaved({ plan, venueId: v.id, venueName: v.name })}
    />
  );
}

function FeePlanEditor({
  venue: v,
  original,
  onSaved,
}: {
  venue: VenueDetail;
  original: StallFeePlan;
  onSaved: (plan: ReplacedFeePlan) => void;
}) {
  const replace = useReplaceFeePlan();
  // 打開表單那一刻的方案：送出的版本號、「內容有沒有改」與期間都跟它比（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<NewFeePlanForm>(() => feePlanToForm(opened));
  const [choice, setChoice] = useState<ReplaceChoice>(emptyReplaceChoice);
  const [showErrors, setShowErrors] = useState(false);
  const now = useClock('day');

  // 期間重疊用最新讀到的方案清單（別人剛新增的同名方案也算）
  const validation = validateReplaceFeePlan(opened, form, choice, { existing: v.feePlans, now });
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = replace.error ? adminErrorInfo(replace.error, 'replace_fee') : null;

  const update = (patch: Partial<NewFeePlanForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (replace.isError) replace.reset();
  };
  const updateChoice = (patch: Partial<ReplaceChoice>) => {
    setChoice((c) => ({ ...c, ...patch }));
    if (replace.isError) replace.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || replace.isPending) return;
    replace.mutate(validation.request, { onSuccess: onSaved });
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <NewFeePlanFormView
        venueName={v.name}
        form={form}
        onChange={update}
        errors={errors}
        errorCount={countReplaceErrors(errors)}
        showErrors={showErrors}
        busy={replace.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
        intro={
          <ReplaceModeCard
            original={opened}
            choice={choice}
            onChange={updateChoice}
            err={(f) => (showErrors ? (errors.fields[f] ?? null) : null)}
            now={now}
          />
        }
        submitLabel="儲存修改"
        submitIcon={Check}
        methodSubtitle="會記成這次修改的資料來源，確認時間是現在"
        formError={showErrors ? (errors.fields.content ?? null) : null}
      />
    </Screen>
  );
}
