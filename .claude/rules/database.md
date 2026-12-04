---
paths:
  - "supabase/**"
  - "src/services/**"
  - "scripts/db/**"
---

# 資料庫規則（讀或改 supabase／資料存取程式時載入）

## 資料與資料庫鐵律
1. **每次改資料庫都新增一支 migration**（`supabase/migrations/YYYYMMDDHHMMSS_描述.sql`）。已合併的 migration 禁止修改。
2. 每張 public 表建立後**立刻** `enable row level security` 並寫 policy；view 一律 `with (security_invoker = true)`；`SECURITY DEFINER` 函式必須 `set search_path = ''` 並完整限定名稱，且撤銷 anon/public 的 execute（除非刻意公開）。
3. 權限判斷只用 `public.is_admin()` / `public.has_role()`（查角色表），**絕不讀 `user_metadata`**。
4. 一般使用者對事實資料只有 SELECT；所有寫入經 RPC 或 `submissions`（審核流程），並寫入稽核紀錄。
5. 行政區主鍵是內政部代碼（縣市 5 碼、鄉鎮 8 碼）；不手打行政區清單。官方名稱用「臺」，搜尋要台／臺互通（`normalize_zh` / `normalizeZh` 規則必須一致）。
6. 場地的「早市／黃昏市場／夜市」是**營業時段**（`venue_sessions.session_type`），不是場地類型。
7. 攤位費 = 方案（`stall_fee_plans`）＋組成（`stall_fee_components`）；金額用整數新台幣；改價＝關閉舊期間＋新增一列，不直接覆蓋。
8. 每筆易變事實都要有來源（`source_id`）、驗證等級、驗證時間；新鮮度由 view 計算，不寫死在欄位。
9. 座標一律 WGS84（EPSG:4326）；匯入其他座標系統（TWD97 TM2 3826/3825）時在伺服器端 `ST_Transform`。
10. 空間查詢只透過 RPC（`venues_in_bbox`、`venues_nearby`、`search_venues`／`search_places`、`find_venues`），統計用 view（`v_county_venue_counts` 等），禁止前端撈全表再過濾或自行加總；查詢必須明列欄位，禁止 `select('*')`（敏感欄位以欄位層級權限封鎖，`select *` 會失敗）。
11. **安全審查學到的規則**（違反即退件）：
    - 內部欄位（`created_by`、`deleted_reason`、內部備註、審核者 id、上傳者 id、sha256）不得對 anon／authenticated 開放；新增欄位時一併檢查欄位層級 grant。
    - 計數型限流與上限檢查前先取 `pg_advisory_xact_lock`，否則併發可超量。
    - 所有對外 RPC 的文字參數要有長度上限、陣列要有元素上限。
    - 投稿目標必須是公開可見的資料（不得藉投稿探測或發佈草稿）；任何人不得核准自己的投稿；設定 `official_confirmed` 或 `legal_basis` 需管理員（aal2）。
    - 管理員與審核員都需 MFA（aal2）；審核者／處理者欄位由 trigger 寫入，不開放用戶端更新。
    - 用戶端錯誤用自訂 SQLSTATE `PT4xx`（PostgREST 會映射成對應 HTTP 狀態），不要依賴內建錯誤碼的 HTTP 映射。
