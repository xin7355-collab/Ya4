# ADR-0006：本機快取（SQLite）與請求控制

- 狀態：已採用（§1「收藏」一條由 [ADR-0009](./0009-favorites-storage.md) 取代，其餘不變）
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md)（本機快取、地理、定位隱私列）、[ADR-0002](./0002-backend-supabase.md)、[ADR-0007](./0007-read-scaling-and-photos.md)、[CLAUDE.md](../../CLAUDE.md) §6、§7

## 背景

- 原規劃用 AsyncStorage 持久化 TanStack Query 快取。AsyncStorage 不是 SQLite，與「用 SQLite 就要 WAL＋重試」原則不一致；Android 版有容量上限（舊版約 6 MB，2.x 是否仍有待確認）。
- Supabase 免費專案可能被暫停、流量有限；攤販常在訊號差的市場、地下室使用 App。
- 地圖拖動每次都查、搜尋每打一字都查、多個請求同時發出，會造成突發流量；伺服器端無法限制 GET（[ADR-0007](./0007-read-scaling-and-photos.md)）。
- 精確座標送到 RPC 會留在 API log，等於記錄使用者行蹤。
- 必須維持 Expo Go 可測。

## 決策

### 1. 本機持久化改用 expo-sqlite

- 套件：`expo-sqlite`（Expo Go 內建；安裝 `EXPO_OFFLINE=1 npx expo install expo-sqlite`）。
- 儲存：自建 `kv(key text primary key, value text, updated_at integer)` 表；若改用 `expo-sqlite/kv-store`，必須確認能先執行下列 PRAGMA，否則用自建表。
- 開啟資料庫時：
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  ```
- 寫入包 **3 次指數退避重試**（例：100ms → 200ms → 400ms）；仍失敗就放棄寫入並記錄，**App 照常運作**（只是下次啟動沒有快取）。這個「失敗就當沒有」的語意**只適用快取**。
- TanStack 持久化：沿用 `createAsyncStoragePersister`，傳入以 SQLite kv 實作的 `getItem／setItem／removeItem` 介面卡（不用 AsyncStorage）。
- 收藏**不使用**這個 kv：改存同一個資料庫檔裡獨立的 `favorites` 表（一個場地一列，讀寫失敗丟錯），見 [ADR-0009](./0009-favorites-storage.md)。原本「收藏（Zustand persist）也寫同一個 SQLite kv」會讓讀取失敗時收藏被整包覆蓋（對抗式審查 ADV-01）。
- **web**：expo-sqlite 在 web 需要 SharedArrayBuffer／wasm（支援度待確認），web 改用 localStorage 實作同一介面（`*.web.ts`）。

### 2. 只持久化白名單

| 條件 | 值 |
|---|---|
| queryKey 第一段 | `'venue'`、`'district-venues'`、`'county-counts'`、`'find-venues'` 之一 |
| 且 | `meta.persist === true` |
| maxAge | 7 天 |
| buster | App 版本＋資料結構版本（結構變了就整包丟掉） |
| gcTime | 已持久化的查詢 `gcTime` ≥ maxAge，否則會被提早回收 |

**不持久化**：登入 session（另用 LargeSecureStore 加密保存：管理員 P1 起、一般使用者 P1b 起，[ADR-0004](./0004-auth-and-roles.md)）、管理員查詢、投稿內容、搜尋關鍵字、精確位置。

**清除快取**（「我的 → 本機資料」，APP_SPEC §4.9；2026-12-04）：`clearQueryCache`（`src/services/query/queryClient.ts`）
- **連記憶體一起清，而且先清記憶體**：persister 每次快取變動都把「整個記憶體快取」寫回手機（節流 1 秒，寫最後一份快照）。只刪持久化那份，下一次變動就原樣寫回去（`src/services/query/__tests__/clearCache.test.ts` 的對照組、網頁 e2e `e2e/local-data.spec.ts` 都會抓到）。先 `resetQueries`（同步；也會取消還在讀的舊請求），之後產生的快照（包括已經排隊的那份）就不含舊資料，再 `removeClient`。
- 管理員查詢（queryKey 第一段 `'staff'`，`STAFF_QUERY_ROOT`）不動：本來就不存進手機，重設會打斷匯入進度等管理流程。
- 不等重新讀取完成（沒有網路時會一直等）；讀不到由各畫面顯示讀取失敗，不算清除失敗。
- 從手機讀回快取的期間（`useIsRestoring()`）不給按：讀完會把舊資料放回記憶體。
- 收藏存在另一張表（[ADR-0009](./0009-favorites-storage.md)），不受影響。

### 3. 查詢預設值（TanStack Query）

- `staleTime` 5 分鐘。
- App 回到前景時重抓超過 `staleTime` 的資料（`refetchOnWindowFocus: true`；手機由 `src/app/_layout.tsx` 把 AppState 交給 `focusManager`，網頁是分頁切回來的 `visibilitychange`）。5 分鐘內的資料不重抓，不會每次切回來都送請求。
  - 2026-12-04 修訂：原本設成 `false`，`_layout.tsx` 的接線等於沒用，回到前景從來不重抓。清單卡片的招商狀態是伺服器讀取當下算的，App 放到背景跨過截止，回來後卡片一直是「招商中」、場地頁卻是「已截止」（APP_SPEC §4.4 驗收時發現；`queryClient.test.ts` 與 e2e `venue-detail.spec.ts` 會擋回歸）。
- `retry` 最多 3 次，指數退避（1s → 2s → 4s…），上限 30 秒；**只重試網路錯誤與 5xx**。分類先看回應 body 的 `code`、再看 HTTP 狀態（`src/lib/apiError.ts`）：限流（`PT429`／429）、`PT404`、`PT409` 與其他 4xx **都不重試**（限流顯示「操作太頻繁，請稍後再試」）；取消的請求不重試。
- supabase-js 內建的 PostgREST 重試關閉（`db: { retry: false }`），重試只由 TanStack Query 決定，避免兩層相乘。
- 每個查詢把 `signal`（AbortSignal）傳給 repository，畫面離開或條件改變時取消舊請求。

### 4. 請求佇列：全域併發 2

- `src/lib/requestQueue.ts`：所有 repository 的網路呼叫都經過它，**同時最多 2 個**；純函式、可用 jest 測試。
- 地圖 bbox 查詢：**同時只允許 1 個**，新的進來就取消舊的。
- 管理員匯入、P1b 投稿：**一次一筆／一批**依序送出。

```mermaid
flowchart LR
  UI["畫面"] --> H["hooks（TanStack Query）"]
  H --> R["Repository（Mock／Supabase）"]
  R --> Q["requestQueue（併發 2）"]
  Q --> S["Supabase RPC／視圖"]
  H <--> P["persister（白名單）"]
  P <--> DB["SQLite kv（WAL）"]
