/**
 * 管理模式「修改基本資料」（路由 /manage/[id]/edit-venue；只在 iOS／Android，網頁版 EditVenueScreen.tsx
 * 導回首頁，ADR-0003）。
 *
 * - 打開時把場地帶進表單（venueToEditForm），先選怎麼改：查證後修改走 admin_update_venue（migration
 *   20261203000010，確認方式必選、確認時間換成現在）；只改錯字走 admin_fix_venue_typo（20261203000011，
 *   來源與確認時間不動）。規則在 src/lib/adminVenueEdit.ts，伺服器再檢查一次。
 * - 切換修改方式不清掉打過的字（兩種方式共用同一份表單）；只改錯字存不了的修改由表單列出來，按「改回原本的」才換回。
 * - 送出帶「打開表單時」的版本號（opened 快照，不跟著背景重新整理變）：別人在這之間改過、或剛按過「確認資料仍正確」，
 *   伺服器擋下（PT409），不會蓋掉較新的內容；背景重新整理也不會把正在打的字洗掉。「內容有沒有改」也跟打開時的比。
 * - 成功畫面放在外層（saved）：改好之後管理頁資料會重新整理、版本號會變，成功畫面不能跟著重新讀到的場地重畫。
 * - 送出不自動重試（retry: false）：網路斷在半路時伺服器可能已經改好，重送會被版本號擋下（PT409），
 *   錯誤訊息會說明「可能已經改好了」。
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { EditVenueFormView } from '@/components/admin/EditVenueFormView';
import { UpdatedVenueCard } from '@/components/admin/UpdatedVenueCard';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard, ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue, useFixVenueTypo, useUpdateVenue } from '@/features/admin/useAdmin';
import { adminErrorInfo } from '@/lib/adminError';
import {
  countEditVenueFieldErrors,
  legalBasisHint,
  typoConflicts,
  typoEditableFields,
  typoModeNote,
  typoRevertPatch,
  updatedVenueOutcomeLines,
  validateVenueEdit,
  venueToEditForm,
  type EditVenueErrors,
  type EditVenueForm,
  type EditableVenue,
  type UpdatedVenue,
  type VenueEditMode,
} from '@/lib/adminVenueEdit';

const NO_ERRORS: EditVenueErrors = {};

interface Saved {
  venue: UpdatedVenue;
  mode: VenueEditMode;
  outcome: string[];
}

export default function EditVenueScreen() {
  return (
    <AdminGate title="修改基本資料" needs="修改場地基本資料">
      <EditVenueContent />
    </AdminGate>
  );
}

function EditVenueContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [saved, setSaved] = useState<Saved | null>(null);
  const backToVenue = (venueId: string) => router.dismissTo({ pathname: '/manage/[id]', params: { id: venueId } });

  if (saved) {
    return (
      <Screen>
        <UpdatedVenueCard
          venue={saved.venue}
          mode={saved.mode}
          outcome={saved.outcome}
          onBackToVenue={() => backToVenue(saved.venue.id)}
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
          message="可能已經刪除或合併到別的場地，不能修改。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }
  // key：換一個場地才重新帶入；同一個場地背景重新整理（版本號變了）不洗掉正在打的字
  return (
    <VenueEditor
      key={venue.data.id}
      original={venue.data}
      onSaved={(updated, before, mode) =>
        setSaved({ venue: updated, mode, outcome: updatedVenueOutcomeLines(before, updated) })
      }
    />
  );
}

function VenueEditor({
  original,
  onSaved,
}: {
  original: EditableVenue;
  onSaved: (updated: UpdatedVenue, before: EditableVenue, mode: VenueEditMode) => void;
}) {
  const update = useUpdateVenue();
  const fix = useFixVenueTypo();
  // 打開表單那一刻的場地：送出的版本號、「內容有沒有改」、合法性能不能改回未查證、只改錯字看得到哪幾格
  // 都跟它比（見檔頭）
  const [opened] = useState(original);
  const [form, setForm] = useState<EditVenueForm>(() => venueToEditForm(opened));
  const [mode, setMode] = useState<VenueEditMode | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const validation = validateVenueEdit(opened, form, mode);
  const errors = validation.ok ? NO_ERRORS : validation.errors;
  // 同一時間只會有一個失敗（改任何東西、換修改方式都會清掉上一次的錯誤）；兩種方式的網路錯誤說法相同
  const failed = update.error ?? fix.error;
  const errorInfo = failed ? adminErrorInfo(failed, 'update_venue') : null;
  const busy = update.isPending || fix.isPending;

  const clearSubmitError = () => {
    if (update.isError) update.reset();
    if (fix.isError) fix.reset();
  };
  const change = (patch: Partial<EditVenueForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    clearSubmitError();
  };
  const changeMode = (next: VenueEditMode) => {
    setMode(next);
    clearSubmitError();
  };
  const submit = () => {
    setShowErrors(true);
    if (!validation.ok || busy) return;
    const s = validation.submit;
    if (s.mode === 'typo') fix.mutate(s.request, { onSuccess: (updated) => onSaved(updated, opened, 'typo') });
    else update.mutate(s.request, { onSuccess: (updated) => onSaved(updated, opened, 'verified') });
  };

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <EditVenueFormView
        venueName={opened.name}
        mode={mode}
        onModeChange={changeMode}
        typoFields={typoEditableFields(opened)}
        typoNote={typoModeNote(opened)}
        onRevertTypoConflicts={() => change(typoRevertPatch(opened, typoConflicts(opened, form)))}
        form={form}
        onChange={change}
        errors={errors}
        fieldErrorCount={countEditVenueFieldErrors(errors)}
        showErrors={showErrors}
        legalHint={legalBasisHint(opened)}
        busy={busy}
        submitError={errorInfo?.message || null}
        submitAction={errorInfo?.signOut ? <ReLoginButton /> : null}
        onSubmit={submit}
      />
    </Screen>
  );
}
