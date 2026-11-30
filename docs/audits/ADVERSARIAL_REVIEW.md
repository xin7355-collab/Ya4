# 對抗式審查（adversarial-reviewer）：資料層、請求控制、本機儲存

- 日期：2026-11-30（台灣時間）
- 依據：`.claude/skills/adversarial-reviewer/SKILL.md`（三個角色：破壞者、新進工程師、資安稽核；每個角色至少要找到一項；兩個角色都抓到的問題升一級）
- 範圍（全檔閱讀）：`src/services/**`（repositories、storage kv、query client、supabase client、location）、`src/lib/**`（requestQueue、retry、apiError、findVenues、fee、schedule、datetime、recruitment、normalizeZh、searchQuery、freshness、geo）、`src/store/**`。為了比對契約，也讀了 `src/features/venues/hooks.ts`、`supabase/migrations/*`、`docs/DATABASE.md`。
- 本次只審查、不改程式碼。

## Adversarial Review：P1 資料層

**Scope：** 上述 3 個目錄約 3,900 行（不含測試）＋對應的 SQL 契約；類型：現有程式碼全檔審查（不是單一 diff）。
**Verdict：BLOCK**：1 項 CRITICAL（收藏會遺失），另有 6 項 WARNING。

### 怎麼證明的

只回報**已證明**或**非常可能**的問題，每一項都附證據：

1. **可執行的 Jest 證明**：共 17 個測試、5 個檔案，**全部通過＝問題確實存在**。這些測試放在 session 暫存區，沒有放進 repo，因為本次範圍不能改 `src/**`。每項的關鍵斷言節錄在下文。修正時請把斷言反過來，移進 `src/**/__tests__/` 當回歸測試。
2. **實際資料庫**：另開一個本機 PostgreSQL 16＋PostGIS 叢集（獨立 port，不動共用的測試資料庫），用 `scripts/db/test-local.sh` 套用全部 migration、seed 與 SQL 測試（全綠），再用 SQL 直接比對前端與 DB 的結果。
3. **套件原始碼**：引用 `node_modules` 的實際行號（postgrest-js 2.120.0、zustand 5.1.0、react-native 0.88.1）。

---

### Critical Findings

#### ADV-01（CRITICAL，破壞者＋新進工程師，已升級）收藏在兩種情況會被整包覆蓋，資料只存在手機、無法復原

**問題**：`src/services/storage/kvCore.ts:68-78` 的 `getItem` 重試 3 次仍失敗時，會吞掉錯誤並回傳 `null`，與「這個 key 不存在」無法區分。這個設計原本是給「快取」用的（註解寫「只是下次啟動沒有快取」，`kvCore.ts:36`），但 `src/store/favorites.ts:46` 的收藏也共用同一個 kv。zustand persist 會：

- (a) **讀取失敗**：把 `null` 當成「沒有收藏」，hydrate 成空清單。使用者下一次按收藏時，`setItem` 用只有 1 筆的清單覆蓋整個 key。
- (b) **hydrate 完成前就按收藏**：zustand 在 hydrate 完成前也會寫入（`node_modules/zustand/esm/middleware.mjs:526-541`）。hydrate 完成時，再用讀到的值合併（`:585`）。App 也沒有等 hydrate 完成才開放操作：全 repo 沒有使用 `hasHydrated`／`onFinishHydration`。

**觸發情境**：
- (a) SQLite 開啟或讀取失敗。例如 iOS 在裝置首次解鎖前於背景啟動、儲存空間滿、檔案損毀、busy_timeout 加上 3 次重試都逾時。
- (b) 冷啟動後從深層連結直接進場地頁，立刻按收藏。

**證明**（`favorites.ts` 本體＋真正的 `createSqliteKv`，只換掉底層 DB）：

```ts
// (a) 已有 30 筆收藏；getFirstAsync 一直丟 SQLITE_BUSY
await flush(); expect(store.getState().items).toHaveLength(0);
store.getState().toggle(venue); await flush();
expect(JSON.parse(rows.get(KEY)).state.items.map(i => i.id)).toEqual(['new-1']); // 30 筆永久消失 ✔

// (b) 讀取要 20ms，在這之前 toggle；兩種讀寫順序都會遺失
// 順序 1：畫面顯示舊 3 筆，SQLite 只剩 ['new-1'] → 「重開 App」後只剩 ['new-1'] ✔
// 順序 2：舊 3 筆立刻從記憶體與 SQLite 消失 ✔
```

**修法建議**：
1. 收藏改用獨立的儲存介面，**讀取失敗要丟錯**，不得回傳 `null`（快取可以維持現狀）。zustand 的 hydrate 失敗時，`hasHydrated()` 維持 false。
2. hydrate 完成前不准寫入：`toggle`／`remove`／`clear` 在 `useFavoritesStore.persist.hasHydrated()` 為 false 時直接不做；`FavoriteButton` 在 `onFinishHydration` 之前顯示停用狀態。hydrate 失敗時顯示「收藏暫時無法讀取」，並提供 `persist.rehydrate()` 重試。
3. 根本解法：不要每次改一筆就重寫整個 JSON。改成**一個場地一列**（SQLite 自有表 `favorites(venue_id primary key, …)`，或每筆一個 kv key），寫入只做單列的 INSERT／DELETE。這樣任何一次寫入都不可能抹掉其他收藏。
4. 回歸測試：把上面兩個證明的斷言反過來。