```

### 5. Debounce 與 query key 量化

| 來源 | 規則 |
|---|---|
| 搜尋輸入 | 停止輸入 **350ms** 後才查；空字串不送 |
| 地圖範圍 | `onRegionChangeComplete` 後 **400ms** 才查 |
| bbox query key | 四個邊界**四捨五入到小數 2 位**，相近範圍共用快取 |

### 6. 座標隱私

- 送往伺服器的使用者座標**四捨五入到小數 3 位**（約 100 公尺）；query key 用同一個值。
- 只申請前景定位；拒絕定位時隱藏距離篩選，其他功能照常。
- iOS 權限說明：「攤販人生使用你的位置來顯示附近的市場與活動，查詢用的位置不會被儲存。管理員新增或修改場地時，可以把目前位置存成場地的位置。」（2026-12-03 依 [ADR-0014](./0014-admin-create-venue-and-dashboard.md) 改寫，同日「改位置」上線後把「新增場地時」改成「新增或修改場地時」；原文是「攤販人生使用你的位置來顯示附近的市場與活動。位置只用於查詢，不會被儲存。」）
- 例外（2026-12-03，[ADR-0014](./0014-admin-create-venue-and-dashboard.md)）：管理員「新增場地」按「用目前位置」取得的座標是**場地的公開位置**，存到小數 6 位；只在按下按鈕時取一次，不另外記錄使用者位置。

### 7. 離線與 Supabase 暫停時

- 有快取：顯示快取資料＋離線 banner（含「更新於 {時間}」），恢復連線自動重抓（[DESIGN.md](../DESIGN.md) §5.10）。
- 沒有快取：全頁錯誤＋重試。
- 實作（2026-12-04，[ADR-0016](./0016-offline-banner.md)）：連線狀態用 expo-network 接 TanStack 的 `onlineManager`；離線時查詢立刻失敗、不重試，寫入也不排隊。沒有快取又確定離線時，全頁改說「目前離線」、不放按鈕，重試用橫幅的。
- 首頁與縣市 SVG 地圖是打包資產，永遠可用（[ADR-0001](./0001-map-stack.md)）。
- 未設定 Supabase 環境變數時改用 `MockVenueRepository`（示意資料），Expo Go 直接可測。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| AsyncStorage（現有套件） | 已安裝、最簡單 | 不是 SQLite、Android 容量限制、無 WAL | 不採用（可移除依賴） |
| MMKV | 快 | 需 development build | 不採用 |
| 整包持久化所有查詢 | 離線最完整 | 容量膨脹、可能存到個人查詢 | 不採用 |
| 不做佇列，只靠 TanStack 去重 | 少一層程式 | 不同 key 的請求仍會同時爆發 | 不採用 |
| **expo-sqlite＋白名單＋佇列（本決策）** | Expo Go 可用、可控容量、離線可瀏覽、流量平滑 | 要自寫 kv 介面卡與佇列，並各自測試 | **採用** |

## 後果

**好處**：訊號差或 Supabase 暫停時仍能看已載入的資料；同一範圍不重複抓；使用者精確位置不進伺服器 log。

**代價**：
- `src/lib/requestQueue.ts` 與 SQLite kv 介面卡要有 jest 測試（重試、併發上限、取消）。
- 持久化資料最多舊 7 天；畫面必須顯示「更新於」時間與可信度。
- web 版快取能力較弱（localStorage）。

## 何時重新評估

- 改用 development build 後（可考慮 MMKV 或更完整的離線同步）。
- 改成靜態快照讀取時（[ADR-0007](./0007-read-scaling-and-photos.md)），快取改以 manifest 雜湊為主。
- P1b 加入投稿：需要離線 outbox（待送佇列）設計。
- 使用者回報離線資料太舊，或 SQLite 寫入錯誤率偏高。

## 補充一（2026-12-26）：場地頁一次讀完

- **背景**：場地頁的資料分散在 7 個地方（場地、營業時段、休市、攤位費、招商、可擺類別、資料來源）。App 先讀場地拿到 id 與來源編號，其他 6 個才能送，而且同時最多 2 個（§4）；場地資料要 7 個都到齊才畫得出來。加上攤位清單，在 App 裡點進去送 8 個請求；從分享連結直接打開還要讀縣市件數，是 9 個。每個請求延遲 0.4 秒時（正式資料副本實測），直接打開約 1.7 秒、從搜尋結果點進去約 2.1 秒才看得到內容。攤販常在訊號差的市場、地下室打開這一頁。
- **決策**：
  1. 加一支 `get_venue_detail(p_ref)`（migration `20261226000004`，[DATABASE.md §5.2](../DATABASE.md)），一次回傳整頁要的欄位。`SECURITY INVOKER`：看得到什麼照 RLS 與欄位層級權限，和分開查一樣。
  2. 每一段的鍵名與內容和原本分開查的一樣（場地的來源、可擺類別直接放完整內容），App 用同一套轉換程式；只給 App 有讀的欄位。原本的表與視圖照舊可以查，手機上還沒更新的 App 不受影響。
  3. 攤位清單（`get_venue_stall_lists`）不併進來：它有自己的快取，讀不到只影響那一塊；和場地資料同時送，剛好用滿 2 個。
  4. 分兩段上線：先部署資料庫，確認後才推改讀這支函式的 App。
- **放棄的方案**：
  - 把同時送出的上限調高：會製造突發流量（§4 的上限就是為了擋這個），而且「先等場地、再送其他」的來回還是在。
  - 用 PostgREST 從 `v_venue_cards` 直接嵌入其他表：視圖的關聯是 PostgREST 從視圖定義推出來的，官方文件寫不保證每一種視圖都行；開發環境連不到正式的 PostgREST，沒辦法先驗證。
  - 先用清單卡片的資料畫出標頭：攤販要看的時段、攤位費還是一樣慢，還要處理兩份資料不一致。
- **代價**：場地頁要多讀一個欄位時，要先改函式並部署，不能只改 App 的查詢字串。其中一段讀失敗整頁就要重試——原本 7 個請求有一個失敗也是這樣。
- **效果**：同樣的量法，直接打開約 0.5 秒、從搜尋結果點進去約 0.8 秒看得到內容（這 0.8 秒裡約 0.3 秒是網頁版第一次載入這一頁的程式才有的，iPhone 版的程式是一整包、沒有這段）。請求數 9 → 3、8 → 2。
- **檢查**：
  - SQL 測試 `43_venue_detail.sql`：每一個場地 × 四種身分，和分開查的結果逐段比對；故意改壞 44 種（漏條件、順序反過來、來源接錯、少一個欄位、混進內部欄位、改成 DEFINER…）都擋得下來。
  - Jest `venueDetailContract.test.ts`：函式給的欄位和 App 讀的欄位逐段比對，多一個、少一個都失敗。App 多讀一個函式沒給的欄位不會出錯，只會永遠是空的（例：電話不見、「打電話」跟著不見），所以要有這一關。
  - Jest `supabase.test.ts`：公開資料只走視圖與函式；離開畫面時還沒送出的不送、送出的取消。
  - 上線前用正式資料的副本（1,171 個場地）把每個場地用舊、新兩種讀法各讀一次：看得到的 1,165 個內容完全相同，6 個草稿兩邊都讀不到。

## 補充二（2026-12-26）：場地頁的休市改成給「還沒結束的」

- **背景**：`get_venue_detail` 的休市照 App 原本的查詢，由新到舊只給 20 筆。那時想的是一年只有一筆春節，20 筆一定涵蓋今天起 60 天。臺北市市場處公布的整年休市日，一座市場就有 31 段（[ADR-0017 補充四十一](./0017-direct-data-writes.md)）：由新到舊取 20 筆是 5 月 20 日以後的，最先遇到的 11 段（1 月 7 日～5 月 6 日）反而看不到。寫資料之前發現，還沒有人看到錯的畫面。
- **決策**：migration `20261226000006` 重建這支函式，只改休市那一段：只給還沒結束的，由近到遠，最多 60 段（一整年約 30 段，留到兩年份）。已經結束的不給：場地頁和管理頁都不列。欄位與權限不變，手機上的 App 不用更新。
- **放棄的方案**：把 20 改成更大的數字：過了的休市每年會累積，遲早又不夠。
- **順便補上的限制**：以前沒有開始日的休市排在最舊，超過 20 筆時可能讀不到；現在排最前面，一定讀得到。
- **檢查**：SQL 測試 43 用 67 段休市（過去、現在、未來都有）比對順序、只給還沒結束的、最多 60 段；同一份測試在舊的函式上會失敗。正式資料的副本寫進 930 段後，用手機尺寸打開場地頁，近的 5 段都在。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策）——重試規則與程式一致：429 也不重試；以 `code` 分類；關閉 supabase-js 內建重試。
- 2026-12-04：§2 補「清除快取」的做法（先重設記憶體再刪持久化快取、管理員查詢不動、讀回快取期間不給按）。決策不變。
- 2026-12-01：§1「收藏（Zustand persist）也寫同一個 SQLite kv」已不正確，改寫成指向 [ADR-0009](./0009-favorites-storage.md)（收藏改存獨立 `favorites` 表）；狀態加註該條由 0009 取代；寫入失敗「放棄寫入」一句加註只適用快取。快取本身的決策不變。
