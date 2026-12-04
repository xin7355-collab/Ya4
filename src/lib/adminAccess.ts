/**
 * 管理畫面要顯示什麼（純函式；jest：__tests__/adminAccess.test.ts）。APP_SPEC §4.9「登入後非管理員看不到任何管理畫面」。
 *
 * 只有一種情況顯示管理內容：有連線雲端資料庫、登入流程走完（兩步驟驗證 aal2，step＝ready）、
 * my_roles() 讀到了而且說是管理員。其他一律不顯示內容（內容元件不掛上，裡面的查詢也不會發出）：
 * - 讀權限失敗（網路）→ 'roles-error'：給「重新載入」，不誤說成「不是管理員」
 * - 完成兩步驟驗證，但資料庫說不是管理員（含只有審核員角色）→ 'not-admin'
 * 這裡只決定顯示什麼；真正的權限在資料庫（每個 admin RPC 第一行 is_admin()＝admin 角色＋aal2，SQL 測試 45）。
 *
 * 用在：管理畫面共用的 AdminGate（場地清單、新增場地、匯入匯出…）與管理首頁 AdminHome（/staff 登入完成後）。
 */
import type { MyRoles, StaffStep } from './staffAuth';

export type RolesAccess = 'checking' | 'roles-error' | 'not-admin' | 'admin';
export type AdminAccess = 'demo' | 'signed-out' | RolesAccess;

export interface RolesState {
  /** my_roles() 還在讀 */
  pending: boolean;
  /** 讀失敗（含重讀失敗、手上還有舊資料：權限可能已被拿掉，不沿用） */
  failed: boolean;
  roles: Pick<MyRoles, 'isAdmin'> | undefined;
}

/** 已完成登入（aal2）之後，依 my_roles() 決定 */
export function rolesAccess(r: RolesState): RolesAccess {
  if (r.pending) return 'checking';
  if (r.failed || !r.roles) return 'roles-error';
  // 嚴格比對 true：解析壞掉的值（undefined、字串）一律當成不是管理員
  return r.roles.isAdmin === true ? 'admin' : 'not-admin';
}

export function adminAccess(input: {
  /** 有沒有連線雲端資料庫（示意資料模式沒有登入） */
  configured: boolean;
  /** 登入狀態還在讀（開 App 時從鑰匙圈讀出 session） */
  stepPending: boolean;
  /** 登入走到哪一步；讀失敗是 undefined（當成還沒登入） */
  step: StaffStep['kind'] | undefined;
  roles: RolesState;
}): AdminAccess {
  if (!input.configured) return 'demo';
  if (input.stepPending) return 'checking';
  // 設定或輸入兩步驟驗證碼的途中（aal1）還不算登入：資料庫的 is_admin() 也是看 aal2
  if (input.step !== 'ready') return 'signed-out';
  return rolesAccess(input.roles);
}