---

### Warnings

#### ADV-01c（WARNING，破壞者）收藏寫入失敗被吞掉，規格要求的「收藏沒有存成功」永遠不會出現

- `kvCore.setItem` 失敗時只呼叫 `onGiveUp`（`kvCore.ts:79-90`），zustand persist 不會知道；`toggle()` 照樣回傳 `true`，畫面顯示「已收藏」。重開 App 後那一筆就不見了。
- 規格：APP_SPEC §4.7「本機寫入失敗（重試 3 次後）→『收藏沒有存成功，請再試一次』」。
- 證明：`runAsync` 一直丟 `SQLITE_IOERR`，`toggle()` 不丟錯、回傳 `true`，SQLite 內仍是 0 筆 ✔
- 修法：跟 ADV-01 第 1、3 點一起做。寫入失敗要往上傳，`FavoriteButton` 還原狀態並顯示規格文字。

#### ADV-02（WARNING，破壞者）沒有請求逾時：卡住的連線會永久佔住全域佇列的 2 個名額，之後整個 App 的網路請求全部排隊

- `src/services/supabase/client.ts:29-41` 的 `db` 只有 `{ retry: false }`（第 33 行）。`@supabase/supabase-js` 2.120 有 `db.timeout`（d.ts 約 160 行；實作是 postgrest-js `withTimeout`，`index.mjs:3643`），但沒有使用。
- Android：`node_modules/react-native/ReactAndroid/.../OkHttpClientProvider.kt:49-54` 寫明 `// No timeouts by default`（connect／read／write 都是 0＝永不逾時）。iOS 預設的閒置逾時這次沒有在實機驗證（見文末「限制」）。
- `RequestQueue` 要等工作結束才釋放名額（`requestQueue.ts:68-77`）。只有 TanStack 取消查詢（換條件或離開畫面）才會中止連線。首頁分頁一直掛載，例如 `county-counts` 的查詢，它卡住時永遠不會被取消。2 個卡住的請求就能讓之後所有請求永遠排隊，直到重開 App。攤販常在訊號差的市場、地下室使用（ADR-0006 背景），TCP 卡住而沒有收到 RST 是常見情況。
- 證明：
  ```ts
  void q.run(never); void q.run(never);           // 兩個永不結束的請求
  void q.run(async () => { started = true; });
  // 50ms 後：active = 2、pending = 1、started = false ✔
  // createClient 實際收到的選項：db 等於 { retry: false }（沒有 timeout）✔
  ```
- **只加 `db.timeout` 還不夠（ADV-02b，已證明）**：`withTimeout` 用不帶原因的 `controller.abort()` 中止，所以 postgrest-js 回的錯誤訊息是 `"AbortError: …"`、status 0。`src/services/repositories/supabase.ts:113` 的 `unwrap` 只要看到訊息以 `AbortError` 開頭，就當成「使用者取消」。結果 `classifyApiError` 判為 `aborted`，`isRetryableError` 為 false：逾時**不會重試**，畫面還會顯示「已取消。」。
  ```ts
  unwrap({ data: null, error: { message: 'AbortError: signal is aborted without reason', code: '' }, status: 0 }, '找攤位', undefined)
  // → classifyApiError(e) === 'aborted'、isRetryableError(e) === false ✔
  ```
- 修法：
  1. `createClient(..., { db: { retry: false, timeout: 15_000 } })`（15 秒為建議值）。
  2. `unwrap` 只在**呼叫端的 signal 確實已取消**時丟 `QueueAbortError`；收到 `AbortError` 但呼叫端 signal 沒有取消，就丟 `RepositoryError('…逾時', 0, null)`，讓分類變成 `network`，可以重試。
  3. 加 jest：逾時 → `network` → 會重試；呼叫端取消 → `aborted` → 不重試；佇列名額在逾時後有釋放。

#### ADV-03（WARNING，破壞者）前端的每營業日攤位費估算與 DB `stall_fee_daily_estimate` 有兩種情況不一致（卡片與詳情頁數字不同、Mock 與 SQL 篩選結果不同）

`src/lib/fee.ts` 開頭註解說與 DB 的「唯一差異」是「租金無法換算時前端不給估算」。實測差異不只一種，而且這個「唯一差異」本身就會讓 APP_SPEC §4.5 的兩條驗收失敗：「Mock 與 SQL 回傳相同場地」與「卡片攤費與詳情頁估算數字一致」。

