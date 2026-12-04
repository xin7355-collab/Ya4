# 品質約束（CONSTRAINTS.md）

> 最後檢視：2026-12-04（「iPhone 實機驗收清單」：調嚴 Jest／ESLint 檔案數底線；同日稍早「示意資料版（iPhone 實機驗收用）」：調嚴 Jest／ESLint 檔案數底線；同日稍早「無障礙：大字體不截斷」：調嚴 Jest／ESLint 檔案數底線；同日稍早「內容政策頁（草稿）」：調嚴 Jest／ESLint 檔案數底線；同日稍早「使用統計每天清理」：調嚴 Jest 底線；同日稍早「政策補上資料庫備份＋部署後檢查」：調嚴 Jest 底線；同日稍早「隱私權政策頁（草稿）」：調嚴 Jest／ESLint 檔案數底線；同日稍早「場地頁資料來源區」：調嚴 Jest／ESLint 檔案數底線；同日稍早「場地頁合法性說明」：調嚴 Jest／ESLint 檔案數底線；同日稍早「鄉鎮市區地圖模式」：調嚴 Jest／ESLint 檔案數底線；同日稍早「管理模式驗收（權限與稽核）」：調嚴 SQL 底線；同日稍早「找攤位驗收」：調嚴 Jest／ESLint 檔案數底線；同日稍早「找攤位共用案例＋商品分類對齊資料庫」：調嚴 Jest／SQL／ESLint 檔案數底線；同日稍早「投稿說明頁」驗收：調嚴 Jest／ESLint 檔案數底線；同日稍早「我的＋關於」驗收：調嚴 Jest／ESLint 檔案數底線；同日稍早「收藏」驗收：調嚴 Jest 底線；同日稍早「場地詳情」驗收：調嚴 Jest／ESLint 檔案數底線；同日稍早「搜尋」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早的各次見下方「有數字的約束」的調嚴紀錄）；更早 2026-12-03（「CSV 匯入」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早「改位置」也是同樣兩段（另調嚴對比度）；同日稍早「下架」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／對比度／ESLint 檔案數底線；同日稍早「只改錯字（不算重新確認）」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早「修改基本資料、發佈／改回草稿」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早「待更新清單」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早「修改攤位費」App 部分推送時調嚴 Jest／ESLint 檔案數底線；同日稍早管理畫面的平台分流移到畫面元件後調嚴 Jest／ESLint 檔案數底線，網頁 JS 少 6.7%；同日稍早「仍正確」：資料庫先行時調嚴 SQL 底線，App 推送時調嚴 Jest／ESLint 檔案數底線；同日稍早招商、攤位費有電／有水／限制＋新增攤位費也是同樣兩段；更早場地清單、場地管理頁、新增營業時段整合後調嚴 Jest／SQL／ESLint 檔案數底線；更早一次是地圖標記整合後調嚴 Jest 底線、新增 ESLint 兩項底線）；建立於 2026-11-30（量測基準 commit 4ce13cc）。
> 機器可讀版本：`scripts/quality/floors.json`（數字必須與本檔一致）；守門程式：`scripts/quality/floor-guard.mjs`。
> 這是「什麼程度才算可以交付」的書面契約。任何人（含 AI 代理）**不得為了讓變更通過而放寬本檔**；
> 遇到紅燈請修程式，真的要放寬就走下面的「門檻調整紀錄」或「例外」流程，讓它在審查時被看見。

開工前先讀本檔；交付前跑 `npm run check` 與 `npm run quality:floors`。

## 底線（一律執行，不需要設定）

以下各條由 `floor-guard.mjs` 比對「這次變更」與 merge base 的差異來檢查（只看新增／刪除的行，不翻舊帳）。

- `floor.no-skip`：`src/`、`e2e/` 不得出現 `it.skip`、`it.only`、`describe.skip`、`describe.only`、`test.only`、`test.fixme`、`xit`、`fit` 等跳過或聚焦的測試（全庫掃描，不只看差異）。
- `floor.no-suppress`：不得新增 `@ts-ignore`、`@ts-nocheck`、`@ts-expect-error`、`eslint-disable`、`istanbul ignore` 等壓制註解。
- `floor.no-lint-off`：`eslint.config.*` 不得新增把規則設成 `off`／`warn`（或 0／1）的設定——那等於全專案一起壓制；要例外請用單行 `eslint-disable-next-line` 加理由（計入 `suppressions.max`），或走下方「例外」流程。
- `floor.no-stub`：程式碼不得新增 `TODO`／`FIXME`、空的 `catch {}`、`throw new Error('not implemented')` 這類未完成的工作。
- `floor.no-test-delete`：不得刪除測試檔（Jest、`supabase/tests/`、`e2e/`），也不得讓測試檔的斷言淨減少（改寫一行 `expect` 不算）。
- `floor.no-secret`：不得提交任何金鑰；CI 金鑰掃描只印檔名與命中行數，絕不印內容（公開 repo 的 log 人人看得到）。
- `floor.no-weaken`：本檔與 `floors.json` 的門檻不得調低、刪除或改寫成較寬鬆的說法，除非同一個變更在「門檻調整紀錄」新增一行有日期的理由。

## 有數字的約束（CI 會擋）

鍵名以 `.min` 結尾＝不得低於、`.max` 結尾＝不得高於。下表門檻數字就是 `floors.json` 的值。

| 鍵 | 項目 | 門檻 | 檢查方式 | 何時執行 | 為什麼是這個數字 |
|---|---|---|---|---|---|
| `jest.tests.min` | Jest 單元測試總數 | ≥ 3492 | `npm test -- --ci --json` 的結果交給 floor-guard | CI、`npm run quality:floors` | 量測當下的數量並守住（ratchet）：只准變多，刪測試要寫理由 |
| `jest.skipped.max` | Jest 被跳過或待辦（pending、todo）的測試 | ≤ 0 | 同上 | CI、本機 | 跳過的測試等於沒有測試 |
| `tests.skipOrOnly.max` | `src/`、`e2e/` 裡的 skip／only／fixme 寫法 | ≤ 0 | floor-guard 全庫掃描 | CI、本機 | 固定為零，不可調高；`only` 會讓其他測試默默不跑 |
| `contrast.tests.min` | 色票對比度測試（通過的案例數） | ≥ 154 | `src/lib/__tests__/contrast.test.ts` 的 Jest 結果 | CI、本機 | 量測後守住；WCAG AA 對比是外部標準，新增色票時一併加測試 |
| `sql.testFiles.min` | `supabase/tests/` 的 SQL 測試檔（不含模擬物件檔） | ≥ 40 | floor-guard 計數，並逐一確認 `floors.json` 列出的檔名都還在 | CI、本機 | 量測當下全部檔案；RLS、欄位權限、MFA 測試一個都不能少 |
| `sql.asserts.min` | SQL 測試裡的 `assert` 行數 | ≥ 2197 | floor-guard 計數 | CI、本機 | 量測後守住，防止測試檔還在但斷言被掏空 |
| `tsc.errors.max` | TypeScript 錯誤 | ≤ 0 | `npm run typecheck`（`tsc --noEmit`，tsconfig 必須 `strict`） | 每次改完、CI | CLAUDE.md 規定必須零錯誤；floor-guard 也檢查型別檢查設定沒被放寬 |
| `eslint.errors.max` | ESLint 錯誤（`eslint.config.js`＝Expo 官方 `eslint-config-expo`，檢查整個專案，產生的地圖資產、打包產物、技能庫、`supabase/` 除外） | ≤ 0 | `npm run lint`（`expo lint .`）；floor-guard 另跑 `eslint . --format json` 計數 | 每次改完、CI（app job 的 lint 步驟＋floor-guard） | Phase 0 第 7 項上線時量測為 0；錯誤代表 Hook 用錯、未定義變數這類真的會壞的問題，零容忍 |
| `eslint.files.min` | ESLint 實際檢查的檔案數 | ≥ 532 | floor-guard 計算 `eslint . --format json` 的結果筆數（＝repo 內所有該檢查的檔案；gitignore 的 `expo-env.d.ts` 不算，本機與 CI 數字才會一樣） | CI、本機 | 量測當下的數量並守住：防止把整個資料夾加進 ignores 讓 lint 變綠；合併或刪檔讓數字變少時寫理由 |
| `suppressions.max` | 壓制註解總數（`src/`、`e2e/`、`scripts/`，以及根目錄的 `app.config.ts`、`jest.setup.ts`、`playwright.config.ts`、`eslint.config.js`） | ≤ 1 | floor-guard 計數 | CI、本機 | 量測當下只有一處（地圖元件的 hooks 相依），只准變少 |
| `guardrails.errors.max` | 防禦準則審計「必修」 | ≤ 0 | guardrails 審計腳本（`npm run quality:guardrails`） | CI、本機 | 必修代表會外洩或當機，零容忍 |
| `web.jsBytes.max` | web 打包後 JS 合計位元組 | ≤ 3983704 | `expo export --platform web` 的輸出交給 floor-guard | CI、本機 | 量測值加一成五緩衝（計算見下方）；超過代表有人把大套件拉進網頁 |
| `web.mapsHits.max` | web 打包含 `react-native-maps` 的檔案數 | ≤ 0 | floor-guard 掃描打包結果（CI 另有獨立步驟） | CI、本機 | ADR-0001：原生地圖只能出現在 `*.native.tsx` |
| `deps.audit.high.max` | 正式相依套件 high 以上漏洞 | ≤ 0 | `npm audit --omit=dev --audit-level=high`（`npm run audit:deps`） | CI | 外部意見（GitHub Advisory Database）；moderate 以下的已知風險見 `docs/audits/DEPENDENCIES.md` |
| `secrets.hits.max` | CI 金鑰掃描命中 | ≤ 0 | `ci.yml` 兩道金鑰外洩檢查 | CI | 零容忍 |

最後兩列不在 `floors.json`（由 CI 步驟本身的結束碼把關），其餘各列由 `floor-guard.mjs` 比對。

2026-11-30 量測值：Jest 403 個測試（20 個檔案）、對比度 148 個案例、SQL 測試檔 13 個（另有 `00_supabase_stubs.sql`）、SQL `assert` 656 行、
tsc 0 錯誤、壓制註解 1 處、guardrails 必修 0、web JS 合計 3464090 bytes（gzip 後約 898 KB）。
web 預算 = 3464090 × 1.15 = 3983703.5，無條件進位為 3983704。

2026-12-01 調嚴：新增 `supabase/tests/25_normalize_shared.sql`（ADV-07，與前端共用的正規化測試字串），SQL 測試檔 14 個、SQL `assert` 689 行；該檔也加入 `floors.json` 的必要 SQL 測試清單。

2026-12-01 調嚴（匿名使用統計 ADR-0008＋攤位費保守估算 ADR-0010 整合後量測）：Jest 838 個測試（31 個檔案，全部通過、0 跳過）、對比度 148 個案例（不變）、
SQL 測試檔 16 個（新增 `65_fee_shared.sql`、`95_analytics.sql`，兩個都加入 `floors.json` 的必要 SQL 測試清單）、SQL `assert` 822 行、
tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3508183 bytes（18 個檔，比 2026-11-30 的 3464090 多 44093 bytes、約 1.3%；新增的是統計模組、`expo-crypto` 與攤位費顯示），
仍在預算 3983704 內，所以 **`web.jsBytes.max` 不調整**（調高上限＝放寬，量測值沒超過就沒有理由放寬）。
gzip 後 916152 bytes（Node zlib 預設壓縮等級量測；先前「約 898 KB」的量法沒有記錄，兩個數字不一定可以直接比）。

