/**
 * 管理模式「CSV 匯入」：場地、營業時段、攤位費（路由 /manage/import；只在 iOS／Android，
 * 網頁版 ImportScreen.tsx 導回首頁，ADR-0003）。APP_SPEC §4.10 第 7 項；伺服器 migration 20261203000014、
 * 20261204000002；三種資料的說法與讀檔在 src/lib/importKinds.ts，上傳與套用在 src/lib/adminImport.ts。
 *
 * 四個步驟：選檔（選類型＋說明＋最近的匯入）→ 預覽＋資料來源 → 匯入中（上傳＋套用）→ 結果。
 * - 讀檔、解析在手機上做，只上傳檢查通過的列；伺服器再檢查一次（重複、場地找不到、座標換算…）
 * - 選錯類型時讀檔會改用對的那一種（類型跟著換，回到選檔時看到的是那一種的說明）
 * - 匯入中（runImport）由這個畫面持有，不放在 effect 裡開始：開發模式的 StrictMode 會把 effect 跑兩次，
 *   同一個批次會被同時送兩份
 * - 中斷時保留最後一次進度（run），「繼續匯入」從斷掉的地方接著做（已上傳的批次遇到列號重複＝已經上傳，跳過）
 * - 匯入中：螢幕不自動鎖定（鎖定後 App 會暫停、請求中斷）；要離開畫面先確認（離開後匯入會在背景繼續，
 *   App 被關掉就停在一半，可以從「最近的匯入」接著做）
 */
import { Stack, usePreventRemove } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { useRef, useState } from 'react';
import { Alert } from 'react-native';

