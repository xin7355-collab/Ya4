# ADR-0004：帳號與角色權限

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md) B6、B7、[DATABASE.md](../DATABASE.md)、[ADR-0003](./0003-admin-in-app.md)、[CLAUDE.md](../../CLAUDE.md) §5、§6

## 背景

- App 只要能建立帳號，就必須在 App 內提供**刪除帳號**（App Store 5.1.1(v)）；有公開的使用者內容就要有**檢舉、封鎖**（1.2）；提供 Google／LINE 等第三方登入就要同時提供 **Sign in with Apple** 或同等隱私選項（4.8）。
- Supabase 的 anon／publishable key 是公開的，**資料安全完全靠 RLS 與 RPC 權限**。常見致命錯誤：
  - 角色放 `user_metadata`——使用者可用 `updateUser()` 自己改成 admin。
  - `user_roles` 的 policy 查自己造成無限遞迴，開發者乾脆關掉 RLS。
  - view 沒設 `security_invoker`，以擁有者身分繞過 RLS。
  - 新函式預設 `EXECUTE` 給 PUBLIC，`admin_*` RPC 人人可呼叫。
- JWT 內的角色 claim 在 token 過期（預設約 1 小時）前不會更新，撤銷權限不會立即生效。
- 內建寄信只寄給組織成員；簡訊 OTP 要付費。

## 決策

### 1. P1：一般使用者免帳號

- 收藏存手機本機（SQLite，[ADR-0006](./0006-offline-cache-and-request-control.md)）。
- 「投稿」分頁在 P1 只說明流程與內容政策；正式投稿在 **P1b** 開放（需登入，進私有審核佇列，內容不公開顯示）。
- 只有創辦人（管理員）登入。→ P1 不觸發 5.1.1(v)、4.8、1.2。
- 資料庫先把 `submissions`、`content_reports`、`delete_my_account()` 建好，UI 到 P1b 再開。

### 2. 角色模型

| 元件 | 規則 |
|---|---|
| 使用者表 | **不自建 users 表**。`public.profiles` 只放公開資料（顯示名稱），由 `auth.users` 新增時的 trigger 建立 |
| 角色表 | `private.user_roles(user_id, role, granted_by, granted_at)`，role ∈ `admin`、`moderator`。`private` schema 不經 API 暴露，對 anon／authenticated `revoke all` |
| 檢查函式 | `public.is_admin()`、`public.has_role(text)`：`SECURITY DEFINER`、`STABLE`、`set search_path = ''`，**直接查 `private.user_roles`**（避開 claim 過期與 RLS 遞迴）|
| MFA | `is_admin()` ＝ 有 admin 角色 **且** `auth.jwt()->>'aal' = 'aal2'`。由 `private.app_settings` 的 `admin_require_mfa` 控制，**預設 true** |
| 禁止 | **任何 policy、函式、前端判斷都不得讀 `user_metadata`** |
| 授予角色 | 只能由 SQL（Dashboard）或 admin RPC 寫入，並記錄 `granted_by` |

```sql
-- 形式示意（實作以 migration 為準）
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.user_roles r
    where r.user_id = (select auth.uid()) and r.role = 'admin'
  )
  and (
    coalesce((select (s.value)::boolean from private.app_settings s
              where s.key = 'admin_require_mfa'), true) = false
    or (select auth.jwt() ->> 'aal') = 'aal2'
  );
$$;
```

### 3. RLS 與函式權限

- 每張 public 表建立後**立刻** `enable row level security`；CI 檢查「public schema 不得有未開 RLS 的表」。
- 所有 view `with (security_invoker = true)`。
- 一般使用者對事實表（場地、時段、攤位費、招商）**只有 SELECT**，且只看已發佈、未刪除。
- 使用者寫入只有：自己的 `submissions`、`favorites`（P1b 起雲端）、`content_reports`。
- 管理員寫入一律經 `admin_*` RPC（`SECURITY DEFINER`，第一行檢查 `is_admin()`），統一寫稽核紀錄；這些函式 `revoke execute ... from public, anon`。
- 刻意公開的函式（`healthcheck`、`find_venues`、`search_places` 等）明確 `grant execute to anon`；查詢類用 `SECURITY INVOKER`。
- 發版前跑 Supabase Security Advisor：未開 RLS、`security_definer` view、`search_path` 可變的函式三項必須為 0。

### 4. P1b：開放一般帳號

| 項目 | 決策 |
|---|---|
| 登入方式 | **Sign in with Apple**（`expo-apple-authentication`＋`supabase.auth.signInWithIdToken`，原生流程、不走網頁轉址）。日後加 Google 時已滿足 4.8 |
| 不做 | 簡訊 OTP；未搭配 CAPTCHA 的匿名登入；未設自訂 SMTP 前的 Email 登入 |
| 刪除帳號 | Edge Function `delete-account`（持 secret key，在伺服器端）：驗證 JWT → 刪除該使用者的 Storage 物件 → 呼叫 `delete_my_account()` 刪個資並把投稿匿名化 → 撤銷 Apple token → `auth.admin.deleteUser`。App 端接著 `signOut`、清空查詢快取與本機持久化 |
| 檢舉 | `content_reports`（App Store 1.2） |
| Session 儲存 | **LargeSecureStore**：AES 金鑰放 `expo-secure-store`（單值上限約 2 KB），加密後的 session 放本機儲存；不明文存 refresh token。**管理員登入（P1）就要用**，P1b 起一般使用者同樣適用 |

### 5. Supabase client 設定

- `auth.flowType = 'pkce'`、`detectSessionInUrl: false`、`autoRefreshToken: true`。
- App 的 URL scheme 改成唯一值（目前 app.json 仍是範本的 `tpl`，太通用，可能被其他 App 攔截回呼）。
- P1 一般使用者不登入；client 照樣建立（匿名讀取公開資料）。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| P1 就開放帳號＋投稿 | 早收資料 | 立刻觸發刪帳號、檢舉、4.8；單人審核負擔 | 延到 P1b |
| 角色放 `app_metadata`／JWT claim | 不用查表 | 撤銷後最長約 1 小時仍有效；仍需 hook | 不作為授權依據（可用於 UI 顯示） |
| 角色放 `public.profiles.role` | 簡單 | 使用者可能透過「更新自己」的 policy 自我提權 | 不採用 |
| **私有角色表＋SECURITY DEFINER 檢查＋aal2（本決策）** | 立即生效、不遞迴、強制 MFA | 每次檢查多一次查詢（資料量極小，可忽略） | **採用** |

## 後果

**好處**：P1 沒有帳號相關的上架與個資義務；權限錯誤的常見路徑全部封死；撤銷管理員立即生效。

**代價**：
- P1 收藏不跨裝置（換手機會遺失），需在 UI 說明「只存在這支手機」。
- 管理員每次登入都要 TOTP。
- P1b 要一次補齊 Sign in with Apple、刪帳號 Edge Function、檢舉流程與隱私權政策。

## 何時重新評估

- 要開放投稿、雲端收藏或提醒同步時（＝P1b）。
- 需要第二位審核者（啟用 `moderator` 角色與對應 RLS）。
- 加入 Google、LINE 等第三方登入時（檢查 4.8 與隱私揭露）。
- Supabase 推出更適合的授權機制（例如官方 RBAC 變更）時。