2026-12-01 調嚴（地圖標記與底部資訊卡＋ESLint 整合後量測）：Jest 1058 個測試（34 個檔案，全部通過、0 跳過；新增的是 `mapProjection` 192 個、`mapMarkers` 22 個，以及 ESLint 修正時抽出的收藏訊息取用 `noticeConsumer` 6 個）、
對比度 148 個案例（不變）、SQL 測試檔 16 個與 `assert` 822 行（不變）、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
ESLint 9.39.5＋eslint-config-expo 58.0.4（`expo lint` 在 SDK 58 會安裝的組合：eslint `^9.0.0`，eslint-config-expo 依 Expo 的相容表 `~58.0.4`）：
檢查 193 個檔案（等於 repo 內 git 追蹤＋這次新增的全部 JS／TS 檔扣掉 ignores）、0 錯誤、0 警告；上線時修掉的 10 個錯誤都是改程式，沒有新增任何停用註解。
web JS 合計 3585974 bytes（比上次 3508183 多 77791 bytes、約 2.2%；新增的是地圖標記、底部資訊卡與投影計算），仍在預算 3983704 內，`web.jsBytes.max` 不調整。

2026-12-03 調嚴（管理員登入、指定第一位管理員、新增場地＋管理首頁整合後量測）：Jest 1244 個測試（43 個檔案，全部通過、0 跳過）、對比度 148 個案例（不變）、
SQL 測試檔 19 個（新增 `85_grant_first_admin.sql`、`86_verify_remote_staff.sql`、`88_admin_dashboard_create_venue.sql`，三個都加入必要 SQL 測試清單）、SQL `assert` 941 行、
ESLint 檢查 238 個檔案、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變；新增場地的地圖元件原本多一處 `exhaustive-deps` 停用註解，被 floor-guard 擋下後改寫程式移除）、guardrails 必修 0／建議修 0。
web JS 合計 3677286 bytes（比上次 3585974 多 91312 bytes、約 2.5%；管理畫面只在手機版顯示，但 Expo Router 仍會把路由打包成網頁的 chunk），仍在預算 3983704 內，`web.jsBytes.max` 不調整。

2026-12-03 調嚴（場地清單、場地管理頁、新增營業時段整合後量測）：Jest 1358 個測試（45 個檔案，全部通過、0 跳過；新增 `sessionInput` 與 `adminVenueList` 兩個檔案）、對比度 148 個案例（不變）、
SQL 測試檔 20 個（新增 `89_admin_venue_list_add_session.sql`，加入必要 SQL 測試清單）、SQL `assert` 1051 行、
ESLint 檢查 257 個檔案、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3736474 bytes（比上次 3677286 多 59188 bytes、約 1.6%；同樣是只在手機版顯示的管理畫面被 Expo Router 打包進網頁 chunk——`_ctx.web.js` 的路由比對也會收 `*.native.tsx`，網頁版執行時仍只掛導回首頁的 `*.tsx`），仍在預算 3983704 內，`web.jsBytes.max` 不調整。

2026-12-03 調嚴（攤位費有電／有水／限制、新增攤位費 RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 22 個（新增 `61_fee_plan_power_water.sql`、`87_admin_add_fee_plan.sql`，兩個都加入必要 SQL 測試清單；`42_column_privacy.sql` 的 App 欄位清單同步加三欄）、SQL `assert` 1175 行；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1502 個測試（48 個檔案，全部通過、0 跳過；新增 `feeInput`、`adminFeePlans`、`halfWidth` 三個檔案）、對比度 148 個案例（不變）、ESLint 檢查 270 個檔案、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3785136 bytes（比上次 3736474 多 48662 bytes、約 1.3%；新增攤位費畫面同樣被打包進網頁 chunk，網頁版執行時只掛導回首頁的 `*.tsx`），仍在預算 3983704 內，`web.jsBytes.max` 不調整。

2026-12-03 調嚴（招商：新增與更新招商資訊 RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 23 個（新增 `84_admin_recruitments.sql`，加入必要 SQL 測試清單；`42_column_privacy.sql` 的 App 欄位清單同步加招商的 `version`）、SQL `assert` 1247 行；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1568 個測試（51 個檔案，全部通過、0 跳過；新增 `dateInput`、`recruitmentInput`、`adminRecruitments` 三個檔案）、對比度 148 個案例（不變）、ESLint 檢查 284 個檔案、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3838743 bytes（比上次 3785136 多 53607 bytes、約 1.4%；招商表單同樣被打包進網頁 chunk，網頁版執行時只掛導回首頁的 `*.tsx`），仍在預算 3983704 內，`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「仍正確」RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 24 個（新增 `83_admin_confirm_fact.sql`，加入必要 SQL 測試清單）、SQL `assert` 1287 行；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1606 個測試（52 個檔案，全部通過、0 跳過；新增 `confirmFacts` 一個檔案，版本號的對應、`adminApi`、`adminError` 的測試加在原檔案）、對比度 148 個案例（不變）、ESLint 檢查 291 個檔案、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3870818 bytes（比上次 3838743 多 32075 bytes、約 0.8%；確認畫面同樣被打包進網頁 chunk，網頁版執行時只掛導回首頁的 `*.tsx`），仍在預算 3983704 內（已用約 97%），`web.jsBytes.max` 不調整。下一個管理畫面大概就會超過：要先讓網頁版不打包 `*.native.tsx` 的管理畫面，不是調高預算（見 `docs/ROADMAP.md` 第五批的已知問題）。

2026-12-03 調嚴（管理畫面的平台分流移到畫面元件，ADR-0003 修訂紀錄）：Jest 1615 個測試（52 個檔案，全部通過、0 跳過；`webAdminGuard` 改成逐一檢查每個管理畫面的網頁版只導回首頁，並擋下 `src/app` 底下的平台專用路由檔）、對比度 148 個案例（不變）、ESLint 檢查 300 個檔案（多 9 個：8 個管理畫面的網頁版＋導回首頁元件）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3612345 bytes（比上次 3870818 少 258473 bytes、約 6.7%；管理畫面與它們共用的管理程式不再進網頁版，網頁一打開就載入的 `__common` 少約 99 KB），用到預算約 91%；`web.jsBytes.max` 不調整（預算是留給功能成長的空間）。

2026-12-03 調嚴（「修改攤位費」RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 25 個（新增 `82_admin_replace_fee_plan.sql`，加入必要 SQL 測試清單）、SQL `assert` 1346 行（測試 87 一行都沒改，抽出共用檢查後原樣通過）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1677 個測試（53 個檔案，全部通過、0 跳過；新增 `feeReplace` 一個檔案，公開頁的方案篩選 `publicFeePlans`、管理頁的期間與徽章、`adminApi`、`adminError` 的測試加在原檔案）、對比度 148 個案例（不變）、ESLint 檢查 307 個檔案（多 7 個：修改畫面與它的網頁版、路由檔、兩個元件、`feeReplace` 與它的測試）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3614088 bytes（比上次 3612345 多 1743 bytes；修改畫面不進網頁版，增加的是公開場地頁只顯示現行與未來方案的程式），用到預算約 91%；`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「待更新清單」RPC，管理首頁的待更新數改數同一份；資料庫先行，App 部分部署後再推）：SQL 測試檔 26 個（新增 `81_admin_stale_facts.sql`，加入必要 SQL 測試清單）、SQL `assert` 1402 行（`83`、`88` 裡跟待更新數有關的斷言一行都沒改、原樣通過；新舊定義只差在 31–89 天的時段與已截止的舊招商，由 81 驗）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1734 個測試（54 個檔案，全部通過、0 跳過；新增 `adminStaleFacts` 一個檔案，`adminApi`、`webAdminGuard` 的測試加在原檔案）、對比度 148 個案例（不變）、ESLint 檢查 313 個檔案（多 6 個：待更新清單畫面與它的網頁版、路由檔、列元件、`adminStaleFacts` 與它的測試）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3614699 bytes（比上次 3614088 多 611 bytes；待更新清單畫面不進網頁版，網頁版打包裡找不到 `admin_stale_facts` 與「待更新清單」），用到預算約 91%；`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「修改／結束營業時段」RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 27 個（新增 `91_admin_replace_session.sql`，加入必要 SQL 測試清單）、SQL `assert` 1484 行（`89` 裡 `admin_add_session` 的斷言一行都沒改、原樣通過：時段檢查抽成共用函式後行為不變）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1822 個測試（56 個檔案，全部通過、0 跳過；新增 `sessionReplace`、`adminSessions` 兩個檔案，公開頁的時段篩選 `publicSessions`、`firstOfNextMonth`／`lastOfMonth`、`adminApi`、`adminError`、`webAdminGuard` 的測試加在原檔案；`periodsOverlap` 搬到 `datetime.ts`，測試留在 `feeReplace.test.ts`——floor-guard 逐檔計算斷言，搬檔會被當成刪除，不為搬家開例外）、對比度 148 個案例（不變）、ESLint 檢查 322 個檔案（多 9 個：修改畫面與它的網頁版、路由檔、`ReplaceSessionModeCard`、`SessionContentCards`、`sessionReplace`、`adminSessions` 與兩個測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3617263 bytes（比上次 3614699 多 2564 bytes；修改畫面不進網頁版，網頁版打包裡找不到 `admin_replace_session`；增加的是公開場地頁只列現行與未來時段的程式），用到預算約 91%；`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「修改基本資料」與「發佈／改回草稿」RPC；資料庫先行，App 部分部署後再推）：SQL 測試檔 28 個（新增 `92_admin_update_venue.sql`，加入必要 SQL 測試清單）、SQL `assert` 1556 行；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1901 個測試（57 個檔案，全部通過、0 跳過；新增 `adminVenueEdit` 一個檔案，`adminApi`、`adminError`、`webAdminGuard`、`adminDashboard` 的測試加在原檔案）、對比度 148 個案例（不變）、ESLint 檢查 331 個檔案（多 9 個：修改畫面與它的網頁版、路由檔、`EditVenueFormView`、`UpdatedVenueCard`、`VenueStatusCard`、`venueOptions`、`adminVenueEdit` 與它的測試）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。
web JS 合計 3620719 bytes（比上次 3617263 多 3456 bytes；修改畫面與公開狀態卡片不進網頁版，網頁版打包裡找不到 `admin_update_venue`、`admin_set_venue_status`；增加的是公開場地頁的「社群專頁」按鈕、它的圖示與示意場地的社群網址），用到預算約 91%；`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「只改錯字（不算重新確認）」RPC `admin_fix_venue_typo`；資料庫先行，App 部分部署後再推）：SQL 測試檔 29 個（新增 `93_admin_fix_venue_typo.sql`，加入必要 SQL 測試清單）、SQL `assert` 1590 行（`92` 一行都沒改、原樣通過：`admin_update_venue` 沒有動）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 1941 個測試（57 個檔案，全部通過、0 跳過；只改錯字的測試加在 `adminVenueEdit`、`adminApi` 原檔案，`adminVenueEdit` 原有的 64 個一個都沒改）、ESLint 檢查 333 個檔案（多 2 個：`VenueEditModeCard`、`TypoFixCard`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。web JS 合計 3620719 bytes（與上次相同：修改畫面不進網頁版，網頁版打包裡找不到 `admin_fix_venue_typo`），`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「下架」RPC `admin_set_venue_operating_status`、`admin_delete_venue`；資料庫先行，App 部分部署後再推）：SQL 測試檔 30 個（新增 `94_admin_venue_takedown.sql`，加入必要 SQL 測試清單）、SQL `assert` 1640 行（既有測試一行都沒改）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2022 個測試（59 個檔案，全部通過、0 跳過；新增 `adminTakedown`、`venueStatus` 兩個檔案，`adminError`、`adminVenueEdit`、Mock 與 Supabase 資料層的測試加在原檔案）、對比度 151 個案例（多 3 個：場地頁與收藏的營業狀態徽章色票 `VENUE_AVAILABILITY`）、ESLint 檢查 346 個檔案（多 13 個：下架畫面與它的網頁版、路由檔、`TakedownFormView`、`TakedownDoneCard`、`VenueClosureBanner`、`VenueAvailabilityBadge`、`useFavoriteStatuses`、`adminTakedown`、`venueStatus` 與兩個測試檔、`e2e/venue-closure.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0。web JS 合計 3635245 bytes（多 14526 bytes：公開場地頁的暫停營業／已歇業橫幅與徽章、收藏的狀態查詢；下架畫面不進網頁版，網頁版打包裡找不到 `admin_set_venue_operating_status`、`admin_delete_venue`），`web.jsBytes.max` 不調整。

2026-12-03 調嚴（「改位置」RPC `admin_update_venue_location`、`admin_accept_venue_location`；資料庫先行，App 部分部署後再推）：SQL 測試檔 31 個（新增 `96_admin_venue_location.sql`，加入必要 SQL 測試清單）、SQL `assert` 1691 行（既有測試一行都沒改）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2107 個測試（60 個檔案，全部通過、0 跳過；新增 `adminVenueLocation`（74 個），`adminApi`、`adminError`、`adminDashboard`、Supabase 資料層的測試加在原檔案；`adminDashboard` 改了「位置要確認」提醒的預期文字（提醒從「請 Claude 處理」改成指到 App 裡的按鈕），其他既有測試一個都沒改）、ESLint 檢查 354 個檔案（多 8 個：改位置畫面與它的網頁版、路由檔、`LocationFormView`、`LocationDoneCard`、`VenueLocationCard`、`adminVenueLocation` 與它的測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：新的畫面沒有新的色票）。SQL 測試 `42_column_privacy.sql` 的 App 欄位清單加上 `needs_review`（只加不減）。web JS 合計 3635928 bytes（多 683 bytes：新路由 `/manage/[id]/location`（網頁版只是導回首頁）與示意資料多一個欄位；改位置畫面不進網頁版，網頁版打包裡找不到 `admin_update_venue_location`、`admin_accept_venue_location`、「儲存新位置」），`web.jsBytes.max` 不調整。

2026-12-03 調嚴（App 內 CSV 匯入 RPC `admin_start_import`、`admin_list_import_batches`、`admin_cancel_import_batch`，`admin_apply_import_batch` 換成新版；資料庫先行，App 部分部署後再推）：SQL 測試檔 32 個（新增 `97_admin_import_app.sql`，加入必要 SQL 測試清單）、SQL `assert` 1756 行（既有測試一行都沒改）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-03 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2295 個測試（65 個檔案，全部通過、0 跳過；新增 `csvFile`、`csvParse`、`importVenueCsv`、`adminImport`、`csvFiles`（選檔與分享，模擬 `expo-file-system`）五個檔案，`adminApi`、`adminError`、`geo` 的測試加在原檔案；既有測試一個都沒改）、ESLint 檢查 383 個檔案（多 29 個：匯入畫面與它的網頁版、路由檔、`src/components/admin/Import*`、`src/features/admin/import/`、`useAdminImport`、`src/services/files/`、四個純函式檔與測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：新的畫面沒有新的色票）。web JS 合計 3636775 bytes（多 847 bytes：新路由 `/manage/import`（網頁版只是導回首頁）；匯入畫面不進網頁版，網頁版打包裡找不到 `expo-file-system`、`expo-keep-awake`、`pickFileAsync`），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（App 內 CSV 匯出 RPC `admin_export_venues`、`admin_export_sessions`、`admin_export_fee_plans`；資料庫先行，App 部分部署後再推）：SQL 測試檔 33 個（新增 `98_admin_export.sql`，加入必要 SQL 測試清單）、SQL `assert` 1857 行（既有測試一行都沒改）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-04 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2394 個測試（66 個檔案，全部通過、0 跳過；新增 `adminExport` 一個檔案，`csvParse`（匯入時拿掉防公式的 `'`）、`adminApi`（匯出 RPC）、`csvFiles`（一頁一頁寫檔與分享）的測試加在原檔案；既有測試的斷言一行都沒改，`csvFiles` 的模擬 `write` 改成也記下 `append`）、ESLint 檢查 391 個檔案（多 8 個：匯出畫面與它的網頁版、路由檔、`ExportKindCard`、`ExportGuideCard`、`useAdminExport`、`adminExport` 與它的測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）。web JS 合計 3638945 bytes（多 2170 bytes：新路由 `/manage/export`（網頁版只是導回首頁）；匯出畫面不進網頁版，網頁版打包裡找不到 `admin_export_*`、`expo-file-system`、`expo-keep-awake`），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（CSV 匯入營業時段、攤位費：`admin_apply_import_batch` 的時段／攤位費分支改走表單同一套、新增 `private.import_resolve_venue`；資料庫先行，App 部分部署後再推）：SQL 測試檔 34 個（新增 `99_admin_import_sessions_fees.sql`，加入必要 SQL 測試清單）、SQL `assert` 1979 行（`61_fee_plan_power_water.sql` 的匯入段落依新規則改寫，assert 從 75 行變 80 行；`70_import.sql` 拿掉一個不再支援的鍵，assert 行數不變；其他測試一行都沒改）；Jest、ESLint 底線等 App 部分推送時再調。