import { ImportProgressCard } from '@/components/admin/ImportProgressCard';
import { Screen } from '@/components/common/Screen';
import { ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { ImportPickStep } from '@/features/admin/import/ImportPickStep';
import { ImportPreviewStep } from '@/features/admin/import/ImportPreviewStep';
import { ImportResultStep } from '@/features/admin/import/ImportResultStep';
import { useCancelImport, useRunImport } from '@/features/admin/useAdminImport';
import {
  cancelResultText,
  importRunErrorInfo,
  resumeImportRun,
  runCancelConfirmText,
  type ImportBatchSummary,
  type ImportEntityType,
  type ImportRowPayload,
  type ImportRun,
} from '@/lib/adminImport';
import { adminErrorInfo } from '@/lib/adminError';
import { taipeiToday } from '@/lib/datetime';
import { prepareImport, switchedKindNotice, type PreparedImport } from '@/lib/importKinds';
import { CSV_READ_FAILED_MESSAGE, pickCsvFile } from '@/services/files/csvPicker';

type Step =
  | { kind: 'pick'; notice: string | null; problem: string | null }
  /**
   * seq：每選一次檔案加 1，當預覽的 key（選了另一個檔案時重新建立預覽，不留上一個檔案的地圖與名稱）；
   * notice：讀檔時改了類型的說明
   */
  | { kind: 'preview'; fileName: string | null; prepared: PreparedImport; notice: string | null; seq: number }
  | { kind: 'run'; prepared: PreparedImport | null }
  | { kind: 'result'; batchId: string; prepared: PreparedImport | null };

const START: Step = { kind: 'pick', notice: null, problem: null };

export default function ImportScreen() {
  return (
    <AdminGate title="CSV 匯入" needs="匯入資料">
      <ImportContent />
    </AdminGate>
  );
}

/** 匯入中不讓螢幕自動鎖定（只在掛上時有效，匯入結束就拿掉） */
function KeepScreenOn() {
  useKeepAwake('csv-import');
  return null;
}

function ImportContent() {
  const [step, setStep] = useState<Step>(START);
  // 要匯入哪一種資料（選檔頁的說明與範本、讀檔用哪一種規則）
  const [type, setType] = useState<ImportEntityType>('venues');
  const [run, setRun] = useState<ImportRun<ImportRowPayload> | null>(null);
  const [picking, setPicking] = useState(false);
  // 連點兩下時 state 還沒更新，用 ref 擋（同時開兩個選檔器，第二個會被當成取消）
  const pickingRef = useRef(false);
  const pickSeq = useRef(0);
  // 確認視窗開著時再按一次「放棄」不再疊一個視窗（Android 會疊兩個，兩個都按會送兩次）
  const askingCancel = useRef(false);
  const runImport = useRunImport();
  const cancelRun = useCancelImport();
  const running = runImport.isPending;

  // 離開前確認；「離開」＝解除阻擋並照原本的動作離開（repeat）
  usePreventRemove(running, ({ repeat }) => {
    Alert.alert('匯入還在進行', '離開這個畫面，匯入會在背景繼續；App 被關掉就會停在一半，之後可以在「最近的匯入」接著做。', [
      { text: '留下來', style: 'cancel' },
      { text: '離開', style: 'destructive', onPress: repeat },
    ]);
  });

  const startRun = (next: ImportRun<ImportRowPayload>, prepared: PreparedImport | null) => {
    if (runImport.isPending) return;
    cancelRun.reset();
    setRun(next);
    setStep({ kind: 'run', prepared });
    runImport.mutate(
      { run: next, onUpdate: setRun },
      { onSuccess: (done) => setStep({ kind: 'result', batchId: done.batchId, prepared }) },
    );
  };

  const pick = async () => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    try {
      const picked = await pickCsvFile();
      if (picked.status === 'canceled') return;
      if (picked.status === 'problem') {
        setStep({ kind: 'pick', notice: null, problem: picked.message });
        return;
      }
      const planned = prepareImport(type, picked.text, taipeiToday(new Date()));
      if (!planned.ok) {
        setStep({ kind: 'pick', notice: null, problem: planned.message });
        return;
      }
      const { prepared, switchedFrom } = planned;
      if (switchedFrom) setType(prepared.type);
      pickSeq.current += 1;
      setStep({
        kind: 'preview',
        fileName: picked.fileName,
        prepared,
        notice: switchedFrom ? switchedKindNotice(switchedFrom, prepared.type) : null,
        seq: pickSeq.current,
      });
    } catch {
      setStep({ kind: 'pick', notice: null, problem: CSV_READ_FAILED_MESSAGE });
    } finally {
      pickingRef.current = false;
      setPicking(false);
    }
  };

  const askCancelRun = (current: ImportRun<ImportRowPayload>, prepared: PreparedImport | null) => {
    if (cancelRun.isPending || runImport.isPending || askingCancel.current) return;
    askingCancel.current = true;
    const done = () => {
      askingCancel.current = false;
    };
    Alert.alert(
      '放棄這次匯入？',
      runCancelConfirmText(current),
      [
        { text: '取消', style: 'cancel', onPress: done },
        {
          text: '放棄',
          style: 'destructive',
          onPress: () => {
            done();
            cancelRun.mutate(current.batchId, {
              onSuccess: (r) =>
                setStep(
                  r.result === 'deleted'
                    ? { kind: 'pick', notice: cancelResultText(r, current.entityType), problem: null }
                    : { kind: 'result', batchId: r.batchId, prepared },
                ),
            });
          },
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  let body;
  switch (step.kind) {
    case 'pick':
      body = (
        <ImportPickStep
          type={type}
          onTypeChange={(next) => {
            setType(next);
            // 選檔的問題是上一種資料的說法（例如缺哪一欄），換類型就拿掉
            setStep(START);
          }}
          notice={step.notice}
          problem={step.problem}
          picking={picking}
          onPick={() => void pick()}
          onResume={(b: ImportBatchSummary) => startRun(resumeImportRun(b), null)}
          onOpenResult={(b) => setStep({ kind: 'result', batchId: b.id, prepared: null })}
        />
      );
      break;
    case 'preview':
      body = (
        <ImportPreviewStep
          key={step.seq}
          fileName={step.fileName}
          prepared={step.prepared}
          notice={step.notice}
          picking={picking}
          onPickAgain={() => void pick()}
          onStarted={(next) => startRun(next, step.prepared)}
        />
      );
      break;
    case 'run': {
      const info = runImport.error ? importRunErrorInfo(runImport.error) : null;
      const cancelInfo = cancelRun.error ? adminErrorInfo(cancelRun.error, 'cancel_import') : null;
      body = run ? (
        <ImportProgressCard
          run={run}
          running={running}
          error={info?.message || null}
          errorAction={info?.signOut ? <ReLoginButton /> : undefined}
          onContinue={() => startRun(run, step.prepared)}
          onCancel={() => askCancelRun(run, step.prepared)}
          cancelling={cancelRun.isPending}
          cancelError={cancelInfo?.message || null}
        />
      ) : null;
      break;
    }
    case 'result':
      body = <ImportResultStep batchId={step.batchId} prepared={step.prepared} onImportAnother={() => setStep(START)} />;
      break;
  }

  return (
    <Screen scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'interactive' }}>
      <Stack.Screen options={{ gestureEnabled: !running }} />
      {running ? <KeepScreenOn /> : null}
      {body}
    </Screen>
  );
}
