# ADR-0009：收藏改存獨立的 favorites 表（一個場地一列）

- 狀態：已採用
- 日期：2026-12-01
- 相關：[ADR-0006](./0006-offline-cache-and-request-control.md)（本機快取；本 ADR 取代其中「收藏也寫同一個 SQLite kv」一條）、[APP_SPEC.md](../APP_SPEC.md) §4.7、[ADVERSARIAL_REVIEW.md](../audits/ADVERSARIAL_REVIEW.md)（ADV-01、ADV-01c、ADV-05 與「處理結果」）、[CLAUDE.md](../../CLAUDE.md) §7

## 背景

ADR-0006 讓收藏與 TanStack 查詢快取共用同一個 SQLite kv：收藏是 zustand persist 存成**一整包 JSON**（key `vendorlife.favorites.v1`），每改一筆就把整包重寫一次。

快取與收藏的性質完全不同：

| | 查詢快取 | 收藏 |
|---|---|---|
| 讀不到時 | 當成「沒有快取」，重新向伺服器抓即可 | 收藏**只存在這支手機**（P1 免帳號），沒有任何地方可以再抓回來 |
| 寫不進去時 | 下次啟動沒有快取，App 照常運作 | 使用者以為存好了，重開 App 才發現不見 |

對抗式審查用「真正的 kv 程式＋只換掉底層資料庫」的 jest 證明了兩種會**整包遺失**的情況（ADV-01，CRITICAL）：

- (a) **讀取失敗被當成沒有收藏**：kv 的 `getItem` 重試 3 次仍失敗會回傳 `null`（這是快取要的行為），zustand persist 因此 hydrate 成空清單；使用者下一次按收藏，`setItem` 用只有 1 筆的清單覆蓋整個 key。實測：已有 30 筆、讀取一直丟 `SQLITE_BUSY` 時按收藏，資料庫只剩 `["new-1"]`，**30 筆永久消失**。iOS 在裝置首次解鎖前於背景啟動、儲存空間滿、檔案損毀、`busy_timeout` 加 3 次重試都逾時，都會觸發。
- (b) **讀取完成前就寫入**：zustand persist 在 hydrate 完成前也會整包寫入，App 也沒有等 hydrate 完成才開放操作。冷啟動後從深層連結進場地頁立刻按收藏，兩種讀寫順序都會遺失舊收藏。

另外兩個問題：寫入失敗被吞掉，規格的「收藏沒有存成功，請再試一次」永遠不會出現（ADV-01c）；收藏沒有上限，每次切換都重寫越來越大的 JSON（ADV-05）。

## 決策

### 1. 儲存：一個場地一列，與快取分開

- 原生（iOS／Android）：與快取共用同一個資料庫檔（WAL、`busy_timeout = 5000` 照 ADR-0006），但收藏存在**獨立的表**：
  ```sql
  CREATE TABLE IF NOT EXISTS favorites (
    venue_id TEXT PRIMARY KEY NOT NULL,
    snapshot TEXT NOT NULL,   -- 場地名、縣市名、區名、是否示意（離線也能列出；APP_SPEC §4.7）
    saved_at TEXT NOT NULL    -- ISO 時間，清單依此新到舊
  );
  ```
  加入＝該列 `INSERT … ON CONFLICT DO UPDATE`、移除＝該列 `DELETE`。**任何一次寫入都不可能抹掉其他收藏**。
- 網頁：localStorage 只有字串，整份清單仍存在一個 key（`vendorlife.favorites.v2`），但每次寫入都「讀出目前存著的內容 → 只改一筆 → 寫回」，而且整段是同步的（同一分頁內不會被插隊），不會用記憶體裡不完整的清單覆蓋。
- 程式：`src/services/storage/favoritesCore.ts`（`createSqliteFavorites`、`createWebFavorites`，只依賴最小的資料庫介面，jest 用假資料庫測），`kv.ts`／`kv.web.ts` 匯出 `favoritesStorage`。
- store（`src/store/favorites.ts`）**不再使用 zustand persist**：它在 hydrate 完成前也會整包寫入，讀取失敗時會以空清單覆蓋，正是 ADV-01 的成因。

### 2. 失敗語意

| 情況 | 儲存層 | store | 畫面 |
|---|---|---|---|
| 開機讀取中 | — | `status = 'loading'`；`toggle`／`remove`／`clear` 不動作 | 收藏按鈕停用（`busy`）；收藏分頁顯示載入中，不先閃「還沒有收藏」 |
| 讀取失敗（原生重試 3 次後） | **一律丟錯**，絕不回傳空清單 | `status = 'error'`；**不寫入任何東西**；`hydrate()` 可重試（store 層在這時被呼叫寫入也會在背景重讀） | 收藏分頁顯示「收藏讀取失敗」＋「重試」；場地頁的收藏按鈕停用，下方「收藏暫時無法讀取，請稍後再試。」＋「重試」 |
| 寫入失敗（原生重試 3 次後） | 丟錯 | **只撤回這一次的變更**（之後使用者又做的操作不會被蓋掉）；`notice = save_failed` | 按鈕自己變回原狀態；短暫顯示規格原文「收藏沒有存成功，請再試一次」（APP_SPEC §4.7），網頁 `role="alert"`、Android live region、iOS `announceForAccessibility` 念出 |
| 單列快照損毀 | 該列只保留 id（記錄 log，不印內容），不拖垮整份清單 | — | 名稱空白但仍可點開、可移除 |
| 網頁 localStorage 不能用或內容損毀 | 丟錯，不覆蓋 | 同「讀取失敗」 | 同上 |