2026-12-04 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2612 個測試（70 個檔案，全部通過、0 跳過；新增 `recurrenceText`、`importSessionCsv`、`importFeeCsv`、`importKinds` 四個檔案，`adminImport`（三種資料的說法、攤位費每次 50 個方案、列號補回、停止按鈕的單位）、`adminApi`（套用列數夾在 1–200）的測試加在原檔案；既有測試的斷言沒有拿掉或放寬：`adminImport` 因為 `newImportRun`、`cancelResultText` 多了資料類型參數、`IMPORT_APPLY_ROWS` 換成 `IMPORT_BATCH_ROWS.venues`，同樣的預期值照原樣改寫，`importVenueCsv` 只改匯入來源（共用常數搬到 `importCsvShared`），`adminExport` 只改一個測試名稱）、ESLint 檢查 400 個檔案（多 9 個：`recurrenceText`、`importSessionCsv`、`importFeeCsv`、`importCsvShared`、`importKinds` 與四個測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0；web bundle JS 3,638,945 bytes（預算不變）。
2026-12-04 調嚴（「我的 → 本機資料」清除快取、清除收藏）：Jest 2637 個測試（72 個檔案，全部通過、0 跳過；新增 `localData`、`clearCache` 兩個檔案，收藏 store 的 `clear()` 回傳值測試加在 `favorites.store.test.ts`（原本的「清空失敗 → 全部放回」改成同時檢查回傳 false／true，斷言只有變多）、`icons` 多一個 `chevron-up`）、ESLint 檢查 408 個檔案（多 8 個：`localData`、`useClearLocalData`、`ConfirmActionRow`、`LocalDataCard`、兩個測試檔、`e2e/local-data.spec.ts`、`e2e/pages/ProfilePage.ts`；`AnalyticsSettingsCard.tsx` 改名為 `AnalyticsSettings.tsx` 不影響數量）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0；web bundle JS 3,648,914 bytes（預算不變）。

2026-12-04 調嚴（場地電話：`private.parse_contact_phone`、trigger `t15_contact_phone`，`admin_create_venue`／`admin_update_venue`／`admin_fix_venue_typo`／`private.import_clean_venue`／`admin_export_venues` 換成新版；資料庫先行的 commit 漏了把新測試列入清單，App 部分一起補上）：SQL 測試檔 35 個（新增 `66_contact_phone.sql`，加入必要 SQL 測試清單）、SQL `assert` 2028 行（多的 49 行都在 66；42／93／97／98 只改預期的回傳欄位與訊息，assert 行數不變）。

2026-12-04 調嚴（同上，App 部分在正式資料庫套用 migration 後推送）：Jest 2768 個測試（74 個檔案，全部通過、0 跳過；新增 `contactPhone`（資料庫先行時加入，98 個，讀前後端共用的 83 組案例）與 `contactPhoneAdmin`（管理畫面用的提示、比較用的寫法、管理頁那一行，7 個）兩個檔案，`adminVenue`、`adminVenueEdit`、`importVenueCsv`、`adminExport`、`confirmFacts`、`adminApi`、Mock 與 Supabase 資料層的測試加在原檔案；既有測試的斷言沒有拿掉或放寬：場地 CSV 多一欄「電話」，匯入匯出的欄位位置與範本的預期照新的欄位改寫）、ESLint 檢查 415 個檔案（多 7 個：`contactPhone`、`contactPhoneAdmin` 與兩個測試檔、`scripts/db/gen-phone-cases.mjs`、`ContactPhoneButton`、`ContactPhoneField`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）；e2e 142 個（多 2 個：打電話，兩種寬度）。web JS 合計 3,655,344 bytes（多 6,418 bytes：場地頁的「打電話」按鈕、電話解析與錯誤訊息、示意場地的電話；管理表單的電話欄與管理畫面用的提示文字（`contactPhoneAdmin`，拆出來之前會跟著場地頁多帶 1,325 bytes）不進網頁版，網頁版打包裡找不到「會存成」「管理或主辦單位的電話（選填）」），`web.jsBytes.max` 不調整。更正上一筆：推送前最後一次量測是 3,648,926 bytes（寫成的 3,648,914 是較早一次的量測）。

