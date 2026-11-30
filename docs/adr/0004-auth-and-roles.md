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
| MFA | **所有工作人員都要 MFA**：`is_admin()` ＝ 有 admin 角色 **且** `aal2`；`has_role('moderator')` ＝ 有 moderator 角色 **且** `aal2`（或是已過 aal2 的 admin）。兩者共用 `private.staff_mfa_ok()`，由 `private.app_settings.admin_require_mfa`（名稱沿用，適用全部工作人員）控制，**預設 true**。aal1 的審核員沒有任何審核權限——單一被釣走的密碼不夠用 |
| 審核限制 | **任何人都不能審核自己的投稿**（admin 也一樣，`42501`）；核准時把可信度設成 `official_confirmed`／`staff_verified` 或設定 `legal_basis` **只限 admin** |
| 禁止 | **任何 policy、函式、前端判斷都不得讀 `user_metadata`** |
| 授予角色 | 只能由 SQL（Dashboard）寫入（目前沒有授予角色的 RPC），並記錄 `granted_by` |

```sql
-- 形式示意（實作以 migration 002 為準）
create function private.staff_mfa_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or coalesce((select s.value from private.app_settings s
                   where s.key = 'admin_require_mfa'), 'true'::jsonb) = 'false'::jsonb;
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.user_roles r
    where r.user_id = auth.uid() and r.role = 'admin'
  )
  and private.staff_mfa_ok();
$$;
-- has_role('moderator') 同樣要求 staff_mfa_ok()，或 is_admin()
```

### 3. RLS 與函式權限

- 每張 public 表建立後**立刻** `enable row level security`；CI 檢查「public schema 不得有未開 RLS 的表」。
- 所有 view `with (security_invoker = true)`。
- 一般使用者對事實表（場地、時段、攤位費、招商）**只有 SELECT**，且只看已發佈、未刪除。
- 讀取是**欄位層級授權**：建立者、審核者、內部備註、照片上傳者等內部欄位不授權給 anon／authenticated（admin 經 API 也讀不到，追查用稽核 RPC），讓公開資料無法辨認工作人員或追蹤使用者行蹤（[DATABASE.md](../DATABASE.md) §7.1）。
- 使用者寫入只有：自己的 `submissions`、`favorites`（P1b 起雲端）、`content_reports`、待審照片（P1b）；投稿、檢舉、照片都有限流。匿名者只能新增 `county_interest`（不能讀）。
- 管理員寫入經 `admin_*` RPC（`SECURITY DEFINER`，第一行檢查 `is_admin()`），或 RLS 只放行 `is_admin()` 的直接寫表；稽核由資料表 trigger 統一寫入；這些函式 `revoke execute ... from public, anon`。
- 審核欄位（`reviewer_id`、`handled_by` 與時間）不開放 API 更新，由 trigger 依 `auth.uid()`／`now()` 寫入，無法偽造。
- 刻意公開的函式（`healthcheck`、`find_venues`、`search_places` 等）明確 `grant execute to anon`；查詢類用 `SECURITY INVOKER`。
- 發版前跑 Supabase Security Advisor：未開 RLS、`security_definer` view、`search_path` 可變的函式三項必須為 0。

### 4. P1b：開放一般帳號

| 項目 | 決策 |
|---|---|
| 登入方式 | **Sign in with Apple**（`expo-apple-authentication`＋`supabase.auth.signInWithIdToken`，原生流程、不走網頁轉址）。日後加 Google 時已滿足 4.8 |
| 不做 | 簡訊 OTP；未搭配 CAPTCHA 的匿名登入；未設自訂 SMTP 前的 Email 登入 |
| 刪除帳號 | Edge Function `delete-account`（持 secret key，在伺服器端），順序：① 驗證 JWT 取得 uid → ② 經 Storage API 刪除該使用者的物件（`photos-pending/<uid>/…`；SQL 刪不掉實體檔）→ ③ 撤銷 Apple token（需要在帳號刪除前取得的 token）→ ④ 以**使用者的 JWT** 呼叫 `delete_my_account()`：刪個資、匿名化投稿與檢舉、假名化稽核，**並在同一交易刪除 `auth.users`**。②③ 任一失敗就中止（帳號保留，可重試）。**之後不要再呼叫 `auth.admin.deleteUser`**；若為保險仍呼叫，「找不到使用者」要當成功。App 端接著 `signOut`、清空查詢快取與本機持久化 |
| 檢舉 | `content_reports`（App Store 1.2） |
| Session 儲存 | **LargeSecureStore**：AES 金鑰放 `expo-secure-store`（單值上限約 2 KB），加密後的 session 放本機儲存；不明文存 refresh token。**管理員登入（P1）就要用**，P1b 起一般使用者同樣適用 |

### 5. Supabase client 設定

- `auth.flowType = 'pkce'`、`detectSessionInUrl: false`、`autoRefreshToken: true`。
- App 的 URL scheme 用唯一值 `vendorlife`（`app.json`；太通用的 scheme 可能被其他 App 攔截回呼）。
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
- 需要第二位審核者時（`moderator` 角色與 RLS 已建好，只需以 SQL 授予角色並請對方註冊 TOTP）。
- 加入 Google、LINE 等第三方登入時（檢查 4.8 與隱私揭露）。
- Supabase 推出更適合的授權機制（例如官方 RBAC 變更）時。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策方向）——MFA 擴及審核員（`staff_mfa_ok`）、不能審核自己的投稿、高可信度與 `legal_basis` 只限 admin、欄位層級授權；刪帳號順序改為「Storage → Apple token → `delete_my_account()`（已刪 `auth.users`）」，不再呼叫 `auth.admin.deleteUser`；URL scheme 現況為 `vendorlife`。