| 情境 | DB（scratch PostGIS 實測） | 前端（jest 實測） |
|---|---|---|
| A：租金 800–1,200／營業日＋清潔 50／營業日＋**管理費 300／月**；場地只有「不定期」時段 | `null`（原因：無法由營業時段推算每月營業日） | `{ min: 850, max: 1250 }`：管理費被默默略過，估算偏低 |
| B：**租金按檔（per_event）**＋清潔 50／營業日；每週二四六 | `50–50`；`find_venues(p_max_daily_fee => 100)` **會回傳**這個場地 | `null`；Mock `findVenues({ maxDailyFee: 100 })` **不回傳** |

- 原因 A：`fee.ts:208-211` 在 `daysPerMonth == null` 時只對 `rent` 設 `blocked`，其他月費直接 `continue`。DB 是只要有任何項目需要營業日數、又推算不出來，整個估算就給 `null`（`20261130000010_views_query_rpcs.sql:181-182`）。
- 原因 B：DB 把 `per_event`／`one_time` 的租金排除後，仍用其餘項目估算（`:145-146`、`:179`）。
- 另一個小差異：`has_commission` 在 DB 只認 `component = 'commission'`（`:749-753`）；前端只要任何組成項目有百分比，就算抽成（`fee.ts:169-171`）。
- 修法：先決定哪一套規則才對。建議採用前端較保守的 B 規則：租金無法換算時不給估算，以免只算清潔費造成誤導。這需要**新增 migration** 改 `stall_fee_daily_estimate`；情境 A 則改前端，與 DB 一致。另外建立**一份共用的測試資料**（JSON），由 jest 與 `supabase/tests/60_fees.sql` 各跑一次，之後兩邊不會再漂移。最後更新 `fee.ts` 的註解。

#### ADV-04（WARNING，破壞者）`amount_max` 為 null（DB 契約：固定金額）在 Supabase 模式會被顯示成「起」

- DB 契約：`stall_fee_components.amount_max / pct_max 為 null 表示固定值（= min）`（`20261130000006_fees_recruitments.sql:90`）。seed 裡就有很多這樣的列，例如東區市場的管理費 600、押金 10,000（`03_demo_taichung.sql:213-216`）。
- `mapFeeComponent`（`supabaseMappers.ts:209-222`）原樣傳 `null`；`formatTwdRange(600, null)` 走「只有下限」分支，顯示「NT$600 起」。Mock 資料在建立時已做 `amountMax ?? amountMin`（`src/data/demo/venues.ts:110`），所以示意模式看不到這個錯誤，**正式模式才會出現**。
- 證明：
  ```ts
  formatComponentAmount(mapFeeComponent({ component: 'management', amount_min: 600, amount_max: null, unit: 'per_month', … }))
  // → 'NT$600 起／月' ✔（應為 'NT$600／月'）
  // 押金 10,000 → 'NT$10,000 起（一次）' ✔
  ```
- 同一個場地的卡片（`v_venue_cards.rent_max` 已在 DB 做 `coalesce`，`views_query_rpcs.sql:274`）與詳情頁的文字會不一樣。
- 修法：`mapFeeComponent` 在 `amount_min` 有值時用 `amountMax: num(r.amount_max) ?? num(r.amount_min)`，`pctMax` 同理。回歸測試直接用 seed 的那兩列。

#### ADV-08（WARNING，資安稽核）管理員看過的「草稿」場地會寫進本機持久化快取，登出、重開 App 後仍保留 7 天

- ADR-0006 §2 規定**不持久化管理員查詢**。但 `useVenue`（`src/features/venues/hooks.ts:76-83`）不論是誰登入都帶 `persistedQueryOptions`，而 `shouldPersistQuery`（`src/services/query/queryClient.ts:60-64`）只看 key 與 `meta`。
- DB 實測：管理員（aal2）用與 `getVenue` 相同的條件讀 `v_venue_cards`，可以讀到 `status = 'draft'` 的列（1 列，名稱「【草稿】未公開的新市場」）；anon 讀同一列是 0 列。`getVenue` 刻意不篩 `status`（`supabase.ts:185`）。
- 證明：`shouldPersistQuery({ queryKey: ['venue', id], meta: { persist: true }, state: { status: 'success', data: { status: 'draft' } } })` → `true` ✔
- 影響：未公開的場地資料留在手機的 SQLite（未加密）。管理員登出後（P1 不持久化 session），離線或在 5 分鐘 stale 時間內，這支手機仍會把草稿當成一般場地顯示。P1 只有創辦人一位管理員，風險有限；但創辦人會拿手機給攤販試用（ROADMAP 內測），而且這違反已採用的 ADR。
- 修法：狀態為 `draft` 的場地詳情不持久化（在 `shouldPersistQuery` 檢查 `state.data.status`）；登入或登出時清空 query cache 與持久化快取（`queryClient.clear()`＋persister `removeClient()`）。

---

### Notes

#### ADV-05（NOTE，破壞者）收藏沒有上限

- APP_SPEC §4.7 規定上限 200 筆（建議值）；`toggle`（`favorites.ts:32-39`）沒有檢查。
- 證明：連續收藏 250 個場地 → 250 筆全部寫入 ✔
- 每次切換都重寫整個 JSON，筆數越多寫入越大。修法：滿 200 筆時 `toggle` 回 `false`，UI 提示「收藏已達 200 筆上限」。若照 ADV-01 第 3 點改成一列一筆，這個問題也會一起變小。

