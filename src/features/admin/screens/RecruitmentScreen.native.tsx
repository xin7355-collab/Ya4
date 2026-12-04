/**
 * 管理模式「新增招商資訊」與「更新這筆」（路由 /manage/[id]/recruitment；只在 iOS／Android，網頁版 RecruitmentScreen.tsx 導回首頁，ADR-0003）。
 * 網址帶 rid（招商 id）＝更新那一筆，沒帶＝新增。
 *
 * - 表單檢查在手機上先做一次（src/lib/recruitmentInput.ts，含「和現有的某一筆一模一樣」），伺服器
 *   admin_add_recruitment／admin_update_recruitment 再檢查一次，並決定可信度、來源與確認時間。
 * - 更新帶「打開表單時」的版本號（opened 快照，不跟著背景重新整理變）：別人在這之間改過就被伺服器擋下
 *   （PT409），不會蓋掉較新的內容；背景重新整理也不會把正在打的字洗掉。
 * - 送出不自動重試（retry: false）：網路斷在半路時伺服器可能已經存好，重送會被重複檢查或版本號擋下，
 *   錯誤訊息會說明「其實已經存好了」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { RecruitmentFormView } from '@/components/admin/RecruitmentFormView';
import { SavedRecruitmentCard } from '@/components/admin/SavedRecruitmentCard';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useSaveRecruitment } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import { adminErrorInfo } from '@/lib/adminError';
import {
  countRecruitmentErrors,
  emptyRecruitmentForm,
  recruitmentFormFrom,
  recruitmentPreview,
  recruitmentWarnings,
  validateRecruitmentForm,
  type RecruitmentErrors,
  type RecruitmentForm,
} from '@/lib/recruitmentInput';
import type { Recruitment, VenueDetail } from '@/types/domain';

const NO_ERRORS: RecruitmentErrors = {};

type Params = { id: string; rid?: string };

export default function RecruitmentScreen() {
  const { rid } = useLocalSearchParams<Params>();
  const title = rid ? '更新招商資訊' : '新增招商資訊';
  return (
    <AdminGate title={title} needs={title}>
      <RecruitmentContent />
    </AdminGate>
  );
}

function RecruitmentContent() {
  const { id, rid } = useLocalSearchParams<Params>();
  const venue = useAdminVenue(id, true);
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
          message="可能已經刪除或合併到別的場地，不能新增招商資訊。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  const target = rid ? (v.recruitments.find((r) => r.id === rid) ?? null) : null;
  if (rid && !target) {
    return (
      <Screen>
        <EmptyState
          icon={MapPinOff}
          title="找不到這筆招商資訊"
          message="可能已經刪除。回到場地管理頁看最新的招商清單。"
          action={<Button label="回到場地" icon={List} onPress={() => backToVenue(v.id)} />}
        />
      </Screen>
    );
  }
  // key：換一筆才重新帶入；同一筆背景重新整理（版本號變了）不洗掉正在打的字
  return <RecruitmentEditor key={target?.id ?? 'new'} venue={v} target={target} onBack={() => backToVenue(v.id)} />;
}

function RecruitmentEditor({
  venue: v,
  target,
  onBack,
}: {
  venue: VenueDetail;
  target: Recruitment | null;
  onBack: () => void;
}) {
  const save = useSaveRecruitment();
  // 打開表單那一刻的內容與版本號（送出時比對用；見檔頭）
  const [opened] = useState(() => (target ? { target, ...recruitmentFormFrom(target) } : null));
  const [form, setForm] = useState<RecruitmentForm>(() => opened?.form ?? emptyRecruitmentForm());
  const [showErrors, setShowErrors] = useState(false);
  const [saved, setSaved] = useState<{ recruitment: Recruitment; title: string } | null>(null);
  // 截止時刻（例：17:00）的提醒要到分鐘：每分鐘更新的共用時鐘
  const now = useClock('minute');

  const mode = opened ? 'update' : 'add';
  const validation = validateRecruitmentForm(v.id, form, { now, target: opened?.target, existing: v.recruitments });
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const unchanged = validation.ok && validation.unchanged;
  const errorInfo = save.error ? adminErrorInfo(save.error, mode === 'update' ? 'update_recruitment' : 'add_recruitment') : null;

  const update = (patch: Partial<RecruitmentForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (save.isError) save.reset();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || save.isPending) return;
    const title = mode === 'add' ? '已新增招商資訊' : unchanged ? '已重新確認招商資訊' : '已更新招商資訊';
    save.mutate(validation.request, { onSuccess: (recruitment) => setSaved({ recruitment, title }) });
  };
  const addAnother = () => {
    // 同一份公告常常有好幾期：確認方式與公告網址留著，其他清空
    setForm((f) => ({ ...emptyRecruitmentForm(), method: f.method, evidenceUrl: f.evidenceUrl }));
    setShowErrors(false);
    setSaved(null);
    save.reset();
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      {saved ? (
        <SavedRecruitmentCard
          title={saved.title}
          recruitment={saved.recruitment}
          venueName={v.name}
          now={now}
          onAddAnother={mode === 'add' ? addAnother : undefined}
          onBackToVenue={onBack}
        />
      ) : (
        <RecruitmentFormView
          venueName={v.name}
          mode={mode}
          form={form}
          onChange={update}
          errors={errors}
          errorCount={countRecruitmentErrors(errors)}
          showErrors={showErrors}
          notes={opened?.notes ?? []}
          warnings={recruitmentWarnings(form, now)}
          preview={recruitmentPreview(v.id, form, now)}
          unchanged={unchanged}
          now={now}
          busy={save.isPending}
          submitError={errorInfo?.message || null}
          submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
          onSubmit={submit}
        />
      )}
    </Screen>
  );
}
