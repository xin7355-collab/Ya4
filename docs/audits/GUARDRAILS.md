# 防禦準則審計報告（app-guardrails-audit）

- 日期：2026-11-30（台灣時間）
- 範圍：整個 repo（腳本自動略過 `node_modules`、`dist`、`.claude/skills` 等非自有程式）
- 工具：`.claude/skills/app-guardrails-audit/scripts/guardrails_audit.py`（只用 Python 標準函式庫；`selftest` 全部通過）
- 指令：`python3 -I .claude/skills/app-guardrails-audit/scripts/guardrails_audit.py audit .`（也可用 `npm run quality:guardrails`）

## 結論

| | 必修 | 建議修 | 提醒 |
|---|---|---|---|
| 修正前 | 0 | 2 | 1 |
| 修正後 | 0 | 0 | 0 |

三條發現都已處理（兩條修正、一條確認為誤報但同一步驟另有真問題，一併修正）。
CI 新增「防禦準則審計」步驟：只有「必修」會讓 CI 失敗，建議修只顯示；品質底線 `floor-guard` 另把建議修印成提醒。

## 逐條處理

### 1. 🟡 建議修 [log-secret] `.github/workflows/ci.yml:31`

- **掃描說的**：`echo` 的那一行含有 `secret` 字樣，可能把金鑰印到 log。
- **人工複查**：這一條本身是**誤報**——被 echo 的是錯誤訊息文字，不是金鑰值。
- **但同一步驟有掃描抓不到的真問題**：兩道金鑰掃描都用 `grep -RInE`（`-n` 會把**命中的整行**印出來）。
  本 repo 是公開的，Actions log 人人看得到；萬一有人誤 commit 金鑰，CI 會把金鑰在公開 log 裡**再公開一次**，
  而且 log 保留 90 天，就算後來 force push 清掉 commit，log 還在。
- **會在什麼情境爆**：任何人 commit 了 `sb_secret_…`、JWT、私鑰後 push → CI 失敗 → log 裡就是完整金鑰。
- **修法（已完成）**：
  - 兩道掃描都改成 `grep -RIlE`（只列檔名），再用 `grep -cE` 只印「命中幾行」，絕不印內容。
  - 錯誤訊息改用「金鑰」字樣，不再觸發 log-secret 規則。
  - 原本 `if grep …; then` 會把 grep 執行失敗（結束碼 2）當成「沒找到」而放行；現在結束碼 > 1 會讓步驟失敗。
- **驗證**：把兩個 `run:` 區塊抽出來，在 repo 上執行 → 都通過（「未發現疑似金鑰」「未發現金鑰格式」）；
  在暫存資料夾放一個隨機產生的假 `sb_secret_` 金鑰檔 → 兩道掃描都結束碼 1，log 只有 `./leak.ts：2 行`，
  用 `grep -F` 確認輸出裡**沒有**金鑰值。

### 2. 🟡 建議修 [unbounded-promise-all] `src/services/repositories/__tests__/mock.test.ts:43`

- **掃描說的**：`Promise.all(DEMO_VENUES.map(...))`，清單有多長就同時發多少個請求。
- **人工複查**：這是單元測試裡的 Mock repository（不連網路），目前實際風險低；
  但 CLAUDE.md §7 規定所有請求要有全域併發上限，測試寫法會被複製到正式程式，所以照修。
- **修法（已完成）**：改成 `for … of` 依序 `await repo.getVenue()`，並多加一個斷言：取回的新鮮度筆數等於示意場地數
  （原本的 `.filter(Boolean)` 會默默吞掉查不到的場地）。
- **驗證**：`npm test` 403/403 通過；重跑審計，該條消失。

### 3. 🔵 提醒 [npm-install-scripts] `.github/workflows/ci.yml:39`

- **掃描說的**：`npm ci` 會執行每個套件的 install 腳本（供應鏈攻擊最常見的入口）。
- **修法（已完成）**：所有工作流改用 `npm ci --ignore-scripts`（`ci.yml`、新的 `pages.yml`；`db-backup.yml` 不裝 npm 套件）。
- **有沒有套件真的需要 install 腳本**：查 `package-lock.json` 的 `hasInstallScript`，只有兩個：
  - `@parcel/watcher` 2.6.0（開發用，Jest 的檔案監看）：install 腳本只在 `npm_config_build_from_source=true` 時才編譯，
    平常直接用預先編好的 `@parcel/watcher-linux-x64-glibc`，略過沒有影響。
  - `fsevents`（macOS 專用的 optional 套件）：Linux CI 根本不會裝。
  - 結論：**不需要**額外的 `npm rebuild` 步驟。日後若有套件真的需要編譯，再加一步 `npm rebuild <套件>` 並在這裡記錄。