#### ADV-06（NOTE，破壞者）「今天確認」與「N 天前確認」用 24 小時差計算，不是台灣日曆日

- `formatVerifiedAgo`（`src/lib/freshness.ts:87-98`）用 `daysSince`，也就是經過幾個 24 小時。
- 證明：昨晚 23:00（台灣）確認、今早 08:00 查看，顯示「今天確認」；同一頁 `formatDateTw` 卻顯示確認日期 `2026-11-29` ✔。前天 23:00 確認、今天 08:00 查看，顯示「1 天前確認」（日曆上是 2 天前）✔
- 時效等級（`computeFreshness`）用經過時間是對的，與 DB `now() - verified_at < interval` 相同，不要改。只改**文字標籤**：用 `diffDays(formatDateTw(verifiedAt), taipeiToday(now))`。

#### ADV-07（NOTE，破壞者）`normalizeZh` 與 DB `normalize_zh` 對 U+FEFF 不一致（違反 CLAUDE.md §5 第 5 條）

- 29 組邊界字串在實際資料庫比對，27 組一致。不一致的兩組：
  - `'台中﻿市'`：JS 的 `\s` 包含 U+FEFF，結果是「台中市」；PG 的 `[[:space:]]` 不含，結果仍是「台中﻿市」。從 Excel／CSV（BOM）或網頁複製貼上時會遇到。
  - `'İstanbul'`：JS `toLowerCase` 產生 `i̇`（多一個結合點），PG `lower` 產生 `i`。與台灣地名無關，列出供參考。
- 修法：在 JS 與 SQL 兩邊都明確列出要移除的零寬字元（U+FEFF、U+200B–U+200D）。SQL 要新增 migration，並重算 `venues.search_norm`。另建一份共用測試字串，由 jest 與 `supabase/tests/20_functions_search.sql` 各跑一次。

#### N1（NOTE，新進工程師）註解與行為不一致的地方

- `src/lib/schedule.ts:242`：`isOpenNow` 的註解寫「全部無法判斷 → null」，實際上是**任一**時段無法判斷，而且沒有任何時段正在營業，就回 `null`。行為本身是對的（有農曆時段時不能說「今天休息」），請改註解。
- `src/lib/fee.ts:8-9`：「唯一差異」的說法不正確（見 ADV-03）。
- `src/services/storage/kvCore.ts:36`：「只是下次啟動沒有快取」只描述了快取的情況。收藏也用同一個介面，新人看不出讀取失敗會造成資料遺失（ADV-01 升級的原因）。

---

### 已檢查、沒有發現問題（附依據）

| 項目 | 依據 |
|---|---|
| 重試分類 | 依 postgrest-js 2.120 原始碼：網路錯誤是 `status: 0`、`code: ''`（`index.mjs:446-458`），分類為 `network`，會重試；呼叫端取消是 `AbortError: …`，分類為 `aborted`，不重試；`PT429`／429、`PT404`、`PT409`、`P0002`、`55000` 不重試。supabase-js 內建重試已用 `db.retry: false` 關閉，該選項確實存在（`index.d.mts:179`、`index.mjs:794`）。 |
| 佇列取消 | 排隊中的工作被取消時會移出佇列並移除監聽器；開始執行時也會先移除 abort 監聽器（`requestQueue.ts:58`）；`createLatestOnly` 的 `cleanup` 有移除對外部 signal 的監聽（不會越積越多）。 |
| 日期 | 範圍內沒有 `new Date('YYYY-MM-DD')`。`previousDate` 用明確的 `T00:00:00Z`；`toTaipei` 拒絕只有日期的字串；`isDeadlineReached` 對只有日期的截止日以台灣日期比較；`addDays`／`weekdayOfDate`／`diffDays` 都用 `Date.UTC` 拆欄位計算。 |
| 座標隱私 | 定位服務回傳時已四捨五入到 3 位（`location/index.ts:55-59`）；`normalizeFindFilters` 與 `nearby()` 再做一次；有座標的 `find-venues`、`nearby`、`bbox` 都不持久化；搜尋字不持久化。範圍內唯一的 log（`kvCore.ts:47`）只印 key 名稱與錯誤訊息，不印內容，也沒有座標。RPC 用 POST，座標在 body，不在網址。 |
| DB 契約 | `supabaseMappers.ts` 的 12 組欄位字串以 **anon** 實際執行全部可讀；4 支 RPC 的參數名稱與 `pg_proc.proargnames` 一致（詳見 [STRICT_API.md](./STRICT_API.md)）。 |
| 網址 | `website_url`、`social_url`、`apply_url` 都有 DB CHECK 限定 `https://`（`20261130000005_venues.sql:59-60`、`20261130000006_fees_recruitments.sql:157`）。 |

### Summary