2026-12-04 調嚴（場地頁底部固定行動列：導航｜電話｜報名／官網／社群｜收藏；「回報錯誤」移到頁面最下面、按了在按鈕下方說明）：Jest 2802 個測試（75 個檔案，全部通過、0 跳過；新增 `venueActions` 一個檔案（33 個：哪些按鈕、招商截止與報名期間的台灣時間邊界、暫停營業／已歇業、只開 https://、電話的無障礙名稱），`presentation` 多 1 個（行動列上方的讀取失敗說明與收藏按鈕同一句）；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 421 個檔案（多 6 個：`venueActions` 與它的測試檔、`VenueActionBar`、`actionBarStyles`、`ReportErrorButton`、`e2e/venue-action-bar.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；e2e 154 個（多 12 個：行動列 5 個＋行動列的統計 1 個，兩種寬度）。刻意把行動列改成疊在內容上面（position: absolute）重打包，「最後的回報錯誤在行動列上方」那一項會失敗，證明這項檢查有效。web JS 合計 3,661,890 bytes（多 6,546 bytes：行動列、按鈕取捨規則、回報說明），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（畫面上的時間會自己更新：共用時鐘 `useClock` 取代畫面裡的 `new Date()`，ADR-0015）：Jest 2837 個測試（77 個檔案，全部通過、0 跳過；新增 `clock`（14 個：整分鐘、台灣換日、計時器早到、回到前景、取消訂閱）與 `renderClock`（21 個：9 個抓得到＋10 個不誤抓的對照組，再掃整個 `src`）兩個檔案；`src/lib` 的 `now` 預設值拿掉後，`filters`、`recruitment`、`adminTakedown`、`feeInput`、`feeReplace`、`recruitmentInput`、`sessionReplace` 的測試只補上明確的時間參數，預期值一個都沒改）、ESLint 檢查 426 個檔案（多 5 個：`clock`、`useClock` 與兩個測試檔、`e2e/live-clock.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變）；e2e 158 個（多 4 個：場地頁跨過招商截止、找攤位隔天回到前景，兩種寬度）。刻意在畫面裡加回 `new Date()`，`renderClock` 會失敗並指出檔案與行號；刻意拿掉時鐘的通知重打包，兩個 e2e 都會失敗，證明這兩項檢查有效。web JS 合計 3,665,686 bytes（多 3,796 bytes：共用時鐘與各畫面改傳時間），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（離線橫幅：expo-network 接 TanStack 的 `onlineManager`，查詢與寫入改 `networkMode: 'always'`、離線不重試，每個 `Screen` 一條網路橫幅，ADR-0016）：Jest 2899 個測試（80 個檔案，全部通過、0 跳過；新增 `connectivity`（17 個）、`networkBanner`（30 個）、`network`（4 個，模擬 `expo-network`）三個檔案，`queryClient` 多 5 個（離線不重試、離線查詢照送一次立刻失敗、恢復連線重抓失敗過的查詢、寫入不排隊）、Mock 資料層多 5 個（離線時 9 個讀取方法回連不上伺服器、營業狀態回「查不到」、恢復、離線中取消）、`icons` 多一個 `wifi-off`；既有測試的斷言沒有拿掉或放寬：`queryClient` 原本檢查預設 `retry` 就是 `shouldRetry`，現在預設值換成包一層的 `retryQuery`，斷言改成 `toBe(retryQuery)`，另加一個測試逐一比對有網路時 `retryQuery` 與 `shouldRetry` 在 5 種錯誤 × 4 次的結果完全相同）、ESLint 檢查 436 個檔案（多 10 個：`connectivity`、`networkBanner`、`src/services/network/index.ts`、`useIsOnline`、`NetworkBanner` 與三個測試檔、`e2e/offline.spec.ts`、`e2e/pages/NetworkBanner.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：橫幅沿用 `warningBg`／`warningText`）；e2e 168 個（多 10 個：離線 5 個，兩種寬度；重跑 4 輪 40 個全過）。web JS 合計 3,679,616 bytes（多 13,930 bytes：expo-network 網頁版、連線狀態、橫幅與各畫面的離線說明），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（示意資料橫幅＋「App 外殼收尾」驗收：示意資料模式每頁最上方常駐「目前顯示示意資料，並非真實場地資訊」，拿掉重複的模式徽章與示意說明；e2e 新增深淺色全頁文字對比度掃描）：ESLint 檢查 440 個檔案（多 4 個：`DemoModeBanner`、`e2e/demo-banner.spec.ts`、`e2e/pages/DemoBanner.ts`、`e2e/support/routes.ts`（版面與深淺色檢查共用的主要頁面清單，從 `layout.spec.ts` 搬出來，內容沒改））、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；Jest 2899 個（不變：這次沒有新的純函式，顯示與否只看資料模式）；對比度 151 個案例（不變：沿用 `demo` 色票）；e2e 186 個（多 18 個：示意資料橫幅 6 個＋深淺色全頁文字對比度 2 個＋檢查器對照組 1 個，兩種寬度；`journey.spec.ts` 的「示意資料模式」檢查從首頁徽章改看橫幅，徽章已拿掉，檢查的事情沒變：看不到代表打包設定錯了）。web JS 合計 3,680,686 bytes（多 1,070 bytes），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（縣市頁＋鄉鎮市區頁驗收：0 筆的區收合成一列、「在臺中市找攤位」按鈕、重新整理失敗時件數不消失（ADR-0016）；「其他」分類磚以不重複場地計數的 SQL 測試補進必要清單）：Jest 2913 個測試（81 個檔案，全部通過、0 跳過；新增 `countyDistricts` 一個檔案（7 個：依件數排序、同數依代碼、每一區剛好出現一次、件數未知時全部列出、0／負數／NaN 當成沒有資料、不改輸入、收合列與空白列的文字），Mock 資料層多 2 個（中區「其他」以不重複場地計數；每一區、每個磚的數字＝點磚後的清單筆數），「其他」磚改用 `other_venue_count` 時 `mapMarkers`、Supabase 資料層多 5 個；既有測試的斷言沒有拿掉或放寬）、SQL 測試檔 36 個（`67_district_tile_counts.sql` 隨資料庫先行的 commit 加入，但漏列必要清單，這次補上）、SQL `assert` 2047 行（多的 19 行都在 67）、ESLint 檢查 444 個檔案（多 4 個：`countyDistricts` 與它的測試檔、`CountyDistrictList`、`e2e/county-districts.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；e2e 198 個（多 12 個：縣市頁與鄉鎮市區頁 5 個、離線時縣市頁的件數與收合不變 1 個，兩種寬度；`journey.spec.ts` 的縣市頁檢查改成先確認 0 筆的區收合著、展開後一樣是 29 區，檢查的事情沒變；`offline.spec.ts` 的鄉鎮市區頁離線測試多檢查重試後磚上的件數不變，只有變嚴）。示意資料的中區綠川文創市集多一個「日間市場」時段（週五白天），讓「同一場地有兩種其他類時段」有實際資料可驗；刻意不用「其他」時段，首頁「沒有任何縣市有『其他』」的測試才驗得到標記消失。刻意把「其他」磚改回四種時段相加重打包，鄉鎮市區頁的 e2e 會失敗（中區磚上 2、清單 1），Mock 的兩個新測試也會失敗；刻意改回用 `isSuccess` 判斷件數，兩個離線 e2e 都會失敗，證明這些檢查有效。web JS 合計 3,683,200 bytes（多 2,514 bytes：收合清單元件、找攤位按鈕、示意資料多一個時段），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（首頁地圖驗收：名稱點到哪個字都進那個縣市／區、本島小縣市放大點擊區改成螢幕直徑 ≥ 44pt 且離誰的代表點近就算誰、代表點改用「離邊界最遠的內部點」重新產生地圖資產、首頁地圖補上出處、件數查不到時不說「目前沒有收錄」、非試點 chip 顯示「建置中」、試點 chip 不再是「已選取」）：Jest 3007 個測試（85 個檔案，全部通過、0 跳過；新增 `mapHitAreas`（點擊範圍的純函式，含 1,500 個以上隨機點的性質測試）、`taiwanMapGeometry`（用真的地圖資產在 320／390 寬量小縣市點擊區與名稱框）、`mapAssets`（每個縣市與鄉鎮市區的代表點只落在自己身上）、`homeMap`（說明文字、件數是否已知、chip 的樣子）四個檔案；既有測試一行都沒改）、ESLint 檢查 453 個檔案（多 9 個：上面四個純函式檔與它們的測試檔、`MapAttribution`、`e2e/home-map.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；e2e 220 個（多 22 個：首頁地圖 11 個，兩種寬度；重跑 3 輪全過；`county-nonpilot.spec.ts` 的 chip 文字從「屏東縣」改成「屏東縣建置中」，「不顯示件數」的檢查沒變）。e2e 的靜態伺服器 `e2e/serve.mjs` 改成檔名含內容雜湊的檔案可以快取（其他維持 no-store）：以前斷網後重新打開的頁面要重抓返回鍵圖示而出現 console 錯誤，測到的是測試伺服器的設定，不是 App 的行為（手機 App 的圖檔打包在 App 裡、GitHub Pages 也會快取）。刻意拿掉名稱點擊範圍、小縣市放大點擊區、首頁出處、「場地數未取得」說明、減少動態效果的判斷，或換回舊的代表點資產，各自重打包後首頁地圖 e2e 都會失敗（例：台北的字落到新北市、東勢區的字落到石岡區、嘉義市周圍落到嘉義縣、點嘉義市進嘉義縣），證明這些檢查有效。web JS 合計 3,687,207 bytes（多 4,007 bytes：點擊範圍的計算、出處元件、chip 的小字），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（只搜場地的 `search_venues`；資料庫先行，App 部分部署後再推）：SQL 測試檔 37 個（新增 `21_search_venues.sql`，加入必要 SQL 測試清單）、SQL `assert` 2081 行（`20_functions_search.sql` 裡 `search_places` 的斷言一行都沒改、原樣通過：`search_places` 沒動）；故意改壞 `search_venues` 的 12 種寫法（不篩 published、不篩已刪除、排序不看 rank、上限與預設筆數、不擋超長字、別名、is_demo、副標題、% 跳脫、縣市篩選、SECURITY DEFINER）都被測試抓到。Jest、ESLint 底線等 App 部分推送時再調。

