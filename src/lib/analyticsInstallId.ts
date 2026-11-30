/**
 * 匿名安裝 ID（ADR-0008 §4）的純函式：紀錄格式、90 天輪替規則。
 *
 * - 紀錄存在本機 kv（原生 SQLite、網頁 localStorage），key 見 services/analytics；內容 `{ id, createdDate }`，
 *   createdDate 是台灣日期 'YYYY-MM-DD'。這是 CLAUDE.md §7「只持久化公開參考資料與收藏」的明文例外（ADR-0008）。
 * - 輪替：建立滿 90 天後，在「第一個台灣週一（含剛好是週一那天）」之後的第一次開啟換新 ID。
 *   對齊週界：同一支手機在同一個台灣週不會同時用兩個 ID，北極星（每週不重複安裝數）不會重複計算。
 * - 日期一律當字串運算（src/lib/datetime.ts），不用 new Date('YYYY-MM-DD')（CLAUDE.md §5）。
 */
import { addDays, isDateOnly, weekdayOfDate } from './datetime';

export const INSTALL_ID_ROTATE_AFTER_DAYS = 90;

export interface InstallIdRecord {
  id: string;
  /** 建立日期（台灣日期 'YYYY-MM-DD'） */
  createdDate: string;
}

export interface InstallIdResolution {
  record: InstallIdRecord;
  /** 這個 ID 第一次開啟（本機沒有紀錄） */
  firstOpen: boolean;
  /** 因 90 天到期換了新 ID（新 ID 的第一個 app_open 帶 id_rotated: true，不算新安裝） */
  rotated: boolean;
  /** 紀錄有變，需要寫回本機 */
  changed: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && UUID_RE.test(s);
}

/** 建立日期 + 90 天之後（含當天）的第一個週一 */
export function rotationDueDate(createdDate: string): string {
  const d = addDays(createdDate, INSTALL_ID_ROTATE_AFTER_DAYS);
  const wd = weekdayOfDate(d);
  return wd === 1 ? d : addDays(d, 8 - wd);
}

/** 'YYYY-MM-DD' 字串可直接比大小（同長度、零補齊） */
export function shouldRotateInstallId(record: InstallIdRecord, todayTaipei: string): boolean {
  return todayTaipei >= rotationDueDate(record.createdDate);
}

/**
 * 決定這次開啟要用哪個 ID：沒有紀錄 → 新 ID（first_open）；到期 → 新 ID（rotated）；其他沿用。
 * newId 只在需要時呼叫。
 */
export function resolveInstallId(
  existing: InstallIdRecord | null,
  todayTaipei: string,
  newId: () => string,
): InstallIdResolution {
  if (!isDateOnly(todayTaipei)) throw new Error(`今天的日期格式不對：${todayTaipei}`);
  if (!existing) {
    return { record: { id: newId(), createdDate: todayTaipei }, firstOpen: true, rotated: false, changed: true };
  }
  if (shouldRotateInstallId(existing, todayTaipei)) {
    return { record: { id: newId(), createdDate: todayTaipei }, firstOpen: false, rotated: true, changed: true };
  }
  return { record: existing, firstOpen: false, rotated: false, changed: false };
}

export function serializeInstallIdRecord(r: InstallIdRecord): string {
  return JSON.stringify({ id: r.id, createdDate: r.createdDate });
}

/** 解析本機紀錄；壞掉或格式不符回傳 null（當成沒有紀錄，會產生新 ID） */
export function parseInstallIdRecord(raw: string | null): InstallIdRecord | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null; // 壞掉的 JSON：當成沒有紀錄
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { id, createdDate } = v as { id?: unknown; createdDate?: unknown };
  if (!isUuid(id) || typeof createdDate !== 'string' || !isDateOnly(createdDate)) return null;
  return { id, createdDate };
}