- 寫入依序執行（同一個場地快速加入又移除，資料庫順序與畫面一致）。
- 畫面規則集中在 `src/features/favorites/presentation.ts`（純函式，jest 測）；訊息由 `useFavoritesNotice()` 取用：只有前景畫面取用、取用後立刻 `dismissNotice()`，同一則訊息不會在下一個畫面又出現。
- 「我的 → 清除收藏」（2026-12-04）：`clear()` 回傳 `Promise<boolean>`，等到「這次清除」寫完就回傳（之後才排進來的寫入不必等）；未就緒或寫入失敗回傳 `false`，失敗語意同上表（全部放回、`notice = save_failed`）。那一列自己說明原因後 `dismissNotice()`（只收掉跟單一場地無關的訊息），收藏分頁不會再跳一次「沒有存成功」。
- 快取（kvCore）維持 ADR-0006 的語意：讀取失敗回 `null`、寫入失敗放棄，App 照常運作。兩者刻意不同，`kvCore.ts` 註解已寫明「回 null 只適用快取，收藏不可用」。

### 3. 舊資料搬移

- 原生：第一次開啟時讀 kv 表的 `vendorlife.favorites.v1`，逐筆 `INSERT OR IGNORE` 進 `favorites` 表，**全部搬完才刪舊資料**。搬到一半失敗：開啟失敗會清掉快取的連線，下次（或按「重試」）重來；`INSERT OR IGNORE` 不會重複。
- 舊資料格式損毀：**保留不刪**（留給之後修復），也不擋住新收藏，只記一行 log。
- 網頁：讀 `vendorlife.favorites.v2`；沒有時讀舊 key，先寫新格式、成功後才刪舊的；舊格式損毀則丟錯（不覆蓋）。
- 測試：`src/store/__tests__/favorites.persistence.test.ts` 每次重新載入模組＝重開 App，底下是同一個假 SQLite，涵蓋搬移、搬到一半失敗、格式損毀。

### 4. 上限 200 筆

- `FAVORITES_LIMIT = 200`（APP_SPEC §4.7 建議值，`src/constants/favorites.ts`）。滿了 `toggle` 回 `false`、不寫入，`notice = limit_reached`：「收藏已達 200 筆上限，請先移除不需要的收藏。」移除不受影響。
- 理由：一列一筆之後寫入成本不再隨筆數變大，上限改為使用體驗與離線清單長度的考量（收藏分頁不分頁，200 筆以內一次列出可接受）。之後要調整只改這個常數與 APP_SPEC。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| 維持 zustand persist，只加 `hasHydrated()` 檢查與讀取失敗丟錯（審查建議第 1、2 點） | 改動小 | 每次仍整包重寫，任何一次寫入錯誤或邏輯錯誤都會一次抹掉全部；persist 的 hydrate／寫入時序要靠外部紀律維持 | 不採用 |
| 每筆收藏一個 kv key | 不用新表 | 列出全部要掃 key 前綴；kv 的「讀失敗回 null」語意仍會混在一起 | 不採用 |
| 直接用伺服器 `favorites` 表 | 跨裝置 | P1 免帳號（ADR-0004），而且離線要能用 | P1b 再做同步 |
| **獨立 favorites 表＋失敗丟錯＋明確 status（本決策）** | 單筆寫入不會波及其他收藏；失敗看得見；可以重試 | 自寫儲存層與搬移程式，要各自測試 | **採用** |

## 後果

**好處**：讀取失敗或時序問題都不會再讓收藏整包消失；寫入失敗使用者看得到並可再試；有明確的讀取狀態可以停用按鈕。

**代價**：
- 多一個儲存模組與搬移程式（已有 jest：`favoritesCore.test.ts`、`favorites.store.test.ts`、`favorites.persistence.test.ts`、`src/features/favorites/__tests__/presentation.test.ts`；網頁版另有 `e2e/favorites.spec.ts`）。
- 讀取失敗時使用者暫時不能收藏（刻意的：寧可不能寫，也不能覆蓋掉讀不到的資料）。
- 舊格式損毀的資料不會自動修復，只是保留下來。

## 何時重新評估

- P1b 有帳號後同步到伺服器 `favorites` 表：本機表當離線副本，衝突處理另寫 ADR。
- 實機（iOS／Android）回報讀取失敗或搬移失敗的比例偏高。
- 收藏需要分頁、排序或分組（例如超過 200 筆的需求）。

## 修訂紀錄

- 2026-12-04：§2 補「我的 → 清除收藏」用到的 `clear()` 回傳值與訊息處理。決策不變。