2026-12-04 調嚴（同上，App 部分在正式資料庫套用 migration 後推送：搜尋頁的場地改用 `search_venues`、每組先 5 筆＋「顯示全部 N 個…」、三組都確定沒有結果才說「找不到「關鍵字」」；e2e 新增資料層呼叫紀錄）：Jest 3038 個測試（87 個檔案，全部通過、0 跳過；新增 `resultGroups`（8 個）與 `requestLog`（10 個：只在示意資料模式而且測試有掛上紀錄時才包一層，連 Supabase 的版本不包）兩個檔案，`searchQuery` 多 4 個（找不到的標題只顯示前 20 字）、`localPlaces` 多 3 個（台中的各種寫法都排第一、東區標縣市、`limit` 給 Infinity 回傳全部）、Supabase 資料層多 2 個、`supabaseMappers` 多 3 個、Mock 資料層多 1 個；既有測試的斷言沒有拿掉或放寬：Supabase 資料層原本的搜尋測試改寫成呼叫 `search_venues`——以前向 `search_places` 多要到 50 筆再挑出場地，現在 `limit` 直接交給資料庫（另一個測試逐一檢查 40／1000／0／7.9 → 40／50／1／7），回傳結果從只比 id 改成整列比對，只有變嚴）、ESLint 檢查 461 個檔案（多 8 個：`resultGroups`、`SearchResultGroup`、`SearchNotFound`、`requestLog` 與兩個測試檔、`e2e/support/requestLog.ts`、`e2e/map-mode.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；e2e 252 個（多 32 個：搜尋多 13 個（原本「台中」「臺中」點進縣市頁的 2 個保留在新的 5 種寫法裡）、清單／地圖切換 2 個、離線搜尋 1 個，兩種寬度；`venue-closure.spec.ts` 等查詢回來的字從「找不到結果」改成「找不到「清水港區」」，`offline.spec.ts` 改成檢查離線時不出現任何「找不到「…」」，檢查的事情沒變）。刻意改壞重打包：搜尋不等 350ms、本機結果改回上限 40（按鈕會寫「顯示全部 80 個」，實際有 170 個）、切換清單／地圖時重查（A 組），快速輸入、「顯示全部 N 個」的 N、兩個清單／地圖切換測試都會失敗；空字串也送出、搜尋結果寫進手機（B 組），快速輸入、只有空白、超過 100 字、搜尋字不存進手機四個測試都會失敗，證明這些檢查有效。「換關鍵字查詢中不先說找不到」是驗收時發現的問題，新測試先在修正前的打包上失敗（畫面停在「找不到「夜市」」），修正後連跑 4 輪全過。web JS 合計 3,691,187 bytes（多 3,980 bytes：搜尋結果分組與「顯示全部」、找不到的空狀態、`search_venues` 的對應；e2e 的呼叫紀錄只在測試掛上時才啟用），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（場地詳情驗收：e2e 補齊 APP_SPEC §4.4 的 12 項；驗收時發現 App 從背景回來不會重新讀取資料，找攤位清單的卡片停在「招商中」、點進去卻是「已截止」，改成回到前景時重抓超過 5 分鐘的資料，ADR-0006 §3 修訂）：Jest 3040 個測試（87 個檔案，全部通過、0 跳過；`queryClient` 多 2 個（放超過 5 分鐘的資料回到前景重抓一次、5 分鐘內不重抓）；`feeShared` 每個方案多檢查一定附「怎麼算的」說明（加在原本的測試裡，數量不變）；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 463 個檔案（多 2 個：`e2e/venue-detail.spec.ts`、`e2e/support/appLifecycle.ts`（切到背景／回到前景、飛航模式下重新開 App；切背景的寫法從 `live-clock.spec.ts` 搬出來共用，只多了事件冒泡，真的瀏覽器送的事件本來就會冒泡））、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）；e2e 274 個（多 22 個：場地詳情 11 個，兩種寬度）。刻意改壞重打包：官網／社群／報名不擋非 https://、營業時間改用手機時區、沒有招商時不放免責（A 組），https、美國時區跨午夜、免責三個測試都會失敗，其餘 8 個照過；只讓報名、或只讓社群不擋非 https://，https 測試都在對應的那一行失敗；場地頁不存進手機（B 組），https 與飛航模式兩個測試都會失敗，證明這些檢查有效。「回到前景重抓」的 e2e 先在修正前的打包上重現問題（卡片一直是「招商中」），修正後通過；設定改回 false 時新的 Jest 測試也會失敗。web JS 合計 3,691,187 bytes（不變：只把一個設定值從 false 改成 true），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（收藏驗收：e2e 補齊 APP_SPEC §4.7 的 4 項；驗收時發現三個問題並修正：①收藏分頁掛在背景時，在場地頁按收藏會立刻去伺服器查最新狀態，違反「收藏不發任何網路請求」，改成收藏分頁在前景才查；②收藏分頁頂部說明與空狀態的文字、按鈕和規格不一樣（頂部寫「登入功能推出後可同步」、空狀態沒有「去找攤位」），改成規格的文字；③收藏的彈跳和 DESIGN §7 第 4 項不一樣（取消收藏也跳、110ms、damping 8、觸覺用 Medium），改成只有加入收藏才跳、1→1.25（120ms）再 spring 回 1（damping 12、stiffness 220）、觸覺 success，「減少動態效果」時不跳，動畫另外帶 `ReduceMotion.System` 雙重保險）：Jest 3044 個測試（87 個檔案，全部通過、0 跳過；`favorites/presentation` 多 4 個（加入收藏彈跳＋success、減少動態效果不跳、沒加進去（已達上限）不跳＋輕觸、彈跳參數＝DESIGN §7）；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 463 個檔案（不變：沒有新檔案）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）；e2e 282 個（多 8 個：收藏多 4 個，兩種寬度）。刻意改壞重打包：拿掉「收藏分頁在前景才查」（第 1 組），「收藏不發請求」的 e2e 在加入收藏後抓到多出來的 `venueStatuses` 呼叫而失敗；彈跳改回舊參數（第 2 組），Jest 1 個、e2e 對照組（峰值應在 1.2–1.3）都會失敗；只讓我們的判斷忽略「減少動態效果」（第 3 組），Jest 會失敗、e2e 仍過（Reanimated 的 `ReduceMotion.System` 擋下來了，證明雙重保險有效）；再把動畫改成 `ReduceMotion.Never`（第 4 組），減少動態效果的 e2e 量到峰值 1.25 而失敗，證明 e2e 量得到彈跳。web JS 合計 3,691,868 bytes（多 681 bytes），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（我的＋關於驗收：APP_SPEC §4.9；驗收時發現四個問題並修正：①資料模式沒有規格寫的「最後成功更新時間」，補上——取這支手機快取裡最新一份公開資料的時間（管理員查詢不算），從手機讀回的快取保留當初的時間，清除快取後是「還沒有讀過場地資料」；②「關於」頁少了「排序與贊助政策」與版本號，補上，政策寫的是 P1 實際的排序方式（APP_SPEC §6.7 原本寫「只有距離或名稱」，和縣市頁、搜尋的排序不一致，一併更正）；③「我的」的「管理模式」那一列對不是管理員的工作人員也會顯示，說明還寫「管理功能下一階段開放」，改成只給管理員、說明改成現在實際有的功能；④管理畫面「要不要顯示」的判斷散在 `AdminGate` 與 `AdminHome` 兩處、沒有測試，抽成純函式 `adminAccess`／`rolesAccess` 共用）：Jest 3096 個測試（92 個檔案，全部通過、0 跳過；新增 `lastDataUpdate`（16 個）、`adminAccess`（15 個，含窮舉所有登入／權限組合只有一種會顯示管理內容）、`appVersion`（6 個）、`attribution`（4 個：釘住 CLAUDE.md §8 的出處文字與授權網址）、`staffAccess`（11 個：用 TypeScript 語法樹檢查「管理員登入」是「我的」最後一個元件、只有它與管理畫面會連到 `/staff`、`/staff` 以外的每個管理畫面最外層都是 `AdminGate`，另有不誤抓的對照組）五個檔案；既有測試一個都沒改）、ESLint 檢查 475 個檔案（多 12 個：`lastDataUpdate`、`adminAccess`、`appVersion`、`policies`、`DataModeCard`、`useLastDataUpdate`、五個測試檔、`e2e/about.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）；e2e 286 個（多 4 個：關於頁、最後成功更新，兩種寬度；`home-map.spec.ts` 的出處文字改成直接匯入 `attribution.ts`，文字本身改由 jest 釘住，兩邊合起來檢查的內容不變）。刻意改壞：Jest 8 種寫法（登入入口不在最底部、管理模式列給所有工作人員、一個管理畫面拿掉 `AdminGate`、兩步驟驗證沒完成也算管理員、重讀權限失敗時沿用舊的管理員資料、最後成功更新取最舊的一份、管理員查詢也算更新、出處改一個字）各自讓對應的測試失敗；重打包兩組：A 組（最後成功更新不跟著快取變、政策少一段）兩個 e2e 都在對應的那一步失敗，B 組（「關於」頁與地圖下方的出處換成別的字）`about.spec.ts`、`home-map.spec.ts` 都失敗，證明這些檢查有效。web JS 合計 3,695,957 bytes（多 4,089 bytes：最後成功更新、排序與贊助政策、版本號），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（投稿說明頁驗收：APP_SPEC §4.8.1；驗收時發現兩個問題並修正：①沒有規格的「我們不收什麼」——舊頁面的「內容政策」沒提頂讓、轉租、收訂金，也沒提別人拍的照片或海報，改成規格的「我們收什麼／我們不收什麼」，每一條說為什麼不收，文字移到 `src/constants/submitGuide.ts`；②投稿流程要人附照片，和 P1b 規格（§4.8.2 第 3 步：證據只有 `https://` 網址或現場確認日期）不同，改正並拿掉還沒做的「系統檢查重複與格式」；規格 §4.8.1 標題「不寫入任何伺服器資料」與 ADR-0008 的 `report_opened` 不一致，以 ADR 為準並在規格註明）：Jest 3103 個測試（93 個檔案，全部通過、0 跳過；新增 `submitGuide`（7 個：收錄規則、不收什麼四類、不要人附照片、聯絡管道定之前不放網址／Email／電話、沒有重複）一個檔案；既有測試一個都沒改）、ESLint 檢查 478 個檔案（多 3 個：`submitGuide`、它的測試、`e2e/submit-guide.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沒有新的色票）；e2e 290 個（多 4 個：投稿頁文字一字不差、不寫入任何資料，兩種寬度；`e2e/support/routes.ts` 的投稿頁「讀完」標記改成新段落標題「下一版怎麼回報」）。「不寫入任何資料」的測試第一版失敗：首頁讀完後還有一次排在 1 秒節流後面的快取存檔（內容一樣、只差存檔時間），晚到時被算到投稿頁頭上；改成先讓時間走 3 秒、等它存完再記基準（修測試的時序，沒有放寬檢查：仍要求手機儲存一個字都不變），重跑 5 輪 20 次都過。刻意改壞：Jest 8 種寫法（不收什麼漏掉頂讓、個人 LINE、路邊，收什麼漏掉合法招商，流程要人附照片，說明放 Email、放 LINE 社群網址，步驟重複一條）各自讓對應的測試失敗；重打包四組：C 組（不收什麼少一條、進頁記兩筆統計）兩個 e2e 都失敗，D 組（進頁多讀一次資料層）、E 組（進頁 45 秒後才寫手機儲存）、F 組（進頁送 POST）各自在「資料層 0 次」「手機儲存不變」「沒有 GET 以外的請求」那一行失敗，證明這些檢查有效（E 組也證明「讓時間走一分鐘」真的跑到計時器）。web JS 合計 3,696,589 bytes（多 632 bytes），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（找攤位共用案例＋商品分類對齊資料庫：APP_SPEC §4.5 驗收時發現四個 Mock 與資料庫不一致的地方並修正：①示意的商品分類名稱與子類代碼和 seed 02 不同（「食品」對「小吃美食」、`fried` 對 `food_fried`），分類移到 `src/constants/goodsCategories.ts`；②Mock 選子類時找不到只標上層的場地；③Mock 沒有 300 km 半徑上限；④`find_venues` 的名稱排序用資料庫預設的排序規則，en_US／ICU 大小寫不分，與 App 的字碼順序不同，migration `20261204000006` 改成 `collate "C"`；資料庫與 App 一起推送：App 不需要新的資料庫物件）：Jest 3163 個測試（95 個檔案，全部通過、0 跳過；新增 `findShared`（54 個：33 個查詢逐一比對 App 送出的 13 個參數、回傳的場地與順序、距離 ±1%，15 個場地逐一比對營業時段、星期、攤費、招商狀態，另有案例涵蓋度與 SQL 內嵌一致的檢查）、`goodsCategories`（4 個：直接讀 seed 逐字比對）兩個檔案，`findVenues` 多 2 個（選子類也找只標上層的、不認得的代碼找不到）；既有測試的斷言沒有拿掉或放寬：`findVenues`、Mock 資料層的分類測試照新的代碼改寫，半徑測試改成「送出的參數照原樣、查詢時限制」）、SQL 測試檔 38 個（新增 `69_find_shared.sql`，與 Jest 讀同一份 `find_cases.json`，由 `npm run db:gen-find` 內嵌，加入必要 SQL 測試清單）、SQL `assert` 2095 行（多的 14 行都在 69；`90_find_venues.sql` 一行都沒改、原樣通過）、ESLint 檢查 481 個檔案（多 3 個：`goodsCategories` 與它的測試、`findShared.test.ts`、`scripts/db/gen-find-cases.mjs`，少 1 個：刪掉的 `src/data/demo/goods.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變）；e2e 290 個（不變，全部通過）。刻意改壞：Jest 10 種寫法（子類不找上層、沒有半徑上限、名稱改用語系排序、同名不靠 id 排、已結束的時段也算星期、分類名稱跟資料庫不同、示意場地分類代碼打錯、改了 JSON 沒重新產生 SQL、App 每頁送 30 筆、招商只看 open）各自讓對應的測試失敗（「App 每頁送 30 筆」第一版沒抓到：每個查詢都寫了 `p_limit`，補上兩個用 App 預設值的查詢後抓到）；SQL 6 種寫法（子類不找上層、沒有半徑上限、每天營業不扣排除的星期、已結束的時段也算星期、時段類型與星期可以在不同時段、名稱排序大小寫不分）各自讓 69 在對應的查詢失敗；用 ICU `en-US` 排序規則建的資料庫實際重現：沒有這支 migration 時 69 的第 1 個查詢回傳「子、a、B…」而失敗，套用後通過，證明這些檢查有效。web JS 合計 3,697,499 bytes（多 910 bytes：分類名稱改成資料庫的寫法、Mock 的子類找上層與半徑上限），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（找攤位驗收：APP_SPEC §4.5 的 8 項逐項補證據；這次沒有發現 App 的問題。`useFindVenues` 的查詢設定抽成 `findVenuesQueryOptions`（內容一字不改），讓 Jest 直接用 App 的設定驗證取消舊請求）：Jest 3168 個測試（96 個檔案，全部通過、0 跳過；新增 `findQuery`（5 個：換條件、快速連換 5 次、載入下一頁時換條件、離開畫面都取消舊請求，任何時候只有 1 個找攤位請求在跑，換回剛才的條件直接用快取）；`filters` 的「今天在台灣 00:00 切換」補上 00:00 前後 1 毫秒與「台灣已是週一、UTC 還是週日」三個斷言（加在原本的測試裡，數量不變）；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 483 個檔案（多 2 個：`findQuery.test.ts`、`e2e/find-acceptance.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變）；SQL 測試檔 38 個、`assert` 2095 行（不變）；e2e 298 個（多 8 個：拒絕定位、允許定位、篩選狀態、卡片攤費＝場地頁估算，兩種寬度）。刻意改壞重打包 11 種（座標不四捨五入、進畫面就要位置、拒絕後仍顯示距離 chip、拒絕後改用預設位置、條件存進 localStorage、離開分頁就清除條件、回到分頁就重查、有定位仍依名稱排序、半徑沒套用、卡片只看第一個方案、最低價用成最高價），每一種都讓新的 e2e 在對應的那一步失敗；Jest 4 種（沒把取消訊號交給資料層、自己做一個取消訊號、查詢鍵沒帶條件、下一頁 offset 算錯）都讓 `findQuery` 失敗，證明這些檢查有效。web JS 合計 3,697,388 bytes（少 111 bytes：查詢設定抽成函式），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（管理模式驗收：APP_SPEC §4.10「沒有 admin 角色或沒有 `aal2` 時所有管理寫入被拒」「每次寫入都有 `audit_log` 紀錄（只存變更欄位）」兩項補證據；這次沒有發現資料庫的問題，沒有新的 migration）：SQL 測試檔 39 個（新增 `46_admin_write_guard.sql`，加入必要 SQL 測試清單）、SQL `assert` 2155 行（多的 60 行都在 46；既有測試一行都沒改）；Jest 3168、ESLint 483 個檔案、對比度 151（不變：沒有動到 App）。46 從資料庫目錄自動列出要檢查的東西（36 支管理與審核 RPC、11 張管理表、19 張 public 表的 RLS／權限／policy／稽核 trigger），再由管理員把 24 支會寫資料的管理 RPC 與 2 支審核 RPC 都成功跑一次（53 步，含直接寫表），每一步用稽核紀錄還原資料跟資料庫比對。刻意改壞 31 種：權限 13 種（anon 可執行、所有人可執行、沒鎖 search_path、忘了檢查管理員、管理員不用兩步驟驗證、審核員不用兩步驟驗證、退回投稿只檢查有登入、多一條寬鬆的更新 policy、關掉 RLS、truncate 權限、審核員 policy 沒檢查角色、參考資料欄位開放寫入、收藏 policy 不綁帳號）與稽核 18 種（拿掉稽核 trigger、停用稽核 trigger、函式裡關掉 trigger、新的管理表沒有稽核（沒資料／有資料各一）、漏記一個欄位、修改時連沒變的欄位都記、沒有變也寫一筆、沒記操作者、核准沒記投稿 id、核准完沒清掉投稿 id、新的寫入 RPC 沒放進情境、管理寫入順手改了沒有稽核的表、沒記 row_id、位置存原始座標、記了 search_norm、刪除沒記、新增／刪除連空欄位都記）全部被抓到（「沒有變也寫一筆」第一版沒抓到：情境裡沒有內容沒變的修改，補上管理員直接改表的步驟後抓到），證明這些檢查有效。

2026-12-04 調嚴（鄉鎮市區地圖模式：APP_SPEC §4.3「地圖拖動時同時最多 1 個 bbox 請求；畫面標記 ≤ 150」補證據，並補上規格的錯誤狀態「地圖查詢失敗 → 保留舊標記並提示『無法更新地圖範圍』」——以前換了範圍又查失敗時標記會全部消失、沒有提示。`useVenuesInBBox` 的查詢設定抽成 `venuesInBBoxQueryOptions`（內容一字不改），讓 Jest 直接用 App 的設定跑）：Jest 3205 個測試（99 個檔案，全部通過、0 跳過；新增 `debounce`（6 個：連續停下 10 次只回報最後一次、399／400ms 邊界、離開畫面取消）、`bboxPins`（21 個：0／149／150／151／300／1,000 個標記、哪些查詢結果算成功、失敗時畫什麼、提示何時出現）、`bboxQuery`（10 個：用 TanStack 實際的查詢與 App 的重試設定，連換 5 個範圍前 4 個請求都被取消、任何時候只有 1 個在跑；同一格裡小移動不發請求；離開地圖模式與離開畫面都取消；失敗保留舊標記並提示、重試成功換新；503 重試 3 次期間不提示也只有 1 個請求）；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 488 個檔案（多 5 個：`src/lib/debounce.ts`、`src/lib/bboxPins.ts` 與三個測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：提示用既有的警告色票）；SQL 測試檔 39 個、`assert` 2155 行（不變）。刻意改壞 12 種（防抖不重新計時、取消不清計時器、上限 `<=` 寫成 `<`、只畫 149 個、佔位資料當成功、失敗不留舊標記、舊標記蓋過新資料、重試中仍提示、沒把取消訊號交給資料層、拿掉佔位資料、查未量化的範圍、範圍是空的也查）全部讓新的 Jest 失敗，證明這些檢查有效。web JS 合計 3,698,080 bytes（多 692 bytes：`bboxPins` 的共用函式與提示文字常數，Metro 不會把同一個檔案沒用到的部分拿掉；提示的畫面與防抖只在手機版，網頁版打包裡找不到「重新查詢地圖範圍內的場地」與 `createTrailingDebounce`），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（場地頁合法性說明：APP_SPEC §4.4「合法性徽章：點徽章 → 說明 sheet（類別意義＋『以主管機關公告為準』）」以前沒做——徽章只能看、點了沒反應。場地頁標題下方改成「合法性」小標＋徽章＋問號的按鈕，點開底部說明；說明文字規則抽成 `src/lib/legalBasisInfo.ts`，固定提醒放 `src/constants/attribution.ts`；篩選選項與合法性說明共用新的 `BottomSheet` 外殼（篩選選項的畫面與行為不變，`find` 的 e2e 照樣全過）；清單卡片、地圖摘要卡的徽章仍只顯示，不做成按鈕（卡片本身就是按鈕，裡面再放按鈕會變成巢狀按鈕））：Jest 3222 個測試（100 個檔案，全部通過、0 跳過；新增 `legalBasisInfo` 17 個：六種類別都有標題、意義、固定提醒，已查證標題是「合法性：類別」、未查證沿用既有提醒，各類別意義不重複，類別名稱與 APP_SPEC §6.1 表格逐字一致，按鈕的無障礙名稱與提示；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 494 個檔案（多 6 個：`legalBasisInfo` 與其測試、`BottomSheet`、`LegalBadgeButton`、`LegalInfoSheet`、`e2e/legal-badge.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `legal-badge.spec.ts` 4 項 × 390／320 兩種寬度（六種類別的按鈕名稱、說明標題、類別意義、固定提醒；「知道了」、點遮罩、Esc 三種關法與關閉後焦點回到按鈕；320 寬不溢出、按鈕與「知道了」≥ 44pt；清單卡片上的徽章不是按鈕）；刻意改壞 4 種（拿掉固定提醒、按鈕不設按鈕角色、拿掉 44pt 最小高度、清單卡片改用可點的徽章）全部讓這支 e2e 失敗，證明這些檢查有效。web JS 合計 3,702,356 bytes（多 4,276 bytes、約 0.1%：說明 sheet、按鈕、文字規則與 `BottomSheet`；篩選選項改用共用外殼後自己的樣式變少），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（場地頁資料來源區：APP_SPEC §4.4「列出每筆來源：類型、發布單位、標題、擷取日期、連結、授權標示」以前只列場地本身那一筆、只有標題與類型。改成場地基本資料、營業時段、攤位費方案、招商各自的來源都列（同一個來源只列一次、照頁面順序），規則抽成 `src/lib/venueSources.ts`，畫面 `VenueSources`；營業時段與招商的查詢嵌入 `data_sources`，場地本身的來源另查一次（不改資料庫）；卡片最後一行改叫「場地基本資料確認日期」，日期用新的 `formatTaipeiDate`（2026/11/18，DESIGN.md））：Jest 3247 個測試（101 個檔案，全部通過、0 跳過；新增 `venueSources` 18 個、`datetime` 的 `formatTaipeiDate` 2 個、資料層 5 個；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 498 個檔案（多 4 個：`venueSources` 與其測試、`VenueSources`、`e2e/venue-sources.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `venue-sources.spec.ts` 5 項 × 390／320 兩種寬度；刻意改壞 Jest 12 種、e2e 7 種全部抓到。web JS 合計 3,707,408 bytes（多 5,052 bytes、約 0.1%：來源清單、規則與日期函式），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（可信度徽章：APP_SPEC §5.4、DESIGN.md §5.6——徽章旁以前寫「9 天前確認」，VoiceOver 念「官方確認，9 天前確認」後又把旁邊的字重念一次，場地頁的徽章也點不開說明。改成寫確認日期「11/25 確認」（不是今年的寫年份「2025/12/01 確認」）、VoiceOver 只念一次「可信度：官方確認，2026 年 11 月 25 日確認」；場地頁標頭與營業時段、攤位費方案、招商的徽章點得開說明（等級意義、誰確認的、確認日期、這段資料的來源、多久算過時），清單卡片與地圖摘要卡只顯示。規則抽成 `src/lib/credibilityInfo.ts`，畫面 `CredibilityBadge`、`CredibilityInfoSheet`；不改資料庫）：Jest 3268 個測試（102 個檔案，全部通過、0 跳過；新增 `credibilityInfo` 19 個、`datetime` 的 `formatSpokenDate` 1 個、`freshness` 的 `verifiedAgo` 1 個；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 502 個檔案（多 4 個：`credibilityInfo` 與其測試、`CredibilityInfoSheet`、`e2e/credibility-badge.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 151 個案例（不變：沿用既有色票）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `credibility-badge.spec.ts` 5 項 × 390／320 兩種寬度，`map-markers.spec.ts` 的卡片名稱改成比對完整日期；刻意改壞 e2e 6 種（徽章旁寫回相對時間、VoiceOver 不念日期、說明拿不到來源、徽章點不開、卡片不念日期、去年的日期不寫年份）全部抓到；全套 e2e 330 項通過。web JS 合計 3,714,724 bytes（比「資料來源區」那次量測多 7,316 bytes、約 0.2%：說明 sheet、文字規則與日期寫法統一），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（場地頁近期休市：APP_SPEC §4.4 營業時段模組「未來 60 天內的休市：1/25–2/2 春節休市」以前沒做——資料庫有 `venue_closures`，App 一直沒讀，春節休市期間場地頁照樣標「營業中」。`getVenue` 多查 `venue_closures`（只選有開放的欄位、嵌入來源、依期間由新到舊最多 20 筆）；規則抽成 `src/lib/closures.ts`（期間解析、60 天、日期與 VoiceOver 文字），營業狀態 `schedule.ts` 新增 `sessionOpenStatus`／`venueOpenStatus`（休市當天標「今天休市」、跨午夜看開市那天），畫面 `ClosureNotice`；休市的來源列在資料來源區「用於：休市」；不改資料庫）：Jest 3330 個測試（103 個檔案，全部通過、0 跳過；新增 `closures` 27 個、`schedule` 9 個、`datetime` 11 個（`formatNearDate`、`isDateInPeriods`）、`venueSources` 4 個、`supabaseMappers` 5 個、`supabase` 1 個、`mock` 1 個、對比度 3 個；`supabase` 既有兩個測試的查詢順序因多一個查詢而改了索引，斷言沒有拿掉或放寬）、ESLint 檢查 506 個檔案（多 4 個：`closures` 與其測試、`ClosureNotice`、`e2e/venue-closures.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（多 3 個：營業時段徽章「營業中／非營業時間／今天休市」的實心底色）；SQL 測試檔 39 個、`assert` 2155 行（不變；`42_column_privacy` 檢查 App 欄位清單的那一項改成和 App 讀休市同一個查詢：嵌入來源、依期間排序、最多 20 筆）。e2e 新增 `venue-closures.spec.ts` 7 項 × 390／320 兩種寬度；刻意改壞 e2e 8 種（時段列不看休市、標題列不看休市、改列 90 天、不是今年也不寫年份、有時段時不列休市、資料來源區不算休市、舊快取沒退回空陣列、VoiceOver 念畫面文字）全部抓到。web JS 合計 3,722,054 bytes（比「可信度徽章」那次量測多 7,330 bytes、約 0.2%：休市規則、畫面與營業狀態），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（場地頁手機版小地圖：APP_SPEC §4.4 位置「iOS／Android：小地圖（不可拖動、單一標記），點擊 → 地圖 App」以前沒做，只有地址與「Apple 地圖」「Google 地圖」按鈕。新增 `VenueMiniMap`（`.native.tsx` 用 react-native-maps；`.web.tsx` 不畫，網頁照規格只有地址與按鈕）與純函式 `venueMiniMapRegion`；地圖不接手勢、整塊點了開地圖 App，記 `outbound_click` 與導航按鈕同一種；不改資料庫）：Jest 3334 個測試（103 個檔案，全部通過、0 跳過；新增 `geo` 的 `venueMiniMapRegion` 4 個；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 510 個檔案（多 4 個：`VenueMiniMap` 的 `.native.tsx`、`.web.tsx`、`.types.ts`、`.d.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變）；SQL 測試檔 39 個、`assert` 2155 行（不變）。網頁 e2e 測不到原生地圖：場地頁相關的 e2e 9 個檔 114 項照常通過（網頁版沒有變），web 打包不含 react-native-maps；iOS 打包通過。web JS 合計 3,722,709 bytes（比「近期休市」那次多 655 bytes：網頁版只多一個回傳空白的元件與範圍函式），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（隱私權政策頁（草稿）：APP_SPEC §4.9「政策連結」、App Store 5.1.1(i)——以前沒有隱私權政策頁，「我的」也沒有連結。新增靜態頁 `public/privacy/index.html`（expo export 原樣複製，隨網頁預覽發佈到 `/Ya4/privacy/`；不載入任何外部資源、noindex、淺色深色），「我的 → 關於」加「隱私權政策」外部連結（`PRIVACY_POLICY_URL`、`ListRow` 的 `external`）；`inject-noindex.mjs` 改成連子資料夾的頁面一起補 noindex，新增離線自我測試 `inject-noindex.test.sh`（13 項，CI 會跑）；營運者名稱與聯絡 Email 標「待補」、頁首標「草稿」；不改資料庫）：Jest 3344 個測試（104 個檔案，全部通過、0 跳過；新增 `privacyPolicy` 10 個：頁面基本規則、網址與 Pages 子路徑、保留天數讀最新的 analytics migration、編號輪替與「我的」說明一致、位置精度、快取天數、按鈕名稱存在、讀定位的程式只有 4 個檔；刻意改壞 12 種全部抓到；既有測試的斷言沒有拿掉或放寬）、ESLint 檢查 512 個檔案（多 2 個：`privacyPolicy.test.ts`、`e2e/privacy-policy.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變：政策頁的對比由 e2e 量）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `privacy-policy.spec.ts` 3 項、`about.spec.ts` 1 項，各 × 390／320 兩種寬度；刻意改壞 e2e 6 種（入口開錯網址、載入外部圖片、版面比手機寬、拿掉深色模式、淺色說明字太淡、拿掉草稿標示）全部抓到。web JS 合計 3,723,389 bytes（比「手機版小地圖」那次多 680 bytes；政策頁是靜態 HTML、不算 JS；App 只多一列連結與網址常數），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（政策補上資料庫備份＋部署後檢查：隱私權政策草稿漏寫每日加密備份——資料庫每天加密備份到 Cloudflare R2、每份 35 天、備份中斷時多留 7 份，已刪除的資料（例如超過 90 天的統計）仍可能留在備份裡；也沒把 Cloudflare 列為處理者。補在第四、五、八段。另外本機與 web-fetch 都連不到 github.io，部署出去的政策網址沒有任何檢查：`pages.yml` 新增 `verify` job，部署後從 GitHub 的機器實際讀首頁與 `/privacy/`（`scripts/quality/check-pages-live.sh`：200、noindex、政策頁標題、和 App 的 `PRIVACY_POLICY_URL` 一致；`?deploy=<commit>` 繞過快取、10／20／40／80／160 秒退避），離線自我測試 37 項進 CI；不改資料庫）：Jest 3345 個測試（104 個檔案，全部通過、0 跳過；`privacyPolicy` 多 1 個：備份每份天數與至少份數讀 `prune-plan.sh` 的預設值、`r2.sh` 沒有另外傳值、`db-backup.yml` 每天跑、Cloudflare 列為處理者；刻意改壞 6 種全部抓到）、ESLint 檢查 512 個檔案（不變：新增的是 shell 腳本）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變）；SQL 測試檔 39 個、`assert` 2155 行（不變）。`check-pages-live.sh` 刻意改壞 8 種（不繞過快取、不比對 App 網址、不檢查標題、不檢查 noindex、退避改短、404 不重試、只檢查首頁、接受 http）全部被自我測試抓到；政策頁 e2e 重新打包後 12 項通過。web JS 合計 3,723,389 bytes（不變：只動靜態頁、測試與部署腳本），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（使用統計每天清理：隱私權政策寫「原始紀錄保存 90 天」，但清理只在 App 送統計時以 1/200 機率順手做，沒人用 App 時一次都不會跑。`db-backup.yml` 新增第二個 job「使用統計例行清理」：每天備份之後執行 `scripts/ops/analytics-maintenance.sh`，重複呼叫 `private.analytics_maintenance(null)` 到沒事可做為止（最多 20 次），備份失敗或 R2 沒設定也照跑；政策改成「超過的在每天的例行清理時刪除」。Jest 3346 個測試（多 1 個：`privacyPolicy.test.ts` 綁住政策文字與 workflow 的清理 job——排在備份後、不因備份失敗跳過、只在 backup 模式清理、呼叫這支腳本；刻意改壞 8 種全部抓到；既有測試一個都沒改）；離線自我測試 `analytics-maintenance.test.sh` 78 項進 CI（刻意改壞 20 種全部抓到）；本機 PostgreSQL 16 實跑 12,000 筆過期事件分 3 次刪光、近期資料保留。ESLint 檔案 512（不變：新檔是 shell）、tsc 0、壓制註解 1、guardrails 必修 0／建議修 0、對比度 154（不變）、SQL 測試檔 39／assert 2155（不變：沒有改資料庫）；e2e 政策頁＋「我的」12 項通過。web JS 合計 3,723,389 bytes（不變），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（內容政策頁（草稿）：APP_SPEC §4.8.1「連結：內容政策、隱私權政策」、§4.9「政策連結」、§6——以前沒有內容政策頁，投稿說明頁也沒有任何政策連結。新增靜態頁 `public/content-policy/index.html`（隨網頁預覽發佈到 `/Ya4/content-policy/`；不載入任何外部資源、noindex、淺色深色；十一段），「我的 → 關於」在隱私權政策下面加「內容政策」、投稿說明頁最後加「相關政策」卡片（內容政策、隱私權政策）；部署後檢查 `check-pages-live.sh` 改成兩個政策頁都讀、兩個網址都和 App 比對，離線自我測試 37 → 56 項；營運者名稱與聯絡 Email 標「待補」、頁首標「草稿」；APP_SPEC §6.6 的 72 小時下架時限是內部目標，頁面不寫（ROADMAP「決策待辦」第 9 項）；不改資料庫）：Jest 3365 個測試（105 個檔案，全部通過、0 跳過；新增 `contentPolicy` 19 個：頁面基本規則、唯一的連結、網址與 Pages 子路徑、草稿標示、不寫 72 小時、合法性五類與未查證的說明、找攤位預設不列未查證、四支管理 RPC 擋未查證的場地公開（讀最新 migration）、CSV 匯入不吃狀態與可信度欄、資料來源區與圖資出處、可信度與四類資料多久算過時、固定提醒、投稿頁不收什麼、只開 https、排序與贊助、電話提醒、App 沒有顯示照片的程式；App 的固定文字要和頁面上某一段「整段相同」——第一版只比「包含」，刻意把投稿頁的一句截短時沒抓到，改成整段比對後刻意改壞 28 種（含 11 種截短）全部抓到；既有測試一個都沒改）、ESLint 檢查 514 個檔案（多 2 個：`contentPolicy.test.ts`、`e2e/content-policy.spec.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變：政策頁的對比由 e2e 量）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `content-policy.spec.ts` 3 項、`about.spec.ts` 1 項、`submit-guide.spec.ts` 1 項，各 × 390／320（共 362 個）；刻意改壞 e2e 8 種（載入外部圖片、版面比手機寬、拿掉深色模式、淺色說明字太淡、拿掉草稿標示、少一段標題、多一個外部連結、App 入口開錯網址）全部抓到；`check-pages-live.sh` 刻意改壞 6 種（不讀內容政策頁、不比對內容政策網址、不檢查標題、路徑寫錯、漏掉 App Store 提醒、標題錯誤訊息不具名）全部被自我測試抓到。web JS 合計 3,724,894 bytes（比「使用統計每天清理」那次多 1,505 bytes：兩列連結、一張卡片與網址常數），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（無障礙：大字體不截斷＋每個控制項都有名稱：DESIGN §3.1／§8 要求金額、可信度、場地名在任何字級都不得被截斷，但場地名（清單卡片、附近場地、縣市摘要）、按鈕、類型磚、清單列（`ListRow` 的標題與說明）、徽章、找攤位的狀態列都限制了行數，字放大後被截成「…」；分頁標籤沒有放大上限，放大後掉出固定 56pt 的分頁列；chip、行動列、地圖按鈕與標記的放大上限各檔案各寫一個數字。改成：App 自己的字不限制行數（例外：chip、分頁標籤一行，地圖資訊卡的名稱兩行，管理畫面）；放大上限集中在 `src/constants/fontScale.ts` 的 `FontScaleCap`（分頁標籤、chip、行動列、地圖按鈕 1.5，地圖標記 1.2），DESIGN §3.1 新增例外表；分頁標籤改用自己的 `TabLabel`（React Navigation 的分頁標籤在 iOS 13 以後預設不跟系統字級放大），分頁列依標籤實際放大的倍率加高（`src/lib/tabBarLayout.ts`，56pt，最大 64pt）；`ListRow` 拿掉 `subtitleLines`；不改資料庫）：Jest 3389 個測試（107 個檔案，全部通過、0 跳過；新增 `tabBarLayout` 8 個（倍率夾在 1 到 1.5、NaN／0／負數／無限大當 1、各字級的分頁列高度、圖示＋標籤放得下）與 `fontScaling` 16 個（掃全部原始碼：不得關閉字級縮放或把字縮回去；放大上限只能出現在例外表列出的檔案、值要用 `FontScaleCap`；行數限制只能在例外的檔案；上限值與 DESIGN §3.1 的表格一致；對照組證明掃描器抓得到）；刻意改壞 14 種全部抓到；既有測試一個都沒改）、ESLint 檢查 523 個檔案（多 9 個：`fontScale.ts`、`tabBarLayout.ts` 與它的測試、`TabLabel.tsx`、`fontScaling.test.ts`、e2e 的 `large-text.spec.ts`、`a11y-names.spec.ts`、`support/fontScale.ts`、`support/a11yNames.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變）；SQL 測試檔 39 個、`assert` 2155 行（不變）。e2e 新增 `large-text.spec.ts` 12 項（11 個主要頁面各放大成最大一般字級 ×1.353 與 AX5 ×3.571，不得有被截成「…」的字、不得左右溢出；對照組證明單行與多行截斷都抓得到）、`a11y-names.spec.ts` 17 項（11 個主要頁面＋可信度與合法性說明、星期選項、地圖資訊卡、搜尋結果、清除快取確認列；對照組），各 × 390／320（共 420 個，全部通過）；改之前的版本跑 `large-text`，320 寬 11 個頁面有 9 個不過；刻意拿掉地圖資訊卡「關閉資訊卡」的名稱，`a11y-names` 會失敗。web JS 合計 3,726,537 bytes（比內容政策頁那次多 1,643 bytes：分頁標籤元件、分頁列高度計算、字級上限常數），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（示意資料版（iPhone 實機驗收用）：正式資料庫目前 0 個場地，iPhone 上的正式版（Expo Go `preview` 分支）沒辦法實機驗收地圖、場地頁、收藏、找攤位等公開畫面。App Preview 手動執行新增「資料」選項：選「示意資料」時不帶 Supabase 公開值、推到另一個分支 `preview-demo`（版本說明開頭【示意資料】），不蓋掉正式版；`scripts/app/eas-update.sh` 在 `preview-demo` 帶到正式資料的網址或金鑰時停止、不認得的分支也停止。Expo Go 裡兩版共用本機儲存空間，所以原生本機資料庫依資料模式分檔（`kvDatabaseName`：正式版維持 `vendorlife-kv.db`，示意資料版 `vendorlife-kv-demo.db`），避免示意場地的收藏與快取跑進正式版；兩個公開值與 `isSupabaseConfigured` 移到不 import 任何東西的 `src/services/supabase/config.ts`，避免日後循環 import 讓正式版悄悄開到示意資料的檔；不改資料庫）：Jest 3393 個測試（107 個檔案，全部通過、0 跳過；`kv.test.ts` 新增 4 個：正式版檔名不變、示意資料版檔名不同且合法、`kv.ts` 兩處都用 `KV_DATABASE_NAME` 且只從 config 拿資料模式、`config.ts` 沒有 import 且 `client.ts` 不再直接讀環境變數；既有測試一個都沒改）、ESLint 檢查 524 個檔案（多 1 個：`config.ts`）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變）；SQL 測試檔 39 個、`assert` 2155 行（不變）。離線自我測試 `eas-update.test.sh` 進 CI（假的 npx 與 curl，不連網、不需要 EXPO_TOKEN；第一版 24 項、刻意改壞 6 種——閘門拿掉、只檢查網址、示意資料版推到 `preview`、版本說明不加標示、不認得的分支照推、摘要不寫分支——全部抓到。推上去後 CI 失敗：測試直接在 repo 跑，腳本拿當下的 commit 標題當版本說明，這次標題含「示意資料版」，正式版「摘要不出現示意資料版」那項誤判。改成在暫存 git 倉庫用固定標題（故意含「示意資料版」）跑、改比對示意資料版專屬的說明句、版本說明比對整句，25 項；刻意改壞再加 2 種——正式版也加【示意資料】、示意資料版的說明句也印在正式版——共 8 種全部抓到）；iOS 打包實測：正式資料版的 bundle 含網址與公開金鑰、示意資料版兩者都沒有。e2e 示意資料橫幅、關於、收藏 38 項通過。web JS 合計 3,727,261 bytes（比「無障礙：大字體不截斷」那次多 724 bytes：資料模式常數與檔名函式），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（iPhone 實機驗收清單：把散在 APP_SPEC、ROADMAP、DESIGN §8、HIG_AUDIT、DESIGN_QA、ADR-0013／0014 的 iPhone 實機待驗項目，照操作順序整理成 `docs/IPHONE_ACCEPTANCE.md`（A 示意資料版 16 節、B 正式版 5 項、C 管理模式 19 項，每項「怎麼做 → 應該看到」）。新增 `src/constants/__tests__/iphoneAcceptance.test.ts`：清單裡每個引號內的字都要在程式的字串或 JSX 文字裡找得到（用 TypeScript 語法樹抽字，註解不算）、或由產生它的函式算得出來、或寫明不是 App 的字；另外核對示意場地的事實（行動列、電話分機、休市日期、暫停／歇業、按檔收費）、CSV 欄數與範本、編號連號、其他文件引用的編號都存在。寫測試時抓到清單 6 處跟 App 不一致並修正：找攤位拒絕定位後的提示（實際是「未開啟定位，已隱藏距離篩選」）、距離選項的寫法（實際「5 公里內」）、不知道有沒有電水的寫法（實際分成「電：未提供資料」「水：未提供資料」）、明年的休市日期會帶年份、場地 CSV 經緯度必填（照原清單匯入會失敗）、匯出的場地檔是 19 欄；另外補上漏列的首頁「附近」。不改 App、不改資料庫）：Jest 3412 個測試（108 個檔案，全部通過、0 跳過；新增 19 個，既有測試一個都沒改）、ESLint 檢查 525 個檔案（多 1 個：新測試檔）、0 錯誤、0 警告、tsc 0 錯誤、壓制註解 1 處（不變）、guardrails 必修 0／建議修 0；對比度 154 個案例（不變）；SQL 測試檔 39 個、`assert` 2155 行（不變）。web JS 合計 3,727,261 bytes（不變：只加測試與文件），`web.jsBytes.max` 不調整。

2026-12-04 調嚴（別名與簡介：APP_SPEC §4.10「修改基本資料」原本的已知限制「別名、簡介不能在 App 裡改，請 Claude 處理」——在 App 新增的場地完全沒有地方填別名，攤販搜舊名、俗稱找不到。資料庫 `20261204000007` 新增 `admin_update_venue_about`（整份換掉別名與簡介、不算重新確認），App 新增場地管理頁的「別名與簡介」卡片與表單）：SQL 測試檔 40 個（新增 `79_admin_venue_about.sql`，加入必要 SQL 測試清單）、SQL `assert` 2197 行（79 的 42 行；46 的稽核情境多一步，既有斷言一行都沒改）；突變測試故意改壞 32 處（權限、每一項檢查與先後、每個分隔符號、整理規則、版本號、確認時間、來源、SECURITY DEFINER、grant），32／32 被 79 抓到。Jest 3492 個測試（新增 80 個：`adminVenueAbout` 74、`adminApi` 5、`webAdminGuard` 自動多檢查新畫面的網頁版只導回首頁 1；iPhone 驗收清單多一項 C16，清單測試的引號對照多 3 筆、測試數不變），全部通過、0 跳過；ESLint 檢查 532 個檔案（多 7 個：純函式、測試、三個元件與畫面、路由）、0 錯誤、0 警告；tsc 0 錯誤；壓制註解 1 處（不變）；對比度 154 個案例（不變）。web JS 合計 3,727,878 bytes（多 617 bytes：網頁版只有導回首頁的路由，管理畫面不打包進網頁），`web.jsBytes.max` 不調整。

## 量測但不擋（只看方向）

ESLint 警告：2026-12-03 為 0（307 個檔案），方向是不得變多；floor-guard 在有警告時印提醒，不擋。

guardrails「建議修」：目前 0，方向是不得變多。CI 的 guardrails 步驟只在「必修」時失敗；建議修由 floor-guard 印成提醒，審查時要看。

web JS gzip 後大小：2026-12-01 為 916152 bytes（約 916 KB，Node zlib 預設等級；之前記錄約 898 KB），方向是不得變大（手機網路下載量；目前只記錄不擋）。同期原始 JS 增加約 1.3%，來自新增的匿名使用統計（ADR-0008）與攤位費顯示，屬於功能本身的成本。

npm audit moderate（含開發用套件）：目前 22 筆，全部來自 Expo SDK 58 與 Jest 的 minimatch／glob，修正需降版 Expo，已記為接受風險，重新檢查日見 `docs/audits/DEPENDENCIES.md`。

## 外部意見

不是所有約束都由我們自己寫的測試判定（自己寫的測試只證明「我同意我自己」）：
`npm audit`（GitHub Advisory Database）、guardrails 審計（獨立的防禦準則）、WCAG 對比度公式（外部標準）
這三項的判定標準都不是本專案能自行修改的。

## 執行時機

| 階段 | 指令 | 跑什麼 |
|---|---|---|
| 改完檔案 | `npm run typecheck`、`npm run lint` | 型別、ESLint（各幾秒） |
| 交付前 | `npm run check` 與 `npm run quality:floors` | 型別、全部單元測試、底線守門（含自己打包一次 web） |
| 只想快速看差異 | `node scripts/quality/floor-guard.mjs --fast` | 只跑掃描與差異守門，Jest 與 web 標為未檢查 |
| CI | `.github/workflows/ci.yml` | 金鑰掃描、guardrails、npm audit、ESLint、型別、Jest、web 打包、floor-guard（不重跑 Jest 與打包，沿用前面步驟的結果；ESLint 自己再跑一次 JSON 計數） |
| 資料庫 | `npm run db:test` | SQL 測試（動到 `supabase/` 時必跑；CI 的 database job） |

floor-guard 結束碼：0 全部守住、1 有底線被打破、2 守門本身無法執行（例如找不到 merge base）。2 絕不可當成通過。

## 例外

需要暫時豁免某條差異規則時，在下表新增一列：ID 用 E 加流水號；規則填 floor-guard 印出的規則名（例如 `silenced-checker`）；
路徑填檔案路徑，結尾可用 `*` 表示整個資料夾；負責人填 GitHub 帳號；到期日 YYYY-MM-DD，最長一年、預設九十天。
新增例外時 floor-guard 會大聲提醒（不擋），請在 PR 說明為什麼；過期或欄位不完整的例外會擋下。

| ID | 規則 | 路徑 | 理由 | 負責人 | 到期日 |
|---|---|---|---|---|---|

目前沒有例外。

## 門檻調整紀錄

調低任何 `.min`、調高任何 `.max`、刪除任何規則或 `floors.json` 項目、從必要 SQL 測試清單移除檔案、在 Jest 忽略清單新增路徑，
都必須在同一個變更於本節**新增**一行（只增不刪，刪除舊紀錄也會被擋）。格式：`- YYYY-MM-DD｜鍵｜舊值 → 新值｜理由（至少四個字）`。
調嚴（數字往更嚴格的方向改）不需要理由，但請同步更新 `floors.json` 與上表。

- 2026-12-01｜sql.testFiles.min｜13 → 14｜調嚴：新增 25_normalize_shared.sql（ADV-07 前後端共用正規化測試字串），並列入必要 SQL 測試清單
- 2026-12-01｜sql.asserts.min｜656 → 689｜調嚴：25_normalize_shared.sql 新增 33 行 assert（共用字串、零寬字元搜尋、search_norm 重算不跳版本不寫稽核）
- 2026-12-01｜jest.tests.min｜403 → 838｜調嚴：量測整合後的 Jest 數量（含 analyticsEvents 117、analyticsInstallId 27、tracker 27、feeShared 93 等新測試）並守住
- 2026-12-01｜sql.testFiles.min｜14 → 16｜調嚴：新增 65_fee_shared.sql（前後端共用攤位費案例）與 95_analytics.sql（匿名使用統計），兩檔列入必要 SQL 測試清單
- 2026-12-01｜sql.asserts.min｜689 → 822｜調嚴：65_fee_shared.sql 15 行、95_analytics.sql 114 行、60_fees.sql 增加 4 行 assert
- 2026-12-01｜jest.tests.min｜838 → 1058｜調嚴：地圖標記整合後量測（mapProjection 192、mapMarkers 22，含 80 筆 d3 投影驗證座標；noticeConsumer 6）並守住
- 2026-12-01｜eslint.errors.max｜（新增）→ 0｜調嚴：Phase 0 第 7 項 ESLint 上線，eslint-config-expo 全專案 0 錯誤，之後不得出現錯誤
- 2026-12-01｜eslint.files.min｜（新增）→ 193｜調嚴：ESLint 實際檢查的檔案數，防止把資料夾加進 ignores 讓 lint 變綠
- 2026-12-03｜jest.tests.min｜1058 → 1244｜調嚴：管理員登入、新增場地與管理首頁整合後量測（座標貼上解析、表單檢查、門檻計算、錯誤訊息對照等）並守住
- 2026-12-03｜sql.testFiles.min｜16 → 19｜調嚴：新增 85_grant_first_admin、86_verify_remote_staff、88_admin_dashboard_create_venue，三檔列入必要 SQL 測試清單
- 2026-12-03｜sql.asserts.min｜822 → 941｜調嚴：量測上述三個 SQL 測試檔加入後的 assert 行數並守住
- 2026-12-03｜eslint.files.min｜193 → 238｜調嚴：量測目前 ESLint 實際檢查的檔案數並守住
