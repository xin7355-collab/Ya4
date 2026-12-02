/**
 * 工作人員（管理員）登入：Email＋密碼 → 兩步驟驗證（TOTP）→ aal2（ADR-0003、ADR-0004）。
 *
 * - 每個網路呼叫都經過全域 requestQueue（同時最多 2 個，CLAUDE.md §7）。
 * - 錯誤一律翻成中文、說明下一步（src/lib/staffAuth.ts 的 staffAuthErrorMessage），不把英文原文丟給使用者。
 * - 權限只看 `my_roles()`（查 private.user_roles＋aal2），絕不讀 user_metadata。
 * - 只在 iOS／Android 使用；網頁版不顯示登入入口（ADR-0003）。
 */
import { requestQueue } from '@/lib/requestQueue';
import {
  nextStaffStep,
  normalizeTotpCode,
  parseMyRoles,
  staffAuthErrorMessage,
  staleUnverifiedTotpIds,
  type AuthErrorLike,
  type MyRoles,
  type StaffStep,
} from '@/lib/staffAuth';
import { STAFF_SESSION_KEY, staffSessionStorage } from '@/services/auth/sessionStorage';
import { getSupabase } from '@/services/supabase/client';

export class StaffAuthError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'StaffAuthError';
  }
}

export interface TotpEnrollment {
  factorId: string;
  /** 驗證器要用的金鑰（base32），給使用者手動輸入或複製 */
  secret: string;
  /** otpauth:// 連結：iPhone 點了會問要不要加到「密碼」App */
  uri: string;
}

/** 驗證器裡顯示的名稱 */
const TOTP_ISSUER = '攤販人生';
const TOTP_FRIENDLY_NAME = '攤販人生管理員';

function client() {
  const c = getSupabase();
  if (!c) throw new StaffAuthError('尚未設定雲端資料庫，示意資料模式不能登入。');
  return c;
}

function fail(error: AuthErrorLike): never {
  throw new StaffAuthError(staffAuthErrorMessage(error), error.code ?? undefined);
}

/** 目前登入到哪一步（沒登入／要設定兩步驟驗證／要輸入驗證碼／完成） */
export async function loadStaffStep(): Promise<StaffStep> {
  const c = client();
  // getSession 只讀本機保存的 session（必要時才更新 token），沒登入就不必再打網路
  const { data, error } = await c.auth.getSession();
  if (error) fail(error);
  if (!data.session) return { kind: 'signed-out' };
  const aal = await requestQueue.run(() => c.auth.mfa.getAuthenticatorAssuranceLevel());
  if (aal.error) fail(aal.error);
  if (aal.data.currentLevel === 'aal2') return { kind: 'ready' };
  const factors = await requestQueue.run(() => c.auth.mfa.listFactors());
  if (factors.error) fail(factors.error);
  return nextStaffStep({ signedIn: true, currentLevel: aal.data.currentLevel, factors: factors.data.all });
}

export async function signInStaff(email: string, password: string): Promise<StaffStep> {
  const trimmed = email.trim();
  if (!trimmed || !password) throw new StaffAuthError('請輸入 Email 和密碼。');
  const c = client();
  const res = await requestQueue.run(() => c.auth.signInWithPassword({ email: trimmed, password }));
  if (res.error) fail(res.error);
  return loadStaffStep();
}

/**
 * 開始設定兩步驟驗證。先清掉之前設定到一半的（unverified）TOTP，否則同名會撞 mfa_factor_name_conflict；
 * 已驗證的不在這裡動（那時流程會走 challenge，不會來到這裡）。
 */
export async function startTotpEnrollment(): Promise<TotpEnrollment> {
  const c = client();
  const list = await requestQueue.run(() => c.auth.mfa.listFactors());
  if (list.error) fail(list.error);
  for (const factorId of staleUnverifiedTotpIds(list.data.all)) {
    const removed = await requestQueue.run(() => c.auth.mfa.unenroll({ factorId }));
    if (removed.error) fail(removed.error);
  }
  const res = await requestQueue.run(() =>
    c.auth.mfa.enroll({ factorType: 'totp', issuer: TOTP_ISSUER, friendlyName: TOTP_FRIENDLY_NAME }),
  );
  if (res.error) fail(res.error);
  return { factorId: res.data.id, secret: res.data.totp.secret, uri: res.data.totp.uri };
}

/** 輸入驗證器上的 6 碼：設定時用來確認、之後每次登入也用它（成功後 session 升到 aal2） */
export async function verifyTotp(factorId: string, rawCode: string): Promise<StaffStep> {
  const code = normalizeTotpCode(rawCode);
  if (!code) throw new StaffAuthError('請輸入驗證器上的 6 位數字。');
  const c = client();
  const res = await requestQueue.run(() => c.auth.mfa.challengeAndVerify({ factorId, code }));
  if (res.error) fail(res.error);
  return loadStaffStep();
}

/** 目前登入者的角色與實際權限（UI 用；真正的權限由 RLS 與 RPC 把關） */
export async function fetchMyRoles(): Promise<MyRoles> {
  const c = client();
  const res = await requestQueue.run(() => c.rpc('my_roles'));
  if (res.error) throw new StaffAuthError('讀不到管理權限，請確認網路後再試一次。', res.error.code);
  return parseMyRoles(res.data);
}

/**
 * 登出（只登出這支手機）。supabase-js 在網路失敗時會回傳錯誤、**不清**本機 session，
 * 所以這時自己把保存的 session 刪掉，不讓人卡在「登出不了」。
 */
export async function signOutStaff(): Promise<void> {
  const c = getSupabase();
  if (!c) return;
  const res = await requestQueue.run(() => c.auth.signOut({ scope: 'local' }));
  if (res.error && staffSessionStorage) {
    await staffSessionStorage.removeItem(STAFF_SESSION_KEY);
    await staffSessionStorage.removeItem(`${STAFF_SESSION_KEY}-code-verifier`);
  }
}