整體風險集中在「**本機儲存把『讀取失敗』當成『沒有資料』**」與「**網路請求沒有逾時**」兩點。前者會讓攤販辛苦累積的收藏一次歸零（只存在手機、無法復原），**最優先修 ADV-01**。後者在訊號差的市場會讓整個 App 卡住，修的時候要連 `unwrap` 的取消判斷一起改（ADV-02b），否則逾時會被誤判成「使用者取消」而不重試。費用估算與顯示（ADV-03、ADV-04）會讓同一個場地在卡片與詳情頁出現不同數字，請在 P1 上線前修好。

### 限制（這次沒有驗證到的）

- 沒有實機：iOS 在 `xhr.timeout = 0` 時的實際閒置逾時沒有驗證（只確認 Android 原始碼寫明不逾時）；hydrate 競態在真機上的時間窗沒有量測（jest 用 20ms 模擬，兩種讀寫順序都會遺失資料）。
- 正式 Supabase 專案的資料庫排序規則（collation）沒有檢查。Mock 用字碼順序排序，若正式環境不是 C／C.UTF-8，名稱排序可能與 Mock 不同（無法證明，未列為問題）。
- 證明用的 jest 檔沒有放進 repo（本次不能改 `src/**`）。修正時請依各項「修法」寫成正式的回歸測試。

---

## 處理結果（2026-11-30，資料層修正）

- 修改範圍：只動 `src/services/**`、`src/lib/**`、`src/store/**` 與它們的測試。畫面元件（`src/components/**`、`src/app/**`）、`supabase/**`、其他文件都沒有動，需要的後續工作列在文末「交給其他人的待辦」。
- 做法：每一項都**先寫會失敗的 jest 測試（紅燈）**，確認失敗訊息與本報告描述的情況相同，再修正到通過（綠燈）。
- 最後驗證：`npx tsc --noEmit` 0 錯誤；`npx jest --ci` 25 個測試檔、460 個測試全部通過（修正前 20 檔、403 個）；`node scripts/quality/floor-guard.mjs --tsc` 全部底線守住（含 web 打包）；guardrails 必修 0，`src/` 沒有任何提醒。

### 各項結果

