/**
 * 工作人員（管理員）登入流程的純函式：下一步要做什麼、驗證碼格式、錯誤訊息、my_roles() 回傳解析。
 * 不碰網路與儲存，方便測試；實際呼叫 Supabase 在 src/services/auth/staffAuth.ts。
 *
 * 流程（ADR-0003／ADR-0004）：Email＋密碼 → aal1 → 兩步驟驗證（TOTP）→ aal2。
 * - 還沒有已驗證的 TOTP → 設定（enroll）：把金鑰加到驗證器（iPhone「密碼」App），輸入 6 碼確認
 * - 已有已驗證的 TOTP → 輸入 6 碼（challenge）
 * - aal2 才算登入完成；`public.is_admin()` 也是看 aal2，所以 UI 與資料庫的判斷一致
 * 權限判斷只看 `my_roles()`（查 private.user_roles），絕不讀 user_metadata（使用者可自改）。
 */

export type AssuranceLevel = 'aal1' | 'aal2';

/** listFactors() 回傳的欄位中，判斷流程需要的部分 */
export interface FactorLike {
  id: string;
  factor_type: string;
  status: string; // 'verified' | 'unverified'
}

export type StaffStep =
  | { kind: 'signed-out' }
  | { kind: 'enroll' }
  | { kind: 'challenge'; factorId: string }
  | { kind: 'ready' };

export function nextStaffStep(input: {
  signedIn: boolean;
  /** Supabase 的型別允許未來新增等級（string）；只有明確的 'aal2' 才算完成 */
  currentLevel: string | null;
  factors: readonly FactorLike[];
}): StaffStep {
  if (!input.signedIn) return { kind: 'signed-out' };
  if (input.currentLevel === 'aal2') return { kind: 'ready' };
  const verified = input.factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
  return verified ? { kind: 'challenge', factorId: verified.id } : { kind: 'enroll' };
}

/**
 * 設定到一半放棄（沒輸入 6 碼）會留下 unverified 的 TOTP；同名再設定會撞 mfa_factor_name_conflict，
 * 所以重新設定前先把這些清掉。已驗證的絕不在這裡刪（那是真正的第二道鎖）。
 */
export function staleUnverifiedTotpIds(factors: readonly FactorLike[]): string[] {
  return factors.filter((f) => f.factor_type === 'totp' && f.status !== 'verified').map((f) => f.id);
}

/** 把使用者輸入的驗證碼整理成 6 位數字（容許空白與全形數字）；格式不對回傳 null */
export function normalizeTotpCode(input: string): string | null {
  const ascii = input.replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0));
  const digits = ascii.replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/** Supabase Auth 錯誤（AuthError）會用到的欄位 */
export interface AuthErrorLike {
  code?: string | null;
  status?: number | null;
  message?: string | null;
  name?: string | null;
}

/** 把登入相關錯誤翻成「發生什麼事、下一步怎麼做」（不把英文原文丟給使用者） */
export function staffAuthErrorMessage(error: AuthErrorLike | null | undefined): string {
  const code = error?.code ?? '';
  const message = error?.message ?? '';
  switch (code) {
    case 'invalid_credentials':
      return 'Email 或密碼不對，請再確認一次。';
    case 'email_not_confirmed':
      return '這個帳號還沒完成 Email 確認。請在 Supabase 後台建立帳號時勾選「自動確認」。';
    case 'user_banned':
      return '這個帳號已被停用。';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return '嘗試太多次了，請等幾分鐘再試。';
    case 'mfa_verification_failed':
    case 'mfa_verification_rejected':
      return '驗證碼不對或已過期。請輸入驗證器上「目前」顯示的 6 位數字。';
    case 'mfa_challenge_expired':
      return '驗證已逾時，請重新輸入驗證碼。';
    case 'mfa_totp_enroll_not_enabled':
    case 'mfa_totp_verify_not_enabled':
      return 'Supabase 專案沒有開啟兩步驟驗證（TOTP）。請到 Supabase 後台的 Authentication 設定開啟。';
    case 'mfa_factor_not_found':
      return '找不到兩步驟驗證設定，請重新設定一次。';
    case 'session_not_found':
      return '登入已過期，請重新登入。';
    case 'request_timeout':
      return '連線逾時，請確認網路後再試一次。';
    default:
      break;
  }
  if (error?.status === 429) return '嘗試太多次了，請等幾分鐘再試。';
  if (error?.name === 'AuthRetryableFetchError' || /network|fetch|timed? ?out/i.test(message)) {
    return '網路連不上，請確認網路後再試一次。';
  }
  return '登入時發生問題，請稍後再試；一直失敗就把畫面截圖給 Claude 看。';
}

export interface MyRoles {
  roles: ('admin' | 'moderator')[];
  aal: AssuranceLevel | null;
  isAdmin: boolean;
  isModerator: boolean;
  adminRequiresMfa: boolean;
}

/**
 * 解析 `public.my_roles()` 的 jsonb。格式不符一律當成「沒有任何權限」（寧可少顯示，不可多顯示）；
 * 真正的權限仍由 RLS 與 RPC 的 is_admin() 把關，這裡只決定 UI 要不要顯示管理區。
 */
export function parseMyRoles(value: unknown): MyRoles {
  const none: MyRoles = { roles: [], aal: null, isAdmin: false, isModerator: false, adminRequiresMfa: true };
  if (!value || typeof value !== 'object') return none;
  const v = value as Record<string, unknown>;
  const roles = Array.isArray(v.roles)
    ? v.roles.filter((r): r is 'admin' | 'moderator' => r === 'admin' || r === 'moderator')
    : [];
  const aal = v.aal === 'aal1' || v.aal === 'aal2' ? v.aal : null;
  return {
    roles,
    aal,
    isAdmin: v.is_admin === true,
    isModerator: v.is_moderator === true,
    adminRequiresMfa: v.admin_requires_mfa !== false,
  };
}
