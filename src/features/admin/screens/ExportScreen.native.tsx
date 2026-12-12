/**
 * 管理模式「CSV 匯出」（路由 /manage/export；只在 iOS／Android，網頁版 ExportScreen.tsx 導回首頁，ADR-0003）。
 * APP_SPEC §4.10 第 9 項；伺服器 migration 20261204000001（匯入範本格式三種）、20261212000001（總表、縣市摘要），
 * 規則在 src/lib/adminExport.ts，
 * 寫檔與分享在 src/services/files/shareCsv.ts。
 *
 * - 五種資料（比對用的全部場地總表、縣市摘要；匯入範本格式的場地、營業時段、攤位費）各一個檔案，
 *   一次匯出一種（每一頁都經 requestQueue，同時匯出兩種只會互相拖慢）
 * - 匯出中：螢幕不自動鎖定（鎖定後 App 會暫停、請求中斷）；要離開畫面先確認，離開＝停止匯出。
 *   和匯入不同：匯出沒有寫到伺服器，停下來不會留下做一半的資料，再匯出一次就好
 * - 完成後自動打開分享選單（iPhone 選「儲存到檔案」）；之後可以「再分享一次」，不用重新讀
 * - 重新匯出同一種資料時，先拿掉上一次的檔案：同一天的檔名相同，iOS 會從頭覆蓋那個檔案，
 *   匯出到一半時分享會分享到不完整的檔案
 */
import { Stack, usePreventRemove } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';

import { ExportGuideCard } from '@/components/admin/ExportGuideCard';
import { ExportKindCard, type ExportCardState } from '@/components/admin/ExportKindCard';
import { Screen } from '@/components/common/Screen';
import { ReLoginButton } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useRunExport } from '@/features/admin/useAdminExport';
import { EXPORT_KIND_ORDER, exportErrorInfo, exportFileName, type ExportKind } from '@/lib/adminExport';
import { taipeiToday } from '@/lib/datetime';
import { createCsvExportFile, type CsvExportFile } from '@/services/files/shareCsv';

type CardStates = Readonly<Record<ExportKind, ExportCardState>>;

// 由 EXPORT_KIND_ORDER 產生：新增一種匯出時不會漏掉這裡（漏了卡片會讀到 undefined）
const IDLE = Object.fromEntries(EXPORT_KIND_ORDER.map((k) => [k, { status: 'idle' }])) as CardStates;

/** 沒有對應說明的錯誤（理論上不會發生）：至少告訴他可以再試 */
const FALLBACK_MESSAGE = '匯出停下來了，請再匯出一次；一直失敗就把畫面截圖給 Claude 看。';

export default function ExportScreen() {
  return (
    <AdminGate title="CSV 匯出" needs="匯出資料">
      <ExportContent />
    </AdminGate>
  );
}

/** 匯出中不讓螢幕自動鎖定（只在掛上時有效，匯出結束就拿掉） */
function KeepScreenOn() {
  useKeepAwake('csv-export');
  return null;
}

function ExportContent() {
  const [states, setStates] = useState<CardStates>(IDLE);
  const [running, setRunning] = useState<ExportKind | null>(null);
  // 選了「停止並離開」：先解除離開前的確認（usePreventRemove 要求在同一個處理裡改成 false）
  const [leaving, setLeaving] = useState(false);
  // 連點兩下時 state 還沒更新，用 ref 擋（兩份匯出會同時寫同一個檔案）
  const busy = useRef(false);
  const controller = useRef<AbortController | null>(null);
  // 匯出完成的檔案（再分享一次用）；重新匯出同一種時先拿掉
  const files = useRef<Partial<Record<ExportKind, CsvExportFile>>>({});
  // 分享選單開著時再按一次不再開第二個（iOS 同時開兩個會失敗，畫面會誤報「打不開分享選單」）
  const sharing = useRef(false);
  const runExport = useRunExport();

  const setKind = (kind: ExportKind, next: ExportCardState) => setStates((s) => ({ ...s, [kind]: next }));

  // 離開畫面＝停止匯出（排隊中與進行中的請求一起取消，之後不再寫檔）
  useEffect(() => () => controller.current?.abort(), []);

  usePreventRemove(running !== null && !leaving, ({ repeat }) => {
    Alert.alert('匯出還在進行', '離開這個畫面會停止匯出，不會產生檔案（之後再匯出一次就好）。', [
      { text: '留下來', style: 'cancel' },
      {
        text: '停止並離開',
        style: 'destructive',
        onPress: () => {
          setLeaving(true);
          controller.current?.abort();
          repeat();
        },
      },
    ]);
  });

  const share = async (kind: ExportKind) => {
    const file = files.current[kind];
    if (!file || sharing.current) return;
    sharing.current = true;
    const markShareFailed = (failed: boolean) =>
      setStates((s) => {
        const cur = s[kind];
        return cur.status === 'done' && cur.shareFailed !== failed ? { ...s, [kind]: { ...cur, shareFailed: failed } } : s;
      });
    markShareFailed(false);
    try {
      await file.share();
    } catch {
      markShareFailed(true);
    } finally {
      sharing.current = false;
    }
  };

  const start = (kind: ExportKind) => {
    if (busy.current) return;
    busy.current = true;
    const ctrl = new AbortController();
    controller.current = ctrl;
    // 按下匯出的那一刻（事件處理函式裡，不是畫面重畫時）
    const today = taipeiToday(new Date());
    const fileName = exportFileName(kind, today);
    const file = createCsvExportFile(fileName);
    files.current = { ...files.current, [kind]: undefined };
    setLeaving(false);
    setRunning(kind);
    setKind(kind, { status: 'running', progress: null });
    runExport.mutate(
      {
        kind,
        sink: file,
        today,
        signal: ctrl.signal,
        onProgress: (progress) => setKind(kind, { status: 'running', progress }),
      },
      {
        onSuccess: (result) => {
          files.current = { ...files.current, [kind]: file };
          setKind(kind, { status: 'done', result, fileName, shareFailed: false });
          if (result.count > 0) void share(kind);
        },
        onError: (error) => {
          // 自己按停止（或離開畫面）：不算錯誤
          if (ctrl.signal.aborted) {
            setKind(kind, { status: 'stopped' });
            return;
          }
          const info = exportErrorInfo(error);
          setKind(kind, { status: 'failed', message: info.message || FALLBACK_MESSAGE, signOut: info.signOut });
        },
        onSettled: () => {
          busy.current = false;
          if (controller.current === ctrl) controller.current = null;
          setRunning(null);
        },
      },
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ gestureEnabled: running === null }} />
      {running ? <KeepScreenOn /> : null}
      <ExportGuideCard />
      {EXPORT_KIND_ORDER.map((kind) => {
        const state = states[kind];
        return (
          <ExportKindCard
            key={kind}
            kind={kind}
            state={state}
            busyWith={running}
            onExport={() => start(kind)}
            onStop={() => controller.current?.abort()}
            onShare={() => void share(kind)}
            errorAction={state.status === 'failed' && state.signOut ? <ReLoginButton /> : undefined}
          />
        );
      })}
    </Screen>
  );
}