| 項目 | 結果 | 修正前的紅燈（實際失敗訊息） | 怎麼修 | 回歸測試 |
|---|---|---|---|---|
| ADV-01 收藏被整包覆蓋 | **已修** | (a) 已有 30 筆、讀取一直失敗時按收藏，重開後只剩 `["new-1"]`；(b) 開機讀取完成前按收藏，記憶體與重開後都只剩 `["new-1"]`；store 沒有讀取狀態（`status` 為 `undefined`） | 1. 收藏改用獨立儲存 `src/services/storage/favoritesCore.ts`：SQLite `favorites` 表**一個場地一列**，加入、移除只執行那一列的 INSERT／DELETE；**讀取失敗一律丟錯**，不回傳空清單。<br>2. store 不再用 zustand persist，改成明確的 `status`（`loading`／`ready`／`error`）：還沒讀完不准寫入；讀取失敗時 `notice = load_failed`（「收藏暫時無法讀取，請稍後再試。」），可以呼叫 `hydrate()` 重試，按收藏也會在背景重讀。<br>3. 舊版資料（kv 表的 `vendorlife.favorites.v1`）第一次開啟時自動搬成一列一筆，**搬完才刪舊資料**；搬到一半失敗，下次會重來（INSERT OR IGNORE，不會重複）；舊資料格式損毀則保留不刪。<br>4. 網頁版（localStorage）每次寫入都以「目前存著的內容」為基礎只改一筆；localStorage 不能用或內容損毀時丟錯，不覆蓋。 | `src/store/__tests__/favorites.persistence.test.ts`（每次重新載入模組＝重開 App，底下是同一個假 SQLite）、`src/store/__tests__/favorites.store.test.ts`、`src/services/storage/__tests__/favoritesCore.test.ts` |
| ADV-01c 寫入失敗被吞掉 | **已修（資料層）**；畫面顯示待 UI | 寫入一直失敗時，`toggle` 後清單仍有 `v-1`，也沒有任何訊息 | 寫入重試 3 次仍失敗，就**只撤回這一次的變更**（之後使用者又做的操作不會被蓋掉），並設定 `notice = save_failed`，訊息是規格原文「收藏沒有存成功，請再試一次」（APP_SPEC §4.7）。收藏按鈕因此會自己變回「收藏」，不會繼續顯示「已收藏」 | 同上（含「加入失敗但已經又移除」「移除失敗但已經又加回」兩種交錯情況） |
| ADV-02 沒有請求逾時 | **已修** | `createClient` 收到的 `db` 沒有 `timeout` | `src/services/supabase/client.ts` 新增 `DB_REQUEST_TIMEOUT_MS = 15_000`，`db: { retry: false, timeout: DB_REQUEST_TIMEOUT_MS }`（d.ts：`supabase-js/dist/index.d.mts:161`） | `src/services/repositories/__tests__/timeout.test.ts` |
| ADV-02b 逾時被當成取消 | **已修** | `unwrap` 把 `AbortError: signal is aborted without reason` 判成 `aborted`，`isRetryableError` 為 false；兩個逾時請求結束後也都不會重試 | `unwrap` 只在**呼叫端的 signal 確實已取消**時丟 `QueueAbortError`；其餘的 `AbortError` 是逾時，改丟 `RepositoryError('…逾時…', 0, null)`，分類是 `network`，會重試，畫面顯示「請檢查網路連線後再試一次」 | 同上：逾時 → `network`、會重試；呼叫端取消 → `aborted`、不重試；2 個逾時請求後佇列名額有釋放，第 3 個能執行；真正的 QueryClient 對逾時共試 4 次（1 次＋重試 3 次） |
| ADV-03 前端估算與 DB 不一致 | **已修（前端改成與 DB 一致）**；保守規則待決定 | 情境 A 得到 `{ min: 850, max: 1250 }`（DB 為 null）；情境 B 得到 `null`（DB 為 50–50），Mock `findVenues({ maxDailyFee: 100 })` 不回傳；百分比計價的管理費被算成「有抽成」（DB 為 false） | `src/lib/fee.ts` 照 DB `stall_fee_daily_estimate` 的規則：按檔（`per_event`）與一次性（`one_time`）項目不計入，其餘照算；**任何一項需要每月營業日卻推算不出，整個估算為 null**。新增 `planHasCommission()`，只看 `component = 'commission'`，`findVenues` 改用它。按檔租金被排除時，假設說明多一句「租金按檔或一次性收費，未列入每營業日估算；實際成本會比估算高。」，避免審查擔心的誤導。檔頭註解改正（N1）。 | `src/lib/__tests__/fee.test.ts`、`src/lib/__tests__/findVenues.test.ts`（含 Mock 費用上限 100 會回傳情境 B） |
| ADV-04 固定金額顯示成「起」 | **已修** | `formatComponentAmount(mapFeeComponent(管理費 600))` 得到 `'NT$600 起／月'` | `mapFeeComponent`：`amountMax = amount_max ?? amount_min`、`pctMax = pct_max ?? pct_min`（DB 契約：max 為 null 表示固定值） | `supabaseMappers.test.ts`，直接用 seed 的管理費 600、押金 10,000 兩列 |
| ADV-08 草稿留在手機快取 | **已修** | `shouldPersistQuery(草稿場地)` 得到 `true` | 1. `status = 'draft'` 的資料不持久化。<br>2. **有登入 session 的期間，所有查詢都不持久化**。P1 會登入的只有管理員；而且 P1 不保存 session，App 被關掉時，記憶體裡的管理員資料可能已經寫進快取，只檢查草稿不夠。<br>3. 登出或換帳號時，`queryClient.clear()` 加上 persister `removeClient()`。<br>4. `createQueryClient()` 會自動綁定 supabase 的 `onAuthStateChange`；示意模式沒有 Supabase，不綁定。 | `queryClient.test.ts`（草稿；紅燈另以暫時移除草稿檢查的方式重現 `Expected: false / Received: true`）、`src/services/query/__tests__/authCache.test.ts` |
| ADV-05 收藏沒有上限 | **已修** | 連續收藏 250 個，250 筆全部寫入 | `FAVORITES_LIMIT = 200`：滿了 `toggle` 回 `false`，`notice = limit_reached`（「收藏已達 200 筆上限，請先移除不需要的收藏。」）；移除不受影響 | `favorites.persistence.test.ts`、`favorites.store.test.ts` |
| ADV-06 「今天確認」用 24 小時計 | **已修** | 昨晚 23:00 確認、今早 08:00 查看，顯示「今天確認」 | `formatVerifiedAgo` 改用台灣日曆日：`diffDays(formatDateTw(verifiedAt), taipeiToday(now))`。時效等級 `computeFreshness` 照審查建議**不動**（與 DB 的 `now() - verified_at` 相同） | `freshness.test.ts`（含 UTC 已跨日但台灣仍是同一天、未來時間、只有日期的字串） |
| ADV-07 `normalizeZh` 與 DB 對 U+FEFF 不一致 | **未修：需要前端與 DB 一起改**（不爭議） | — | 只改前端反而會讓兩邊更不一致：若前端先移除 U+200B–U+200D，DB 卻沒有移除，又多一組不一致，違反 CLAUDE.md §5 第 5 條。DB 那一半要新增 migration，超出本次範圍。正確做法見待辦第 3 點。 | — |
| N1 註解與行為不一致 | **已修** | — | `schedule.ts` 的 `isOpenNow` 註解改成實際規則；`fee.ts` 檔頭「唯一差異」改寫；`kvCore.ts` 註明讀取失敗回 null 只適用快取、收藏不可用 | `schedule.test.ts` 新增一個測試，鎖定「任一時段無法判斷且沒有時段在營業 → null」 |

### 與審查建議不同的地方（附理由）