- **驗證**：把 repo（不含 `node_modules`、`.git`）複製到暫存資料夾，執行
  `npm ci --ignore-scripts`（1154 個套件，成功）→ `npm run check`（tsc 0 錯誤、Jest 20 個檔案 403/403 通過）→
  `npx expo export --platform web`（成功，bundle 不含 `react-native-maps`）。

## 掃描抓不到、人工補查的項目

| 項目 | 結果 |
|---|---|
| Actions 權限 | `ci.yml` 原本沒寫 `permissions`（會用 repo 預設，可能是寫入權限）→ 已加 `contents: read`；checkout 一律 `persist-credentials: false`。`pages.yml` 每個 job 只給需要的權限（檢查 `pages: read`、打包 `contents: read`、部署 `pages: write`＋`id-token: write`）。`db-backup.yml` 已是 `contents: read`。 |
| Actions 逾時 | 所有 job 都有 `timeout-minutes`（`ci.yml` app job 因新增審計、打包、底線守門，從 15 調為 20 分鐘）。 |
| 指令注入 | 新增的 `${{ … }}` 都透過 `env:` 傳進 `run:`（`FLOOR_BASE_SHA`、`EXPO_BASE_URL` 等），`run:` 內沒有直接展開事件內容。 |
| 「還沒設定」與「真的壞掉」分開 | `pages.yml`：GitHub Pages 尚未啟用時顯示提醒並跳過，不會失敗；`db-backup.yml` 缺 secret 時跳過（原本就有）。金鑰掃描：grep 本身失敗時 CI 失敗，不再當成「沒找到」。 |
| 網頁 noindex | 網頁預覽（GitHub Pages）在發佈前由 `scripts/quality/inject-noindex.mjs` 加入 `<meta name="robots" content="noindex, nofollow">`，加完會再讀一次確認，沒有 `<head>` 就拒絕發佈。 |
| SQLite | `src/services/storage/kvCore.ts` 開啟時執行 `PRAGMA journal_mode = WAL` 與 `PRAGMA busy_timeout = 5000`（符合 CLAUDE.md §7）。 |
| 外部請求限流與退避 | `src/lib/requestQueue.ts` 全域併發 2；`src/services/query/` 只重試網路錯誤與 5xx、PT429／429 不重試（符合 CLAUDE.md §7）。 |
| 打包產物 | CI 的審計步驟在 `expo export` 之前執行，不會掃到 `dist-ci/`；`floor-guard` 重跑審計時也排除 `dist*/` 打包資料夾（壓縮後的第三方程式不是本專案原始碼）。 |

## CI 怎麼跑

- 步驟名稱：「防禦準則審計（guardrails；只有「必修」會讓 CI 失敗，建議修只顯示）」，在 `npm ci` 之前執行（不需要任何套件）。
- 腳本結束碼：0＝沒有必修；1＝至少一個必修（CI 失敗）；2＝參數錯誤（CI 失敗）。建議修與提醒不影響結束碼。
- `scripts/quality/floor-guard.mjs` 也會執行一次審計（`--json`），把必修算進 `guardrails.errors.max ≤ 0` 底線，建議修印成提醒。
- 刻意保留的寫法：在該行加註解 `guardrails: ignore`，並在 PR 說明原因。

## 驗證過的

- 審計重跑：必修 0、建議修 0、提醒 0（掃描 185 個檔案，含本次新增的檔案）；`selftest` 全部通過。
- 兩道金鑰掃描在 repo 上通過；放入假金鑰時失敗且 log 不含金鑰值。
- `npm ci --ignore-scripts` 後 typecheck、Jest、web 打包都正常（乾淨暫存複本）。
- 三個工作流 YAML 都能被 js-yaml 與 PyYAML 解析。

## 沒驗到的

- 沒有在 GitHub 上實際跑過新的 `ci.yml`（本次不 commit、不 push）；`npm audit` 步驟需要連到 npm registry，在 GitHub runner 上才會實際執行。
- 打包資料夾 `dist-ci/`、`dist-e2e/`、`dist-pages/` 目前沒有被 `.gitignore` 排除（只排除了 `dist/`），本機產生後可能被 `git add -A` 帶進 commit；已回報給負責 `.gitignore` 的人。
