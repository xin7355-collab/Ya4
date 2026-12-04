/**
 * 管理模式「修改／結束這個時段」（路由 /manage/[id]/edit-session?sid=時段 id；只在 iOS／Android，網頁版
 * EditSessionScreen.tsx 導回首頁，ADR-0003）。
 *
 * - 打開時把原本的時段帶進表單（sessionToForm），先選怎麼改（從某天起改／更正／結束營業）；規則在
 *   src/lib/sessionReplace.ts，伺服器 admin_replace_session 再檢查一次（migration 20261203000009）。
 * - 結束營業不用填時段內容：表單只剩「最後一天營業」與確認方式（藏起來的內容欄不檢查、不送出）。
 * - 送出帶「打開表單時」的版本號（opened 快照，不跟著背景重新整理變）：別人在這之間改過就被伺服器擋下
 *   （PT409），不會蓋掉較新的內容；背景重新整理也不會把正在打的字洗掉。
 * - 成功畫面放在外層（saved）：改好之後管理頁資料會重新整理，原本的時段可能已結束或已刪掉（更正），
 *   如果成功畫面跟著「找這個時段」，會被「找不到這個時段」蓋掉，看不到結果。
 * - 送出不自動重試（retry: false）：網路斷在半路時伺服器可能已經改好，重送會被版本號擋下（PT409）或找不到
 *   原本的時段（更正後已刪掉，PT404），錯誤訊息會說明「可能已經改好了」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { AddedSessionCard } from '@/components/admin/AddedSessionCard';
import { NewSessionFormView } from '@/components/admin/NewSessionFormView';
import { ReplaceSessionModeCard } from '@/components/admin/ReplaceSessionModeCard';
import { Button } from '@/components/common/Button';
import { CalendarClock, CalendarX, Check, List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { SESSION_TYPES } from '@/constants/kinds';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useReplaceSession } from '@/features/admin/useAdmin';
import { useClock } from '@/hooks/useClock';
import { adminErrorInfo } from '@/lib/adminError';
import type { NewSessionForm } from '@/lib/sessionInput';
import {
  canEditSession,
  countReplaceSessionErrors,
  emptySessionReplaceChoice,
  replaceSessionOutcomeLines,
  sessionToForm,
  validateReplaceSession,
  type ReplaceSessionErrors,
  type ReplacedSession,
  type SessionReplaceChoice,
} from '@/lib/sessionReplace';
import type { VenueDetail, VenueSession } from '@/types/domain';

const NO_ERRORS: ReplaceSessionErrors = {};

type Params = { id: string; sid?: string };

interface Saved {
  session: ReplacedSession;
  venueId: string;
  venueName: string;
}

const SAVED_TITLE: Readonly<Record<ReplacedSession['mode'], string>> = {
  change: '已修改',
  correct: '已更正',
  end: '已結束',
};

export default function EditSessionScreen() {
  return (
    <AdminGate title="修改營業時段" needs="修改營業時段">
      <EditSessionContent />
    </AdminGate>
  );
}

function EditSessionContent() {
  const { id, sid } = useLocalSearchParams<Params>();
  const venue = useAdminVenue(id, true);
  const [saved, setSaved] = useState<Saved | null>(null);
  // 只看日期（生效日、時段結束了沒）：換日時更新的共用時鐘
  const now = useClock('day');
  const backToVenue = (venueId: string) => router.dismissTo({ pathname: '/manage/[id]', params: { id: venueId } });

  if (saved) {
    const label = SESSION_TYPES[saved.session.sessionType].label;
    return (
      <Screen>
        <AddedSessionCard
          session={saved.session}
          venueName={saved.venueName}
          title={`${SAVED_TITLE[saved.session.mode]}「${label}」時段`}
          outcome={replaceSessionOutcomeLines(saved.session, now)}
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
          message="可能已經刪除或合併到別的場地，不能修改營業時段。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  const v = venue.data;
  const target = sid ? (v.sessions.find((s) => s.id === sid) ?? null) : null;
  if (!target || !canEditSession(target, now)) {
    return (
      <Screen>
        <EmptyState
          icon={CalendarClock}
          title={target ? '這個時段已經結束' : '找不到這個營業時段'}
          message={
            target
              ? '已結束的時段是歷史紀錄，不能再修改；現在的營業時間請修改現行的時段，或新增時段。'
              : '可能已經修改或刪除。回到場地管理頁看最新的營業時段。'
          }
          action={<Button label="回到場地" icon={List} onPress={() => backToVenue(v.id)} />}
        />
      </Screen>
    );
  }
  // key：換一個時段才重新帶入；同一個時段背景重新整理（版本號變了）不洗掉正在打的字
  return (
    <SessionEditor
      key={target.id}
      venue={v}
      original={target}
      onSaved={(session) => setSaved({ session, venueId: v.id, venueName: v.name })}
    />
  );
}

function SessionEditor({
  venue: v,
  original,
  onSaved,
}: {
  venue: VenueDetail;
  original: VenueSession;
  onSaved: (session: ReplacedSession) => void;
}) {
  const replace = useReplaceSession();
  // 打開表單那一刻的時段：送出的版本號、「內容有沒有改」與期間都跟它比（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<NewSessionForm>(() => sessionToForm(opened));
  const [choice, setChoice] = useState<SessionReplaceChoice>(emptySessionReplaceChoice);
  const [showErrors, setShowErrors] = useState(false);
  const now = useClock('day');

  // 期間重疊用最新讀到的時段清單（別人剛新增的一樣的時段也算）
  const validation = validateReplaceSession(opened, form, choice, { existing: v.sessions, now });
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  const errorInfo = replace.error ? adminErrorInfo(replace.error, 'replace_session') : null;
  const ending = choice.mode === 'end';

  const update = (patch: Partial<NewSessionForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    if (replace.isError) replace.reset();
  };
  const updateChoice = (patch: Partial<SessionReplaceChoice>) => {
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
      <NewSessionFormView
        venueName={v.name}
        form={form}
        onChange={update}
        errors={errors}
        errorCount={countReplaceSessionErrors(errors)}
        showErrors={showErrors}
        busy={replace.isPending}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
        intro={
          <ReplaceSessionModeCard
            original={opened}
            choice={choice}
            onChange={updateChoice}
            err={(f) => (showErrors ? (errors[f] ?? null) : null)}
            now={now}
          />
        }
        hideContent={ending}
        submitLabel={ending ? '結束這個時段' : '儲存修改'}
        submitIcon={ending ? CalendarX : Check}
        methodSubtitle="會記成這次修改的資料來源，確認時間是現在"
        formError={showErrors ? (errors.content ?? null) : null}
      />
    </Screen>
  );
}