- **ADV-03 採用 DB 的規則，沒有採用審查建議的「租金無法換算就不給估算」**。理由：
  1. DATABASE.md §6.3 是已經寫成文件的契約。卡片數字與 `find_venues` 的費用篩選都直接用 DB 的值，Mock 應該模擬 DB。
  2. 改 DB 需要新增 migration，不在本次範圍。
  3. 兩邊一致才能通過 APP_SPEC §4.5 的兩條驗收：Mock 與 SQL 回傳相同場地、卡片與詳情頁數字一致。審查擔心「只算清潔費造成誤導」，已經用固定的假設說明處理。
  4. 如果創辦人決定改用保守規則，前端只要改一處，但**必須同時**新增 migration 修改 `stall_fee_daily_estimate`。這件事已寫在 `fee.ts` 檔頭。
- **ADV-08 登入時不清快取，只在登出或換帳號時清**。匿名時的快取都是公開資料，對登入後的人沒有風險。真正的風險是管理員的資料留給下一個使用者，所以改成「登入期間完全不持久化」，再加上「登出時清空」。
  - P1b 一般使用者也能登入後，如果需要離線快取，要改成只對管理員／審核員關閉持久化（需要角色資訊，P1 還沒有）。
- **ADV-01 第 3 點（根本解法）已經做了**，所以第 2 點裡「`hasHydrated()`／`onFinishHydration`」的 zustand persist 做法不再適用。改由 store 的 `status` 提供同樣的資訊（`useFavoritesStatus()`）。

### 交給其他人的待辦（不在本次範圍）

1. **UI（`src/components/venue/FavoriteButton.tsx`、`src/app/(tabs)/favorites.tsx`）**：
   - `useFavoritesStatus()` 不是 `'ready'` 時，收藏按鈕顯示停用。
   - 訂閱 `useFavoritesStore((s) => s.notice)`：出現時顯示 `notice.message`，顯示後呼叫 `dismissNotice()`。規格文字「收藏沒有存成功，請再試一次」已經放在 `FAVORITES_MESSAGES.save_failed`。
   - 收藏分頁在 `status === 'error'` 時，不要顯示「還沒有收藏」，改顯示讀取失敗，並提供「重試」按鈕呼叫 `hydrate()`。
   - 目前畫面不會顯示這些訊息，但**資料已經不會遺失**，按鈕狀態也會正確還原。
2. **ADR（`docs/adr/`）**：收藏從「zustand persist 存進 kv」改成「獨立的 favorites 表，一列一筆、讀寫失敗丟錯」，屬於架構變更。需要新增一份 ADR，並更新 `docs/adr/0006-offline-cache-and-request-control.md` 第 28 行（「收藏（Zustand persist）也寫同一個 SQLite kv」已經不正確）。
3. **ADV-07（DB 與前端一起改）**：
   - 新增 migration，在 `public.normalize_zh` 的移除字元中加入 U+200B–U+200D、U+2060、U+FEFF，並重算 `venues.search_norm`。
   - 同時在 `src/lib/normalizeZh.ts` 的 `STRIP_PATTERN` 明確加入同一組字元。
   - 另外建立一份共用測試字串，由 `src/lib/__tests__/normalizeZh.test.ts` 與 `supabase/tests/20_functions_search.sql` 各跑一次。
4. **ADV-03 防漂移**：審查建議建立一份共用 JSON 測試資料，由 jest 與 `supabase/tests/60_fees.sql` 各跑一次。SQL 那一半不在本次範圍，所以還沒做。本次的前端期望值就是審查在實際資料庫跑出的結果，已經寫進 jest。
5. **`jest.setup.ts`**：全域的 expo-sqlite 假資料庫沒有 `getAllAsync`。目前沒有其他測試會載入收藏 store，所以沒有影響；之後如果有元件測試會載入 store，要補上這個方法，或在該測試裡自行 mock（作法可參考 `favorites.persistence.test.ts`）。

### 這次沒有驗證到的

- 沒有實機：iOS／Android 上的 SQLite 搬移與 15 秒逾時，只在 jest 用假資料庫與假 client 驗證。實機建議測兩件事：舊版收藏升級後是否完整，以及開飛航模式時請求約 15 秒後是否出現網路錯誤並重試。
- `bindCacheToAuth` 用假的 auth 物件驗證。P1 沒有登入畫面，所以沒有用真的 Supabase 登入、登出走過一次。

---

## 處理結果（第二輪，2026-12-01：畫面、ADR、ADV-07）

上一輪「交給其他人的待辦」第 1、2、3、5 點已完成；第 4 點（ADV-03 攤位費共用測試資料）仍未做。

| 項目 | 結果 | 怎麼做 | 驗證 |
|---|---|---|---|
| 待辦 1：收藏畫面（ADV-01／01c／05 的 UI） | **已修** | 顯示規則集中在 `src/features/favorites/presentation.ts`（純函式）。`FavoriteButton`：`status !== 'ready'` 時停用（`accessibilityState` busy／disabled，網頁輸出 `aria-disabled`、`aria-busy`）；讀取失敗時按鈕下方顯示「收藏暫時無法讀取，請稍後再試。」＋「重試」（`hydrate()`）。`useFavoritesNotice()` 取用 store 的 `notice`：只有前景畫面取用、取用後立刻 `dismissNotice()`，寫入失敗與已達上限短暫顯示 6 秒（`role="alert"`／Android live region／iOS `announceForAccessibility`）。收藏分頁：`status === 'error'` 顯示「收藏讀取失敗」＋「重試」，讀取中顯示載入骨架，**不再顯示「還沒有收藏」**。`FAVORITES_MESSAGES`／`FAVORITES_LIMIT` 移到 `src/constants/favorites.ts`（store 照舊轉出），畫面邏輯可引用而不載入 store。 | `src/features/favorites/__tests__/presentation.test.ts`（含真的 store＋假儲存：寫入失敗、移除失敗、上限、讀取失敗後重試）；`e2e/favorites.spec.ts` 新增 3 個網頁測試（讀取失敗的收藏分頁與場地頁、寫入失敗訊息與還原），兩個裝置都通過 |
| 待辦 2：ADR | **已做** | 新增 [ADR-0009](../adr/0009-favorites-storage.md)（為什麼離開 kv 整包 JSON、失敗語意、舊資料搬移、200 筆上限）；ADR-0006 第 28 行改寫並加修訂紀錄；ADR 索引更新 | 文件內的相對連結逐一確認存在 |
| 待辦 3：ADV-07 | **已修** | 新增 migration `20261201000001_normalize_zh_zero_width.sql`：`normalize_zh` 明確移除 U+200B、U+200C、U+200D、U+2060、U+FEFF（其餘規則、上限、volatility、權限不變）；新增 `private.refresh_venues_search_norm()` 沿用 trigger 算法重算 `search_norm`，重算期間只停用 `t90_bump_version`（不跳版本、不改 `updated_at`；稽核本來就忽略 `search_norm`）；`reindex` 同區同名唯一索引。前端 `STRIP_PATTERN` 同步。共用測試字串 `src/lib/__tests__/fixtures/normalize_cases.json`（30 組），由 jest 與新的 `supabase/tests/25_normalize_shared.sql` 各跑一次（`npm run db:gen-normalize` 把 JSON 原文嵌進 SQL；jest 檢查兩邊一致）。審查建議的是放進 `20_functions_search.sql`，改成獨立檔案是為了讓產生器只改標記之間的區塊。 | `npm run db:test` 全綠；對照組：換回舊函式時 25 號測試在 BOM 案例失敗、重算不停用 t90 時「不跳版本號」失敗；以舊規則寫入含 BOM 的場地後再套 migration：1 列被重算、版本號／`updated_at`／稽核筆數不變；有「只差零寬字元」的同區同名場地時 migration 以 `23505` 失敗，`psql -1` 整支回復。舊的前端規則跑共用字串有 6 組不符 |
| 待辦 5：`jest.setup.ts` 缺 `getAllAsync` | **已修** | 共用假資料庫加上回傳空陣列的 `getAllAsync`，載入收藏 store 的測試不會在背景重試、印警告 | 全部 jest 通過 |
| 待辦 4：ADV-03 攤位費共用測試資料 | 未做 | 不在本輪範圍 | — |

這一輪沒有驗證到的：實機（iOS／Android）上的停用狀態、訊息朗讀（VoiceOver／TalkBack）與舊版收藏升級；網頁只測 Chromium。正式 Supabase 執行 migration 時是否整支包在同一個交易裡（Supabase CLI 的行為）沒有實測，本機以 `psql -1` 驗證；即使沒有包交易，每一步都可以重跑。

---

## 處理結果（第三輪，2026-12-01：ADV-03 保守規則與共用案例）

| 項目 | 結果 | 怎麼做 | 驗證 |
|---|---|---|---|
| ADV-03 保守規則（第一輪「待決定」） | **已改**（創辦人核准，[ADR-0010](../adr/0010-fee-estimate-rule.md)） | 新增 migration `20261201000002_fee_estimate_rule.sql`：任一租金無法換算每營業日（按檔、一次性、按度、按燈、按營業額）→ 整個估算為 null，原因寫在 `estimate_assumptions.blocked_by`；`has_commission` 統一成「百分比計價的 commission」。前端 `src/lib/fee.ts` 同一套；畫面改顯示原始租金與「無法換算每營業日」 | 情境 B 在 DB 從 50–50 變 null；`find_venues(p_max_daily_fee => 100)` 不再回傳它 |
| 待辦 4：ADV-03 攤位費共用測試資料 | **已做** | `src/lib/__tests__/fixtures/fee_cases.json`（35 個情境）由 jest（`feeShared.test.ts`）與 `supabase/tests/65_fee_shared.sql`（`npm run db:gen-fee` 嵌入）各跑一次 | `npm test`、`npm run db:test` 全綠；對照組（實作時做的）：在交易內換回舊的 `venue_daily_fee_range`，65 號測試在「金額計價的 commission」案例失敗 |

這一輪沒有驗證到的：iPhone 實機上的攤位費畫面與 VoiceOver 唸法（只有網頁 e2e `e2e/fee.spec.ts`）。
