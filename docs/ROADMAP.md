# 攤販人生 開發路線圖（ROADMAP）

> 更新：2026-12-03（iPhone 版連上正式資料、管理員登入＋兩步驟驗證實機驗收通過；2026-12-01 對照創辦人規格書 V1.0）｜目前位置：**P1 開發中**（Phase 0 已全部完成，ESLint 2026-12-01 上線），Phase 0.5（需求驗證）可同時開始
>
> 規格 → [APP_SPEC.md](./APP_SPEC.md)｜資料庫 → [DATABASE.md](./DATABASE.md)｜開發流程 → [DEVELOPMENT.md](./DEVELOPMENT.md)｜為什麼 → [ARCHITECTURE_REVIEW.md](./ARCHITECTURE_REVIEW.md)
>
> 創辦人規格書 V1.0（2026-11-30）的 10 階段對到本路線圖哪一段 → [SPEC_V1_RECONCILIATION.md §5](./SPEC_V1_RECONCILIATION.md#5-階段對照表)；V1.0 不採用的寫法 → 同文件 §3

**怎麼用這份文件**
- 一次只做一項。做完：跑 `npm run typecheck`、`npm test`（動到 `supabase/` 再跑 `npm run db:test`）→ 勾選本檔 → 有架構變更就新增 `docs/adr/`。
- 勾選的依據是「驗收」全部達成，不是「程式寫好了」。
- 數字標「待確認」＝未查證的外部事實；「建議值」＝需要創辦人拍板。

```mermaid
flowchart LR
  P0["Phase 0<br/>架構與骨架"] --> P1["P1<br/>臺中擺攤情報"]
  P05["Phase 0.5<br/>LINE 需求驗證"] -. 平行 .-> P1
  P1 -->|上線滿 4 週| P1b["P1b<br/>帳號＋回報"]
  P1b -->|北極星 ≥200<br/>連 4 週成長| P2["P2<br/>認領＋試算"]
  P2 --> P3["P3<br/>活動與祭典"]
  P3 --> P4["P4<br/>場域評價"]
  P4 --> P5["P5<br/>變現"]
```

| 階段 | 一句話 | 進入門檻 |
|---|---|---|
| Phase 0 | 決策、規格、骨架、資料庫、CI | — |
| Phase 0.5 | 不寫程式，先用 LINE 社群驗證需求 | 與 P1 平行 |
| P1 | 臺中擺攤情報 MVP（免帳號） | Phase 0 完成 |
| P1b | Sign in with Apple＋結構化回報 | P1 上線滿 4 週 |
| P2 | 攤商認領名錄、攤位圖合作、成本試算 | 北極星 ≥ 200 且連 4 週成長 |
| P3 | 約 15 個高商機祭典＋截止日提醒 | P2 指標穩定 |
| P4 | 場域評價、攤販經驗、使用者照片 | 審核量能到位 |
| P5 | 變現、贊助、AI 再議 | 有付費需求 |

---

## Phase 0：架構與骨架（本次）

> 依 repo 實際檔案勾選（2026-11-30）。2026-12-01 對照創辦人規格書 V1.0，補一項 ESLint，同日完成並驗證，Phase 0 全部完成。

- ✅ **架構審查**：`docs/ARCHITECTURE_REVIEW.md`（6 個審查面向，事實錯誤與 Blocker 修正）
- ✅ **Claude Code 規則**：`CLAUDE.md`
- ✅ **規格文件**：`docs/APP_SPEC.md`、`docs/ROADMAP.md`、`docs/DESIGN.md`、`docs/DATABASE.md`、`docs/DEVELOPMENT.md`
- ✅ **架構決策紀錄**：`docs/adr/0001-map-stack.md` 至 `0007-read-scaling-and-photos.md`
- ✅ **Expo SDK 58 骨架**：`package.json`（expo ~58.1.0、RN 0.88、React 19.3、TypeScript 6）、路由在 `src/app/`、`@/*` 路徑別名
- ✅ **地圖資產管線**：`scripts/map/build-map-assets.mjs`（`npm run map:build`）→ `assets/maps/taiwan.json`（22 縣市）、`assets/maps/counties/*.json`（22 檔、368 鄉鎮市區）、`assets/maps/index.ts`、`src/types/map.ts`
- ✅ **資料庫 P1 schema＋RLS**：`supabase/migrations/20261130000001`～`…012`（行政區、來源與分類、場地、營業時段、休市、攤位費方案＋組成、招商、收藏、投稿、檢舉、照片、匯入、稽核、查詢視圖與 RPC、管理 RPC、權限）
- ✅ **資料庫修正**：行政區邊界與 `user_roles`／`audit_log`／匯入表移到 `private` schema、工作人員需 MFA（`aal2`）、`venues.legal_basis`、`find_venues`、`healthcheck`、`admin_import_rows`
- ✅ **安全強化**（2026-11-30 安全審查 17 項全部修正，[DATABASE.md](./DATABASE.md) §7、§9）：欄位層級授權（內部欄位不公開）、照片與 Storage 路徑佈局＋公開讀取條件、限流先取鎖（併發不能超過）、每人待審 5 筆、檢舉／照片限流、公開 RPC 輸入上限、草稿不可被探測、審核員也要 MFA、不能審自己的投稿、高可信度與 `legal_basis` 只限 admin、審核欄位由 trigger 寫入＋稽核、`delete_my_account` 擴充、seed 03 必須開旗標、網址只收 https、錯誤碼 `PT404`／`PT409`、縣市／鄉鎮計數視圖
  - 驗收：49 個 mutation 全部被測試抓到（49／49）
- ✅ **Seed**：`01_admin_areas.sql`（22／368／臺中 29 區，由產生器輸出）、`02_reference_data.sql`（參考資料）、`03_demo_taichung.sql`（**示意資料，禁止載入正式環境**；必須 `PGOPTIONS="-c app.allow_demo_seed=on"` 才能載入）
- ✅ **資料庫 SQL 測試**：`supabase/tests/00_supabase_stubs.sql`＋14 個測試檔（10、15、20、25、30、40、42、45、50、55、60、70、80、90；RLS、欄位隱私、MFA、限流、每支 RPC 成功與拒絕案例；25 是與前端共用的正規化測試字串）、`scripts/db/test-local.sh`（`npm run db:test` 全綠）
- ✅ **搜尋正規化前後端一致（ADV-07）**：migration `20261201000001` 讓 `normalize_zh` 明確移除零寬字元（U+200B–U+200D、U+2060、U+FEFF），重算 `venues.search_norm`（不跳版本、不寫稽核）並重建同區同名唯一索引；前端 `normalizeZh` 同步；共用測試字串 `src/lib/__tests__/fixtures/normalize_cases.json` 由 jest 與 `supabase/tests/25_normalize_shared.sql` 各跑一次（[DATABASE.md](./DATABASE.md) §6.10）
- ✅ **App 純函式＋單元測試**：`src/lib/`（normalizeZh、freshness、fee、schedule、datetime、recruitment、findVenues、requestQueue、retry、apiError、searchQuery、contrast、geo、svgPath 等）與 `src/lib/__tests__/`（13 個測試檔）；jest 全部 20 個測試檔通過
- ✅ **CI**：`.github/workflows/ci.yml`（secret 外洩檢查＋**全部文字檔的金鑰格式掃描**、ESLint、typecheck、jest、**web 匯出檢查**（`react-native-maps` 不得進 web 包）、PostGIS 上跑 migration＋SQL 測試）
- ✅ **備份 workflow**：`.github/workflows/db-backup.yml`（每日 03:17 台灣時間，Supabase CLI 固定 3.4.0，備份密碼加密 → 私有 R2（runner 內建 AWS CLI；2026-12-02 起取代 age＋rclone，見 [ADR-0012](./adr/0012-backup-passphrase.md)）；**secrets 未設定前會自動跳過**）
- ✅ **環境設定**：`.env.example`（只放可公開值）、`.gitignore`（`.env` 不入庫）
- ✅ **ESLint**（V1.0 Phase 0「lint／typecheck」，[對照 §1.1](./SPEC_V1_RECONCILIATION.md#11-v10-phase-01-現況2026-12-01)，2026-12-01 完成）：照 SDK 58 `expo lint` 的做法用官方 `eslint-config-expo`（eslint 9.39.5、eslint-config-expo 58.0.4，兩個都固定版本、放 devDependencies），設定檔 `eslint.config.js`（flat config，不關任何規則）；`npm run lint`＝`expo lint .` 檢查整個專案 193 個檔案（產生的地圖資產、打包產物、技能庫、`supabase/` 除外）
  - 驗收：repo 有 ESLint 設定檔；`npm run lint` 0 錯誤（也 0 警告）；CI app job 每次都跑（`npm ci --ignore-scripts` 之後，乾淨安裝實測可跑）；上線時的 10 個錯誤全部改程式修掉，沒有新增 `eslint-disable`（壓制註解仍是 1 處）；[CONSTRAINTS.md](../CONSTRAINTS.md) 新增 `eslint.errors.max`＝0、`eslint.files.min`＝193 與 `floor.no-lint-off`，floor-guard 會自己量；[DEVELOPMENT.md §3.2、§7.3](./DEVELOPMENT.md#32-npm-scripts) 已同步

---

## Phase 0.5：需求驗證（與 P1 開發平行，2 週）

**目的**：App 還沒好之前，先確認攤販真的要「整理好的招商與攤費情報」。

**做法**
- [ ] 建 Google 試算表，欄位直接照 CSV 匯入範本（日後可直接匯入 App，不浪費工）
- [ ] 建 LINE 社群「台中本週擺攤與招商情報」；社群規則禁止頂讓、收訂金、個人電話貼文
- [ ] 每週 2 次人工貼文：「本週可報名／即將截止／攤費更新」，每則附官方來源連結
- [ ] 連結用可計點擊的短網址（服務待選），量測點擊
- [ ] 記錄被問到的問題類型（攤費？截止日？能不能擺某品項？）

**量測**

| 指標 | 怎麼量 | 門檻（建議值，待確認） |
|---|---|---|
| 加入人數 | LINE 社群成員數 | 2 週 ≥ 50 人 |
| 每週點擊 | 短網址點擊數 | 每週 ≥ 20 次 |
| 主動提問／提供資訊 | 人工計數 | 每週 ≥ 5 則 |
| 第 2 週仍互動 | 第 2 週有點擊或發言的人數 | 看趨勢 |
| 最受歡迎資訊類型 | 依連結類型分開統計 | 決定 P1 頁面優先順序 |

**決策**：達標 → 照 P1 進行，試點優先用 Web 版經 LINE 分享；未達標 → 調整族群或資訊類型再試 2 週，**不加功能**。

**隱私**：不蒐集社群成員個資；LINE 社群後台是否提供統計待確認。

---

## P1：臺中擺攤情報（MVP）

**範圍**：臺中市 29 區；地圖入口＋找攤位篩選＋場地詳情（攤費、時段、招商、可信度、合法性、來源）＋搜尋＋本機收藏＋App 內管理模式。一般使用者免帳號。

**公開上線門檻**（[APP_SPEC §2.4](./APP_SPEC.md)）：臺中 ≥ 150 個已發佈、非示意、合法性已查證的場地；其中 ≥ 80% 同時有攤費、時段、招商狀態且 30 天內確認。

**內測**：場地 ≥ 30 筆即可給 LINE 社群少數人試用（不對外宣傳）。

### P1-A 已完成骨架（有程式，**尚未依 APP_SPEC 逐頁驗收**）
- [x] SVG 地圖元件：`src/components/map/TaiwanMap.tsx`、`CountyMap.tsx`、`MapLegend.tsx`
- [x] 場地點位地圖介面：`VenueMap.native.tsx`（react-native-maps）／`VenueMap.web.tsx`（清單＋外部連結）
- [x] 資料層：`src/services/repositories/`（`VenueRepository` 介面、Mock、Supabase 兩實作）、`src/services/query/queryClient.ts`、`src/services/supabase/client.ts`、`src/services/location/`
- [x] 示意資料：`src/data/demo/`（一律標「示意」）
- [x] 場地元件：`src/components/venue/`（攤位費、招商、時段、可信度徽章、收藏鈕、可擺類別、外部地圖連結）
- [x] 共用元件：`src/components/common/`、`src/components/cards/`
- [x] 本機狀態：`src/store/favorites.ts`、`src/store/find.ts`、`src/store/ui.ts`
- [x] 搜尋本機比對：`src/features/search/localPlaces.ts`（縣市、鄉鎮離線可搜）
- [x] 路由檔：5 個分頁 `src/app/(tabs)/`（index、explore、submit、favorites、profile）、`county/[code]`、`district/[code]`、`venue/[id]`、`search`、`about`、佔位 `event/`、`vendor/`

### P1-B 待開發（建議依序；已由程式完成者標 [x]）

**基礎設施（第一週就做）**
- [ ] **創辦人決策**（見本檔最後「決策待辦」）
  - 驗收：repo 公開／私有、只做 iOS＋Web、試點發布方式、埋點存放方式都有結論並記錄
- [x] **App 正式名稱與設定**：`app.json` 名稱「攤販人生」、slug `vendor-life`、scheme `vendorlife`；`web.output` **維持 `single`**（Cloudflare Pages 沒有 `404.html` 時把深層連結交給 `index.html`，`/venue/<id>`、`/county/66000` 才打得開，[DEVELOPMENT.md §2.1](./DEVELOPMENT.md)）；`app.config.ts` 只在有 EAS 環境變數時注入 Android Google Maps key；定位權限文字；範本遺留檔已移除
  - 驗收（2026-11-30）：`npm run typecheck`、`npm test`、`npm run web:export` 通過（CI 也會跑）；web 產物不含 react-native-maps、沒有 `404.html`
- [x] **連接 Supabase 專案**：建立專案（東京區）→ Supabase 帳號開 MFA → 套用全部 migration → 只載 seed 01、02（**03 示意資料禁止載入正式環境**）→ App 帶入 `EXPO_PUBLIC_SUPABASE_URL`／`EXPO_PUBLIC_SUPABASE_ANON_KEY`（iPhone 版經 EAS Update，[ADR-0013](./adr/0013-app-delivery-expo-go.md)）→ 授予創辦人 admin 角色（Actions `grant-first-admin`，[DEVELOPMENT.md §9.2](./DEVELOPMENT.md#92-第一位管理員)）
  - 驗收：App「我的」顯示「正式資料」；Security Advisor 的 RLS 未開、security definer view、search_path 可變三項皆為 0；anon 讀不到 `private` schema；counties = 22、districts = 368
  - 進度（2026-12-01）：✅ 東京區專案已建立（第一個建在孟買，已改建）；✅ 以 GitHub Actions 套用 15 支 migration＋種子 01、02（Session pooler 連線、不放存取權杖，[ADR-0011](./adr/0011-ci-deploy-without-access-token.md)）；✅ 正式環境唯讀健康檢查通過：縣市 22、鄉鎮市區 368（臺中 29）、行政區界 390、參考資料已載入、示意資料 0、public 表全開 RLS、anon／authenticated 讀不到 `private`、`db advisors` 安全檢查（與 Security Advisor 同一套 SQL 規則）RLS／security definer view／search_path 皆為 0。尚未完成：Supabase 帳號開 MFA、App 填入 `EXPO_PUBLIC_*` 連上正式資料、授予創辦人 admin 角色；Auth 設定類提醒只在 Dashboard 看得到，需人工看一次
  - 進度（2026-12-02）：✅ 創辦人回報 Supabase 帳號已開 MFA；✅ 程式就緒：iPhone 版經 GitHub Actions 推 EAS Update 到 Expo Go、打包前擋 secret key（`app-preview.yml`、公開金鑰閘門測試 31 項）；✅ `grant-first-admin` 模式（SQL 測試 85、離線測試、刻意改壞 16 處都會失敗）。待創辦人設定：關閉公開註冊、建立帳號、`EXPO_PUBLIC_SUPABASE_ANON_KEY` 與 `EXPO_TOKEN`；之後由 Claude 執行指定管理員與第一次推送
  - 進度（2026-12-03）：✅ 創辦人完成上述設定，iPhone 的 Expo Go 已登入；✅ 正式環境執行 `grant-first-admin` 成功（先自動確認公開註冊已關閉；帳號建立時間與創辦人建立的時間相符，紀錄沒有 Email 或 ID）；✅ `app-preview` 的 `init` 建立 EAS 專案，專案 ID 寫進 `app.json`（不寫 `owner`，SDK 53 起不需要）。待驗：第一次推送後 iPhone 打開，「我的」顯示「正式資料」
  - 驗收結果（2026-12-03）：✅ CI 通過後自動推送 EAS Update（正式資料），創辦人用 iPhone 的 Expo Go 打開、照步驟完成並回報成功；✅ 唯讀健康檢查（新增工作人員一項）全過：行政區、參考資料、示意資料 0、RLS、`private`、安全檢查照舊，管理員 1 位、全部完成兩步驟驗證（只有連上正式資料庫才完成得了）。網頁預覽維持示意資料（ADR-0013 §4）
- [x] **備份啟用**：iPhone「密碼」App 產生備份密碼 → 建私有 R2 bucket `vendorlife-backup`＋只限該 bucket 的 R2 API 權杖 → GitHub Secrets 加 `BACKUP_PASSPHRASE`、`R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`（資料庫連線兩項與部署共用；[ADR-0012](./adr/0012-backup-passphrase.md)、[DEVELOPMENT.md §9.3](./DEVELOPMENT.md#93-每日備份)）
  - 驗收：手動觸發 `DB Backup`（`backup`）成功、R2 出現加密檔；接著 `restore-drill` 成功；Actions 頁面與 artifact 都沒有 dump
  - 驗收結果（2026-12-02）：✅ `backup` 成功——dump 63 張表 888 列（PostgreSQL 17.12）、加密後 442,150 位元組上傳 R2 `daily/`，上傳後確認存在且大小一致；✅ `restore-drill` 成功——從 R2 下載、用 `BACKUP_PASSPHRASE` 解密、還原 `public`、`private` 28 張表 886 列逐表一致；✅ 兩次執行的 artifact 數皆為 0，紀錄只有檔名、大小與筆數。過程中修正：R2 權杖原本選成唯讀（dump 前的權杖檢查已能分辨）；Ubuntu 套件庫的 rclone 1.60 與 R2 不相容，改用 runner 內建 AWS CLI（[ADR-0012](./adr/0012-backup-passphrase.md)）
- [ ] **保活排程**：Cloudflare Worker cron 每天 2 次呼叫唯讀 `healthcheck()`；（選用）UptimeRobot 監測同一端點當可用性告警（免費條款待確認）
  - 驗收：連續 7 天每天都有成功紀錄；專案未被暫停
  - 進度（2026-12-04）：✅ **GitHub Actions 的 `Keepalive`**（ADR-0002 §8 的備援，先頂著）：台灣時間每天 11:43、23:43 呼叫 `healthcheck()`，用 App 推送已經設定好的公開金鑰與專案代碼（不用新增 Secret）；連不上、金鑰被拒、縣市數不是 22 時紅燈並寫明下一步，連不上與 5xx 指數退避重試、金鑰錯不重試；紀錄不印網址與金鑰；離線自我測試 65 項（刻意改壞 14 處都抓到）＋手動觸發一次正式環境（[DEVELOPMENT.md §9.5](./DEVELOPMENT.md#95-保活)）。**待驗**：連續 7 天每天都有成功紀錄（約 2026-12-11 可勾選）。Cloudflare Worker 改為選用（不受 GitHub「公開 repo 60 天沒有 commit 會停用排程」影響，想多一層保險再設定）

**App 畫面（依 [APP_SPEC §4](./APP_SPEC.md) 各頁驗收）**

> 各頁程式都已存在；未勾選者只差 APP_SPEC 驗收（多數要 iPhone 實機，見「品質與發布」）。已完成的部分：縣市／鄉鎮件數改由 DB 計數視圖彙總（`v_county_venue_counts`、`v_district_venue_totals`）；非試點縣市「資料建置中」空狀態（不查件數、畫面沒有「0」）；錯誤分類與白話訊息（`src/lib/apiError.ts`）；招商實際狀態（已過截止顯示「已截止」）；卡片攤費兩種格式；搜尋 100 字截斷。
- [x] **App 外殼收尾**：5 分頁（地圖／找攤位／投稿／收藏／我的）、Providers、暗色模式、離線橫幅、示意橫幅（2026-12-04 完成網頁版驗收；iPhone 飛航模式併入下方 iOS 實機驗收）
  - 驗收：5 個分頁可切換；系統切暗色時全部頁面可讀；飛航模式顯示離線橫幅
  - 進度（2026-12-04）：✅ **離線橫幅**（[ADR-0016](./adr/0016-offline-banner.md)、DESIGN §5.10）：expo-network 接 TanStack 的 `onlineManager`，離線時查詢立刻失敗、不重試、不暫停（原本 iPhone 重試約 7 秒才失敗、網頁版搜尋「場地」一直轉圈）；每個 `Screen` 標題列下方一條橫幅（「更新於 今天 14:20」、重試、還是離線時說「還是沒有連上網路」），恢復連線自動重抓並收起；手上有資料就照常顯示，沒有資料才全頁「目前離線」；搜尋頁離線時縣市與鄉鎮市區照常可搜、場地說明要連上網路；無限捲動失敗時不自動抓下一頁（避免離線無限迴圈）。jest 新增 62 項（共 2899），e2e `offline.spec.ts` 5 項 × 390／320 兩種寬度（含 live region、44pt、320 寬不左右捲動；完整 e2e 168 項全過），iOS 打包通過。**待驗**：iPhone 實機飛航模式（系統事件、VoiceOver 唸出），併入下方 iOS 實機驗收。
  - 進度（2026-12-04）：✅ **示意橫幅**（APP_SPEC §3.4、DESIGN §5.8）：示意資料模式（網頁預覽、本機開發）每一頁最上方常駐「目前顯示示意資料，並非真實場地資訊」，在網路橫幅上面、離線時不會跟著跳；同一件事一頁只說一次（拿掉首頁與找攤位標題旁的徽章，清單與場地頁的示意說明改成只在正式資料混到示意場地時出現）；正式資料不顯示。e2e `demo-banner.spec.ts` 6 項 × 390／320（分頁、堆疊頁、搜尋都有一條且在標題上方、離線時位置不變、一行放得下、深淺色對比度）。
  - 驗收結果（2026-12-04，網頁版）：✅ 5 個分頁可切換（`demo-banner.spec.ts` 從地圖依序點過找攤位、投稿、收藏、我的再切回地圖）；✅ 系統切暗色時全部頁面可讀——新增 `theme.spec.ts` 掃描 11 個主要頁面的每一段文字，深淺色都達 WCAG AA（一般 4.5:1、大字 3:1；對照組證明檢查器抓得到看不清楚的字）；✅ 斷網顯示離線橫幅（`offline.spec.ts`）。iPhone 實機（飛航模式、VoiceOver）併入下方「iOS 實機驗收」
- [x] **請求佇列與本機持久化**：`src/lib/requestQueue.ts`（全域併發 2，有測試）；TanStack persister 用 `expo-sqlite` kv（`src/services/storage/`：WAL、`busy_timeout`、3 次退避重試），Web 用 localStorage；只持久化白名單 query、保留 7 天。收藏改存同一資料庫檔的獨立 `favorites` 表（一個場地一列，[ADR-0009](./adr/0009-favorites-storage.md)）
  - 驗收：單元測試證明同時最多 2 個請求、kv 的 PRAGMA 與重試；「重開 App 後快取與收藏仍在」併入下方 iOS 實機驗收
- [x] **首頁地圖**（§4.1，2026-12-04 完成網頁版驗收；冷啟動 2 秒、VoiceOver 併入下方「效能與無障礙驗收」與「iOS 實機驗收」）
  - 驗收：冷啟動 2 秒內可點；iPhone SE 寬度可點中連江、金門、嘉義市、新竹市；件數 < 10 不顯示數字
  - 驗收結果（2026-12-04，網頁版，e2e `home-map.spec.ts` 11 項 × 390／320 兩種寬度）：✅ 地圖上真的點中連江（馬祖插圖框）、金門、嘉義市、新竹市，另加基隆市代表點外 20pt；chip 也都點得到；✅ 每個畫出來的縣市名稱、縣市圖的區名，每一個字點下去都進那個縣市／區；✅ 件數 < 10 不顯示、非試點顯示「建置中」；✅ 減少動態效果時沒有放大動畫（另有對照組）；✅ 斷網又清掉快取時地圖照常顯示、點得進縣市頁
  - 驗收時發現並修正：① 首頁地圖沒有出處標示（縣市頁有），補在地圖下方；② 320 寬時基隆市等小縣市的放大點擊區半徑只有約 8pt（固定 SVG 長度），改成換算後螢幕直徑 ≥ 44pt，跟旁邊縣市重疊時離誰的代表點近就算誰；③ 點名稱會進錯地方——「嘉義縣」的名稱整個壓在嘉義市上（點「嘉義縣」進嘉義市）、「新北」的名稱一半在臺北市、縣市圖的「大甲區」畫在大安區。根本原因是代表點用重心：地圖產生器改用「離邊界最遠的內部點」重新產生資產，名稱整個字的範圍另外加點擊範圍；全台圖上被別的縣市標記蓋到的名稱不畫（目前只有苗栗縣，仍可點形狀或 chip）；④ 離線又沒有快取時說「目前沒有收錄場地的縣市」（把不知道說成沒有），改說「場地數未取得，地圖仍可點選縣市」；⑤ 非試點 chip 只有名稱，補小字「建置中」；⑥ 試點 chip 用「已選取」狀態強調，VoiceOver 會唸「已選取」，改成只用顏色強調（[DESIGN §6.1](./DESIGN.md)）
- [x] **地圖標記與底部資訊卡**（V1.0 DESIGN「地圖頁」，[對照 §1.1](./SPEC_V1_RECONCILIATION.md#11-v10-phase-01-現況2026-12-01)，2026-12-01 完成網頁版驗收）：首頁每個縣市一個彙總標記＋時段篩選 chip＋底部摘要卡（各時段件數、前 3 個場地、「看臺中市」帶篩選進縣市頁）、地圖／清單切換、「附近」結果放同一張底部卡；縣市頁每個場地一個標記（太近的先合成群聚、點一下放大）＋場地摘要卡（營業時間、攤位費、招商、合法性、可信度、免責、「查看詳情」）；投影改由產生器輸出參數、`src/lib/mapProjection.ts` 計算（80 筆 d3 驗證座標）；類別依營業時段 `session_type`
  - 驗收：點標記 → 底部卡片（名稱、時段、攤費、「示意」標籤）→ 點卡片進詳情；選取中的標記不只靠顏色區分；篩選「早市」時同時有早市與黃昏市場的市場也出現；觸控目標 ≥ 44pt；手機尺寸實際瀏覽器驗證（Web）＋ iPhone Expo Go 驗證（Apple 地圖部分，併入下方 iOS 實機驗收）
  - 驗證（2026-12-01）：Jest（`mapProjection` 192、`mapMarkers` 22）；e2e `e2e/map-markers.spec.ts` 在 390／320 兩種寬度全過（全套 84 個）；另用瀏覽器實測「早市」與「黃昏市場」篩選都列出同時有兩種時段的東區公有零售市場。**未驗**：iPhone Expo Go 實機（Apple 地圖部分），併入下方「iOS 實機驗收」
- [x] **縣市頁**（§4.2，2026-12-04 完成網頁版驗收）：非試點「資料建置中」空狀態與「看臺中試點」；試點縣市的區清單只列有資料的區（依場地數排序），0 筆的區收合成「其他 N 區尚無資料」（篩選分類時「其他 N 區沒有「夜市」」）；「在臺中市找攤位」按鈕
  - 驗收：臺中顯示 29 區且名稱與 seed 一致；非試點縣市畫面沒有「0」；0 筆的區預設收合；點區名或地圖區塊都能進鄉鎮頁（e2e `county-districts.spec.ts`、`county-nonpilot.spec.ts`）
  - 順手修正：件數重新整理失敗（例如離線按重試）時，縣市頁的區件數與鄉鎮市區頁的磚數字會突然消失（TanStack Query 失敗後 `status` 變成 error 但資料還在，畫面卻用 `isSuccess` 判斷）。改成手上有資料就顯示（ADR-0016 先看資料），`offline.spec.ts` 新增兩項，改回舊判斷時會失敗。iPhone 實機（VoiceOver 念「已收合／已展開」）併入下方 iOS 實機驗收
- [x] **鄉鎮市區頁**（§4.3，2026-12-04 完成網頁版驗收）：四個時段分類磚（依 `session_type`）＋清單；地圖模式見下方「地圖模式」
  - 驗收：磚數字等於點磚後的清單筆數（SQL 測試 67、Jest、e2e 逐區逐磚）；「其他」磚以不重複場地計數（`other_venue_count`，migration `20261204000004`）；同時有早市與黃昏市場的市場兩個磚都出現
- [x] **場地詳情**（§4.4，2026-12-04 完成網頁版驗收；iPhone 實機併入下方 iOS 實機驗收）：時段、攤位費、招商、合法性、可信度、來源、免責、導航、回報更正
  - 已完成：**攤位費保守估算**（創辦人核准，[ADR-0010](./adr/0010-fee-estimate-rule.md)，migration `20261201000002`）：任一租金無法換算每營業日（按檔、一次性、按度、按燈、按營業額）就不給估算，改顯示原始租金與「無法換算每營業日」；「另有抽成」只看百分比計價的抽成；前後端共用 35 個案例（`fee_cases.json`，jest＋`65_fee_shared.sql`）；網頁 e2e `e2e/fee.spec.ts`
  - 已完成：**底部固定行動列**（2026-12-04，APP_SPEC §4.4 第 10 項、DESIGN §5.12）：導航（iOS Apple 地圖、其他 Google 地圖）｜電話｜報名或官網或社群｜收藏，沒有資料的不放；招商截止後「報名」換「官網」，暫停營業不放「報名」，已歇業不放「導航」「報名」；收藏只在行動列；「回報錯誤」移到頁面最下面，按了在按鈕下方說明（原本的 `Alert` 在網頁版按了沒反應）。jest `venueActions` 33 個＋網頁 e2e `e2e/venue-action-bar.spec.ts`（390／320 寬度，含「最後的按鈕不被行動列擋住」，刻意改成疊在內容上會失敗）＋統計 e2e（導航、報名、電話的 `outbound_click`）。**未驗**：iPhone 實機（Home 指示條上方留白、VoiceOver、Apple 地圖開啟）
  - 待確認（創辦人）：沒有租金項目的方案（抽成＋清潔費、只有管理費）目前仍照其他定期費用估算
  - 驗收：押金與抽成不併入每日估算且附換算假設；截止已過不顯示「招商中」；固定免責文字出現在攤費與招商區塊
  - 驗收結果（2026-12-04，e2e `venue-detail.spec.ts` 11 項，390／320）：✅ 押金自成一組、標「可退還」，抽成與報名費另列，估算只算日租（大里夜市「約 NT$700–900／營業日」、西屯市集「約 NT$600／營業日」），估算下面一定有說明（jest：與 DB 共用的 35 個案例每個方案都有）；✅ 跨午夜寫「翌日」，手機設成美國時區也用台灣時間判斷（週四 00:29 營業中、00:30 收攤，週五凌晨不算，週六 17:30 開市）；✅ 農曆時段不判斷營業中；✅ 招商截止前、後，清單卡片與場地頁同一個狀態，截止後加說明；✅ 攤位費與招商各有整段免責（沒有招商資料也有）；✅ 合法性、可信度徽章都有圖示＋文字，不同類別顏色不同；✅ 手機裡存的網址不是 https:// 時，官網、社群、報名都不當成連結；✅ 飛航模式下重新開 App，看過的場地照常顯示並說是幾點的資料，沒看過的說還沒存過
  - 驗收時發現並修正：**App 從背景回來不會重新讀取資料**。`_layout.tsx` 把「App 回到前景」交給 TanStack Query（本意是重抓過期資料），但查詢預設把 `refetchOnWindowFocus` 關掉了，所以從來沒有重抓。後果：清單開著、App 放到背景跨過招商截止，回來後卡片一直是「招商中」，點進去場地頁卻是「已截止」（場地頁用共用時鐘當場算）。改成回到前景時重抓超過 5 分鐘的資料（[ADR-0006](./adr/0006-offline-cache-and-request-control.md) §3），Jest 2 項＋e2e 1 項（改回關掉時都會失敗）。仍有的限制：App 一直開在清單畫面、剛好跨過截止時，卡片最晚在下次回到前景或重新打開清單時才換
  - 規格與實作不一樣的地方（這次沒改，之後再決定）：「怎麼算的？」規格寫可展開，實作直接列出；合法性徽章點了沒有說明 sheet（未查證的說明直接寫在徽章下方）；手機版位置卡片沒有小地圖（地址＋地圖 App 按鈕）；資料來源區只列一筆來源，沒有發布單位、擷取日期與連結；可信度徽章的 VoiceOver 念「官方確認，9 天前確認」，不是 §5.4 寫的「可信度：官方確認，2026 年 11 月 2 日確認」；「位置為行政區中心」的說明沒有接上（目前沒有任何寫入路徑會產生這種位置）
- [x] **找攤位篩選**（§4.5）：星期、距離（5／15／30／50 km）、攤費上限（500／1,000／2,000）、可擺類別、只看招商中；Repository `findVenues()` 對應 `find_venues`，Mock 同邏輯（`src/lib/findVenues.ts`）；每頁 20 筆
  - 驗收：Mock 與 SQL 對同一組示意資料的語意一致（jest＋`supabase/tests/90_find_venues.sql`）；拒絕定位隱藏距離；座標小數 ≤ 3 位（單元測試）。實機手感併入 iOS 實機驗收
- [x] **地圖模式**（§4.3、§4.5，2026-12-04 完成網頁版驗收；拖動地圖併入下方 iOS 實機驗收）：找攤位的清單／地圖共用同一查詢結果；鄉鎮頁地圖用 `venues_in_bbox`（debounce 400ms、量化 bbox、單一請求）；標記上限 150、靜態圖示
  - 驗收：切換清單／地圖不發新請求；拖動地圖同時最多 1 個請求
  - 驗收結果（2026-12-04）：✅ 找攤位與鄉鎮市區頁切到地圖再切回清單，資料層呼叫一次都沒有多，地圖列出的場地＝清單的場地（e2e `map-mode.spec.ts`，390／320；示意資料模式用請求紀錄數呼叫，一次呼叫＝正式版一個 RPC，見 `src/services/repositories/requestLog.ts`）。拖動地圖：網頁版沒有互動地圖、不發範圍查詢；手機上「停 400ms 才回報範圍（`VenueMap.native`）、範圍量化到小數 2 位、新的範圍請求取消舊的」由程式與 Jest（`supabase.test.ts`「地圖 bbox 同時只允許 1 個」）保證，**iPhone 實機拖動待驗**
- [x] **搜尋**（§4.6，2026-12-04 完成網頁版驗收；iPhone 飛航模式併入下方 iOS 實機驗收）：台／臺互通、縣市／鄉鎮／場地分組、不存搜尋紀錄
  - 驗收：「台中」「臺中」「台 中」都找到臺中市；飛航模式可搜縣市與鄉鎮
  - 驗收結果（2026-12-04，e2e `search.spec.ts` 15 項＋`offline.spec.ts` 搜尋 2 項，390／320）：✅「台中」「臺中」「台中市」「台 中」「台　中」（全形空白）都找到臺中市且排第一；✅「東區」4 個東區都標縣市，場地也標「臺中市東區」；✅ 每組先 5 筆＋「顯示全部 N 個…」；✅ 找不到時「找不到「關鍵字」」＋建議＋「去找攤位篩選」「沒收錄？看投稿說明」，換關鍵字還在查時顯示載入中、不先說找不到；✅ 快速輸入只送最後一次（頁面時間停住，每個字隔 300ms 都不送，最後一個字滿 350ms 才送一次）、只有空白不送、貼上 130 字只送前 100 字；✅ 搜尋字不寫進手機的查詢快取；✅ 離線時縣市與鄉鎮照常可搜，本機也找不到的字不說「找不到」
  - 驗收時發現並修正：① **場地被縣市與區名擠掉**：`search_places` 在同一個符合程度裡依縣市 > 區 > 場地排序、上限 50 筆，App 又只拿場地那幾列，搜「市」「區」這種常見字時場地一筆都拿不到。新增只搜場地的 `search_venues`（migration `20261204000005`，SQL 測試 21：34 項＋3 項錯誤，故意改壞 12 處全抓到；`search_places` 留給舊版 App），App 改用它；② 縣市與鄉鎮市區的本機結果以前截到 40／80 筆，搜「區」有 170 個區卻只列 80 個，改成全部列出（收合時只畫 5 筆）；③ 每組都先 5 筆（以前只有鄉鎮市區收合、先 6 筆）；④ 空狀態照規格（以前只寫「找不到結果」、沒有去處），三組都沒有結果時不再另外列一個空的「場地」組；⑤ 換關鍵字時，上一個字沒有結果的話，新的字還在查就先顯示「找不到「新的字」」（例：先搜不到東西再搜「夜市」，有 3 個夜市卻先說找不到；慢網路時會停好幾秒）。根本原因是查詢中暫時沿用上一個字的結果（避免畫面閃爍），「沒有」也被沿用；改成查詢中一律當作還不知道，顯示載入中
- [x] **收藏**（§4.7，2026-12-04 完成網頁版驗收；iPhone 實機（SQLite、飛航模式、觸覺）併入下方 iOS 實機驗收）：本機 SQLite，Web 用 localStorage
  - 已完成（[ADR-0009](./adr/0009-favorites-storage.md)）：一個場地一列、讀取失敗不當成沒有收藏、舊資料搬移、寫入失敗只撤回那一次、上限 200 筆；畫面：讀取中／讀取失敗時收藏按鈕停用、收藏分頁讀取失敗顯示「重試」、寫入失敗顯示「收藏沒有存成功，請再試一次」（jest＋網頁 e2e）
  - 驗收：收藏不發網路請求；重開 App 與飛航模式仍在；下架場地顯示「已下架」（2026-12-03 完成：暫停營業、已歇業另外標示，查不到的不標；Jest＋網頁 e2e，[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十一）
  - 驗收結果（2026-12-04，e2e `favorites.spec.ts` 多 4 項，390／320）：✅ 收藏分頁先打開、再從找攤位點進場地頁按收藏、取消收藏，資料層呼叫與瀏覽器網路請求都是 0；回到收藏分頁才查最新狀態，只查新加的那一個、一次，在收藏分頁移除不重查；✅ 收藏後重開 App 仍在；飛航模式下重開 App 照收藏時存的名稱與地區列出，說「有 1 個收藏沒讀到最新狀態…」、不標營業狀態（不把沒查到說成已下架），點進去是手機裡存的場地頁；✅ 逐格量收藏圖示的倍率：一般設定加入收藏放大到 1.25 倍再彈回、取消收藏不彈跳，開啟「減少動態效果」完全不縮放；✅ 網頁版（localStorage）9 項全過
  - 驗收時發現並修正：① **收藏分頁開在背景時，按收藏會馬上查一次伺服器**（收藏分頁打開過就一直掛著，場地頁按收藏時它跟著重畫、查最新狀態）。改成只有收藏分頁在畫面上才查（`useIsFocused`），回到收藏分頁時新加的或過期的才查。② **收藏分頁的文字與規格不同**：頂部說明改回規格的「收藏只存在這支手機，刪除 App 會一起刪除。」（原本寫「登入功能推出後可同步」，P1 沒有帳號，不先承諾）；空狀態說明改成「在場地頁按收藏，資料只存在這支手機。」、按鈕從「去地圖找場地」改成規格的「去找攤位」。③ **收藏彈跳與 DESIGN §7 不同**：取消收藏也會跳，改成只有加入收藏才跳；時長 110→120ms、彈回 damping 8→12、加入收藏的觸覺改成 `success`（取消收藏用輕觸）；規則抽成純函式 `favoritePressFeedback`（jest 4 個）。刻意改壞重打包：背景照查、取消也彈跳各自讓對應的 e2e 失敗；拿掉「減少動態效果」判斷只有 jest 會失敗（Reanimated 本身也會擋，畫面上仍不彈跳），連 Reanimated 的保護一起拿掉，e2e 量到 1.25 倍而失敗
  - 規格與實作不一樣的地方（這次沒改，之後再決定）：規格寫「左滑或長按移除」，實作是每一列右邊的垃圾桶按鈕（建議保留：看得到、VoiceOver 也按得到，隱藏手勢新手找不到）；規格寫收藏清單用 §4.0 場地卡片，實作是精簡的一列（名稱、地區、示意與營業狀態徽章）：收藏存的是名稱與地區的快照，離線也列得出來，卡片上的時段與攤費要連網讀；App 開著時才去改「減少動態效果」，要重開 App 才生效（Reanimated 在啟動時讀一次系統設定）
- [ ] **我的＋關於**（§4.9）：資料模式、圖資出處、免責全文、政策連結、清除快取、頁面底部的管理員入口（「本機資料」的匿名統計開關與重設 ID 已完成；2026-12-04 完成「清除快取」「清除收藏」，各自在畫面內確認，jest＋網頁 e2e `e2e/local-data.spec.ts`；剩政策連結，等隱私權政策頁與聯絡 Email）
  - 驗收：圖資標示文字與 `attribution.ts` 一致；清除快取不清收藏（✅ 2026-12-04）
- [ ] **投稿說明頁**（§4.8.1）：收錄規則、不收什麼、目前聯絡管道
  - 驗收：P1 不寫入任何伺服器資料；從場地頁進來時外部連結帶入場地名與 short_id

**管理（創辦人用 iPhone 維護資料）**
- [x] **管理員登入＋MFA**：Email＋密碼＋TOTP（`aal2`），session 用 `expo-secure-store` 加密，不提供註冊（審核員 P1b 同一套登入，也要 TOTP）
  - 驗收：App 內可註冊 TOTP 並以 `aal2` 登入；沒有 `aal2` 時 `is_admin()`／`has_role('moderator')` 為 false、管理寫入被拒（SQL 測試 45 已涵蓋）
  - 進度（2026-12-02）：✅ 程式完成，只在 iOS／Android（「我的」底部「管理員登入」；TOTP 交給 iPhone「密碼」App；session 每次寫入用新的 AES-256 金鑰加密、金鑰放鑰匙圈）；✅ Jest、Playwright（網頁沒有入口）、iPhone 13／SE 寬度截圖。**未驗**：真機＋正式 Supabase 的登入與 TOTP 註冊（等 [ADR-0013](./adr/0013-app-delivery-expo-go.md) 的 Expo Go 推送）
  - 驗收結果（2026-12-03）：✅ 創辦人的帳號設為管理員（正式環境 `grant-first-admin`）；✅ iPhone 的 Expo Go 實機完成 Email＋密碼 → 註冊 TOTP（存進「密碼」App）→ 管理模式；✅ 伺服器端佐證：健康檢查顯示管理員 1 位、全部完成兩步驟驗證
- [ ] **App 內管理模式**（§4.10 第 1–6 項）：管理首頁（上線門檻進度）、待更新清單、仍正確、編輯攤費、下架、拖曳 pin、新增場地；缺的管理 RPC 先補 migration＋SQL 測試
  - 驗收：「仍正確」只改確認時間、來源與可信度（依確認方式），內容欄位不動；改攤費後舊方案保留且期間不重疊；每次寫入都有 `audit_log`
  - 進度（2026-12-03）：✅ **管理首頁**（上線門檻進度，`admin_dashboard_stats`）與 ✅ **新增場地**（`admin_create_venue`：確認方式必選、自動建來源、未查證只能存草稿；地圖點選／用目前位置／貼上座標）程式完成；SQL 測試 88、Jest、Playwright（網頁導回首頁）、手機寬度排版截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md)）。**未驗**：iPhone 實機（地圖、定位、建立流程）。還沒做：待更新清單、仍正確、編輯攤費、下架、拖曳 pin
  - 進度（2026-12-03 第二批）：✅ **場地清單**（`admin_list_venues`：每個場地標出營業時段／攤位費／招商缺不缺、要不要更新，可只列要補的，篩選在伺服器分頁前做）、✅ **場地管理頁**、✅ **新增營業時段**（`admin_add_session`：營業日整理成固定寫法、跨午夜由伺服器判定、重複時段擋下）程式完成；SQL 測試 89、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充二）。**未驗**：iPhone 實機。下一步：攤位費（先做「有電／有水／限制」migration，再做 App 新增攤費），然後招商
  - 進度（2026-12-03 第三批）：✅ **新增攤位費**（`admin_add_fee_plan`：方案名稱＋品項範圍；費用項目一項一項加，抽成只填百分比、押金可選可不可以退；有沒有電、水三選一，預設「不知道」；限制與尺寸；同名同品項的現行方案擋下；送出前用公開場地頁的寫法預覽）與場地管理頁的攤位費清單程式完成；正式資料庫已套用 `20261203000003`～`…004`；SQL 測試 61、87、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充三）。**未驗**：iPhone 實機。還沒做：改價（`admin_replace_fee_plan`）、招商、待更新清單、仍正確、下架、拖曳 pin
  - 進度（2026-12-03 第四批）：✅ **新增與更新招商資訊**（`admin_add_recruitment`／`admin_update_recruitment`：六段表單；日期照公告抄，民國年、沒寫年份、「下午5點」都看得懂，截止拆成「報名結束日＋幾點」；「更新這筆」原地更新、帶版本號，別人先改過就擋下，內容不改送出＝重新確認；同一場地內容完全相同的擋下；送出前用公開場地頁的元件預覽）與場地管理頁的招商清單程式完成；正式資料庫已套用 `20261203000005`；SQL 測試 84、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充四）。上線門檻的三項（時段、攤位費、招商）App 內都能補了。**未驗**：iPhone 實機。還沒做：改價（`admin_replace_fee_plan`）、刪除招商、待更新清單（以事實為單位）、場地／時段／攤費的仍正確、下架、拖曳 pin
  - 進度（2026-12-03 第五批）：✅ **確認資料仍正確**（`admin_confirm_fact`：場地管理頁「資料完整度」卡片的按鈕；場地基本資料、營業時段、攤位費、招商列成勾選清單，預設不勾，選一次確認方式套用到勾選的每一筆，一筆一筆送、結果逐筆列出；內容欄位一個都不動，只換來源、可信度（電話／現場＝近期確認、官方公告＝官方確認）與確認時間；帶版本號，打開後被改過或剛剛已經確認過的那一筆擋下；已結束的時段、攤位費不列）程式完成；正式資料庫已套用 `20261203000006`；SQL 測試 83、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充五）。內容沒變的資料不必重新輸入，一通電話問完就能勾選確認。**未驗**：iPhone 實機。還沒做：改價（`admin_replace_fee_plan`）、待更新清單（跨場地、以事實為單位，`admin_stale_facts`）、下架、拖曳 pin、刪除招商。網頁版打包含管理畫面的問題（web JS 用到預算約 97%）同日處理：平台分流移到畫面元件，網頁 JS 少約 25 萬 bytes、網頁一打開就載入的程式不再有管理功能（[ADR-0003](./adr/0003-admin-in-app.md) 修訂紀錄）
  - 進度（2026-12-03 第六批）：✅ **修改攤位費**（`admin_replace_fee_plan`：場地管理頁每個現行、還沒開始的方案有「修改這個方案」；先選「價錢或條件改了」（改價：舊價錢留著當紀錄、到生效日前一天，生效日可以是過去、最晚一年內）或「原本就填錯了」（更正：填錯的換掉、期間不變）；內容與新增同一張表單、同一套檢查；內容沒變、期間重疊、打開後被改過都擋下）與 ✅ **公開場地頁只顯示目前有效與未來生效的方案**（未來的標「自 X 起調整」）程式完成；正式資料庫已套用 `20261203000007`；SQL 測試 82（9 個突變全抓到）、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充六）。上線門檻的三項裡，攤位費可以新增、改價、更正、確認仍正確了。**未驗**：iPhone 實機。還沒做：待更新清單（`admin_stale_facts`）、營業時段的結束與修改、下架、拖曳 pin、刪除招商
  - 進度（2026-12-03 第七批）：✅ **待更新清單**（`admin_stale_facts`：管理首頁的新按鈕；跨場地列出該重新確認的資料，最久沒確認的在前；時段、攤位費 30 天、招商 14 天、場地基本資料 365 天，已結束的不列，已截止／已額滿的招商只列最近一筆、超過 30 天才列；依類別篩選、一次 30 筆；點一下到場地管理頁確認或修改，回來就少一筆）程式完成，管理首頁的「待更新」數改成數同一份（原本時段用 90 天，跟場地清單對不起來）；正式資料庫已套用 `20261203000008`；SQL 測試 81（31 個突變全抓到）、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充七）。**未驗**：iPhone 實機。還沒做：營業時段的結束與修改、下架、拖曳 pin、刪除招商、編輯場地基本資料
  - 進度（2026-12-03 第八批）：✅ **修改／結束營業時段**（`admin_replace_session`：場地管理頁每個現行、還沒開始的時段有「修改／結束這個時段」；先選「時間或營業日改了」（從某天起改：舊時間留著當紀錄、到生效日前一天，生效日可以是過去、前後一年內）、「原本就填錯了」（更正：填錯的換掉、期間不變）或「這個時段不開了」（結束：只填最後一天營業與確認方式，只能提早）；內容與新增同一張表單、同一套檢查；內容沒變、一樣的時段期間重疊、打開後被改過都擋下）與 ✅ **公開場地頁只列目前有效與未來才開始的時段**（未來的標「自 X 起」、有結束日的寫「到 X 為止」，已結束的不列；地圖摘要卡同一套）程式完成；正式資料庫已套用 `20261203000009`；SQL 測試 91（42 個突變全抓到）、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充八）。上線門檻的三項（時段、攤位費、招商）都能在 App 新增、修改、確認仍正確了。**未驗**：iPhone 實機。還沒做：下架、拖曳 pin、刪除招商、編輯場地基本資料
  - 進度（2026-12-03 第九批）：✅ **修改基本資料**（`admin_update_venue`：場地管理頁「修改基本資料」；名稱、類型、合法性、地址、管理或主辦單位、官方網站、社群專頁一頁改完，確認方式必選、自動建來源、確認時間＝現在；網址只收安全的 https；已公開的場地不能把合法性改回「未查證」；內容沒變、同區同名、打開後被改過都擋下）、✅ **發佈／改回草稿**（`admin_set_venue_status`：場地管理頁最下方的「公開狀態」卡片，按下去先確認；合法性未查證不能發佈、上層沒公開不能發佈、還有公開的下層不能改回草稿；只改狀態，不算確認資料）與 ✅ **場地頁「社群專頁」按鈕**（開啟前記 `outbound_click`）程式完成；正式資料庫已套用 `20261203000010`；SQL 測試 92、Jest、Playwright（網頁導回首頁、社群專頁的點擊紀錄不含網址）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充九）。草稿在 App 裡就能發佈了，不用再請 Claude 改資料庫。**未驗**：iPhone 實機。還沒做：下架（暫停營業、已歇業、誤建）、拖曳 pin（改位置）、刪除招商、別名與簡介
  - 進度（2026-12-03 第十批）：✅ **只改錯字（不算重新確認）**（`admin_fix_venue_typo`：「修改基本資料」先選「查證後修改」或「只改錯字」；只改錯字只能改名稱、地址、管理或主辦單位的字，不能新增或清空，來源、可信度、確認時間維持原本的；切換方式不清掉打過的字，存不了的修改當場列出並可「改回原本的」。補上第九批「改錯字也會更新確認時間」的缺口）；正式資料庫已套用 `20261203000011`；SQL 測試 93（故意改壞 43 處全抓到）、Jest、Playwright（網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十）。**未驗**：iPhone 實機。還沒做：下架（暫停營業、已歇業、誤建）、拖曳 pin（改位置）、刪除招商、別名與簡介
  - 進度（2026-12-03 第十一批）：✅ **下架**（`admin_set_venue_operating_status`／`admin_delete_venue`：場地管理頁「公開狀態」卡片最下面的按鈕打開「下架」畫面；先選要做什麼（依狀態只列能做的：暫停營業、已歇業、恢復營業、刪除建錯的場地），暫停、歇業、恢復要選確認方式（自動建來源、確認時間＝現在），刪除要寫原因（≤ 200 字，軟刪除、App 裡不能復原）；按下去先跳確認對話框；草稿不能暫停、合法性未查證不能恢復營業、還有公開下層或合併來源不能刪、打開後被改過都擋下）與 ✅ **公開端的暫停營業／已歇業**（場地頁最上面橫幅＋徽章、不標營業中、招商加提醒、已歇業不顯示報名按鈕；收藏清單標暫停營業／已歇業／已下架，查不到的不標並說幾個沒讀到）程式完成；管理端的「已結束營業」統一改叫「已歇業」；正式資料庫已套用 `20261203000012`；SQL 測試 94（故意改壞 45 處全抓到）、Jest、Playwright（場地頁與收藏的狀態、清單與搜尋不列、網頁導回首頁）、手機寬度與深色模式截圖通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十一）。§4.10 第 1–5 項都能在 App 做了。**未驗**：iPhone 實機。還沒做：拖曳 pin（改位置）、刪除招商、別名與簡介、暫停原因與預計恢復日期
  - 進度（2026-12-03 第十二批）：✅ **改位置（拖曳 pin）**（`admin_update_venue_location`：場地管理頁新的「位置」卡片（座標與行政區）→「改位置」；先選「查證後修改」（搬家了或確認了新位置：選確認方式、自動建來源、確認時間＝現在）或「只修正標記」（標記放錯了：不算重新確認）；地圖上淡灰色的是原本的位置，新位置另外點（也能用目前位置、貼上座標），寫出「離原本約 N 公尺」、超過 1 公里另外提醒；按下去先跳確認對話框；行政區依新位置重新判定（區界外 500 公尺內歸到最近的區並標「位置要確認」，人工指定的不動）；臺灣範圍外、位置沒變、打開後被改過、搬到有同名場地的區都擋下；成功畫面寫出原本的座標，改錯了照著貼回去）與 ✅ **位置沒錯**（`admin_accept_venue_location`：只清掉「位置要確認」，在場地管理頁與改位置成功畫面）程式完成；管理首頁、新增場地成功畫面的「位置要確認」提醒改成指到按鈕，不再說「請 Claude 處理」；正式資料庫已套用 `20261203000013`；SQL 測試 96（故意改壞 86 處抓到 84，另 2 處是刻意留的防呆）、Jest、Playwright（網頁導回首頁）通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十二）。§4.10 第 1–6 項都能在 App 做了。**未驗**：iPhone 實機（地圖拖動、定位）。還沒做：場地清單的「位置要確認」篩選、刪除招商、別名與簡介、暫停原因與預計恢復日期、CSV 匯入
  - 進度（2026-12-04 第十六批）：✅ **場地電話**——伺服器 `20261204000003`（已套用到正式資料庫，dry-run 確認只有這一支、套用後健康檢查全過）：`private.parse_contact_phone` 與 App 同一套規則（只收一支、國內寫法、從區碼寫起，分機寫在後面），存成統一寫法（04-2222-3333、0912-345-678、04-2222-3333 轉 123）；trigger 讓每條寫入路徑都整理與檢查；`admin_create_venue`／`admin_update_venue` 多收選填的電話（舊版 App 不送＝不改），匯入、匯出多一欄。App：場地頁「地點與聯絡」卡片的「打電話」（撥號網址只有號碼，分機寫在按鈕下方；撥號前記 `contact_phone`）；「新增場地」「修改基本資料」的電話欄（撥號鍵盤、分機用 #、即時顯示「會存成…」、手機號碼提醒要是單位公開的）；場地管理頁列出電話，看不懂的舊值標出來；CSV 範本與匯出檔多「電話」欄（舊的 10 欄範本照樣能匯入）。共用測試案例 83 組（jest 與 SQL 測試 66 跑同一份）、Jest 2,768 個、e2e 142 個、截圖 320／390 淺色與深色通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十六、[DATABASE.md §6.14](./DATABASE.md)、[APP_SPEC §4.10「場地電話」](./APP_SPEC.md)）。**未驗**：iPhone 實機（撥號、撥號鍵盤輸入分機、匯入有電話的 CSV）
- [ ] **CSV 匯入**（§4.10 第 7 項）：iPhone「檔案」選 CSV UTF-8 → 預覽 → 每 200 列一批 `admin_import_rows` → `admin_apply_import_batch` 直到完成；附 CSV 範本與說明
  - 驗收：1,000 列分 5 批完成；錯誤列略過並列出原因；Big5 檔被擋下並說明；150 公尺內同名不自動新增；攤位費的方案名稱去頭尾空白、空白格不送鍵（2026-12-04 起伺服器也會去空白並檢查重複，[DATABASE.md §6.7](./DATABASE.md)）
  - 進度（2026-12-03 第十三批）：✅ **CSV 匯入場地**（管理首頁「CSV 匯入場地（一次很多個）」→ `/manage/import`；伺服器 `admin_start_import`（同一個交易建資料來源與批次，授權由伺服器依來源類型決定）、`admin_list_import_batches`（最近的匯入）、`admin_cancel_import_batch`（放棄／停止），`admin_apply_import_batch` 的場地文字檢查與同區同名改成中文錯誤列；App：選檔前有說明卡、「拷貝標題列」、「分享範本檔」；讀檔與檢查都在手機上做（只收 CSV UTF-8，Big5、UTF-16、Excel 活頁簿、亂碼擋下並說明「用電腦／只有手機」兩種改法；≤ 2 MB、≤ 1,000 列；經緯度或 TWD97 二度分帶自動分辨；列號用試算表的列號），預覽（一句話總結、地圖、前 20 列、不會匯入的列可分享成 CSV）→ 資料來源 → 每批 200 列上傳與套用（不自動重試，斷線「繼續匯入」從斷掉的地方接著做；匯入中螢幕不鎖定、離開先確認）→ 結果以伺服器統計為準（疑似重複可以「看現有的場地」、沒匯入的列可分享成 CSV、「到場地清單看草稿」）；App 被關掉時從「最近的匯入」繼續、停止或放棄）程式完成；正式資料庫已套用 `20261203000014`；SQL 測試 97（故意改壞 75 處全抓到）、本機 1,000 列 5 次套用（每次 0.4–0.5 秒）、Jest、Playwright（網頁導回首頁）通過，截圖 320／390、淺色與深色看過 16 種狀態（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十三）。新增 Expo Go 內建模組 `expo-file-system`、`expo-keep-awake`。**未驗**：iPhone 實機（選檔、分享、地圖預覽、螢幕不鎖定）。還沒做：~~營業時段與攤位費的匯入（App）~~（第十五批完成）、外島 TWD97（3825）、疑似重複改成更新既有場地
  - 進度（2026-12-04 第十五批）：✅ **CSV 匯入營業時段、攤位費**——伺服器 `20261204000002`（已套用到正式資料庫，dry-run 確認只有這一支、套用後健康檢查全過）：時段、攤位費的匯入改走 App 表單同一套（整理、重複檢查、同一把場地鎖；寫入一律待驗證、來源＝批次的來源，不能自己指定可信度、確認時間、有效期間），場地可以用代碼或名稱（＋行政區）指定，取鎖逾時與 deadlock 整次失敗、重送就好；Dashboard 的批次一起變嚴。App：管理首頁「CSV 匯入（場地、營業時段、攤位費）」，同一個畫面先選類型（說明卡、拷貝標題列、範本檔跟著換；選錯類型時看標題列，只有另一種對得上才自動改過去並寫明）；營業時段讀匯出檔的前 8 欄（營業日讀得回匯出檔的寫法與常見手寫寫法，存不成的寫法說明怎麼改）；攤位費讀前 18 欄、在手機上合成方案（一列有問題整個方案不匯入、合併儲存格整組擋下，列號寫整個方案「第 2–4 列」），每次套用 50 個方案；整個匯出檔也可以匯入（已結束、還沒開始的列擋下）；已發佈的場地馬上在公開頁標「待驗證」並列在待更新清單，結果的「已經有」可以「看那個場地」、下一步「到待更新清單確認」）程式完成；SQL 測試 99（117 行 assert，故意改壞 29 處全部抓到）、Jest 2,612 個、截圖 320／390、淺色與深色 12 種狀態通過（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十五、[DATABASE.md §6.7](./DATABASE.md)、[APP_SPEC §4.10](./APP_SPEC.md)）。**未驗**：iPhone 實機（選檔、分享範本、匯入真的資料）。還沒做：用檔案批次改價、改時間（匯入只會新增）
- [ ] **CSV 匯出**（V1.0 MVP「匯入／匯出 CSV」，[對照 §4.2](./SPEC_V1_RECONCILIATION.md#42-csv-匯出管理員)）：管理員把場地、營業時段、攤位費匯出成 CSV UTF-8，欄位與匯入範本相同；只供內部備份與 Excel 批次修改，不給一般使用者下載
  - 驗收：匯出後不改任何值再匯入，結果相同（round-trip 單元測試）；`= + - @` 開頭的儲存格加 `'`，匯入時還原；不含內部欄位（`created_by`、`deleted_reason`、`data_sources.note`）；示意資料預設排除；沒有 admin 角色或沒有 `aal2` 時匯不出來；分頁讀取經 `requestQueue`；檔案可從 iPhone 分享選單存到「檔案」。待確認（2026-12-04 已回答）：存檔用 Expo Go 內建的 `expo-file-system`（`File.write(text, { append })`，查過 58.0.15 的型別；CSV 匯入時已經裝了）；Windows Excel 開 UTF-8 CSV **需要 BOM**（iPhone 的匯出檔開頭有 BOM，匯入時會拿掉）
  - 進度（2026-12-04 第十四批）：✅ **CSV 匯出**（管理首頁「CSV 匯出（備份、用 Excel 核對）」→ `/manage/export`，取代「之後會開放的管理功能」卡片；伺服器 `admin_export_venues`／`admin_export_sessions`／`admin_export_fee_plans` 用排序鍵分頁（匯出中途有人新增刪除也不重複不漏）、只回 App 看得到的欄位、不含示意、已刪除、已合併的資料；App 組 CSV：場地 18 欄（前 10 欄＝匯入範本）、營業時段 15 欄、攤位費 25 欄（一個費用項目一列），日期是台灣日期、適用迄日＝最後一天；一次匯出一種，讀一頁寫一頁（每頁 500 筆、經 `requestQueue`、每頁網路錯誤重試 3 次），可停止、螢幕不鎖定、離開先確認；完成後打開分享選單（iPhone 是加了 BOM 的檔案，Android 是文字），可以「再分享一次」）程式完成；正式資料庫已套用 `20261204000001`；SQL 測試 98（101 行 assert，故意改壞 22 處全抓到）、Jest（場地 round trip、公式注入加 `'` 與匯入時還原、分頁、重試、停止；故意改壞 34 處全抓到）、Playwright（網頁版導回首頁、網頁打包不含匯出程式）通過，截圖 320／390、淺色與深色看過 7 種狀態（[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十四）。**未驗**：iPhone 實機（分享選單存到「檔案」、Excel 打開、螢幕不鎖定）。**還沒做**：用 Excel 批次修改再匯入（匯入只會新增，已經有的場地會被列為疑似重複）、營業時段與攤位費的檔案匯入

**資料**
- [x] **攤位費方案補「有電／有水／限制」**（V1.0 `fee_plans` 採用，[對照 §4.1](./SPEC_V1_RECONCILIATION.md#41-攤位費方案的有沒有電有沒有水限制下一支資料庫-migration)）：新 migration 在 `stall_fee_plans` 加 `power_available`、`water_available`（null＝未知）與 `restrictions`（純文字）；**排在建 150 筆資料之前**，免得建完再回頭補
  - 驗收：新增一支 migration（不改舊檔），`npm run db:test` 全綠；anon 讀得到三欄（欄位層級授權與 `tests/42_column_privacy.sql` 同步）；`restrictions` 超過長度上限被拒；改價（關閉舊期間＋新增一列）後舊方案的三欄保留；CSV 匯入的攤位費批次接受這三個鍵；Mock 與 Supabase 兩個 repository 都有對應（jest）；詳情頁攤費模組顯示「有電／無電／未提供資料」，null 不可顯示成「無」，用圖示＋文字（Zap、Droplets，[DESIGN §4.1](./DESIGN.md#41-對照表)）；[DATABASE.md](./DATABASE.md) §3.6 同步
  - 驗收結果（2026-12-03）：✅ migration `20261203000003`（不改舊檔）已套用到正式資料庫，套用後健康檢查全過；✅ `npm run db:test` 22 檔全綠（61：anon 讀得到三欄、501 字與只有空白被拒、改價後舊列三欄保留、CSV 匯入三個鍵；42 的 App 欄位清單同步）；✅ Mock 與 Supabase repository（Jest）；✅ 詳情頁攤費模組：網頁版 390／320 寬、淺色與深色看過「有電」「無電」「水：未提供資料」「限制：…」，沒有把未知顯示成「無」；✅ DATABASE.md §3.6。刻意不開放投稿（[DATABASE.md §12](./DATABASE.md) #19）。**未驗**：iPhone 實機
- [ ] **建資料：臺中 150 場地**：來源順序 政府開放資料（先標待驗證）→ 主辦單位公告（只存事實＋連結）→ 電話／實地確認；每筆必填 `legal_basis` 與來源；**禁止 Google Places、爬蟲**
  - 驗收：管理首頁顯示 ≥ 150 個合格場地、80% 以上三項 30 天內確認
- [ ] **上線前清除示意資料**
  - 驗收：正式資料庫 `is_demo=true` 筆數 = 0；App 內沒有「示意」標籤

**法務與量測**
- [ ] **隱私權政策頁**（必要，App Store 5.1.1(i)）＋內容政策＋排序與贊助政策＋著作權／個資窗口；放 Cloudflare Pages 靜態頁
  - 驗收：網址可公開開啟；「我的」可連過去；內容涵蓋定位、匿名埋點、本機收藏、聯絡窗口
- [ ] **埋點與北極星**：程式已完成，[ADR-0008](./adr/0008-analytics.md) 狀態「已核准、已實作，尚未採用」（驗收 5 項過 4 項）（[APP_SPEC §2.3](./APP_SPEC.md)）
  - [x] 存放處決定：自有 `private.analytics_*` 表＋限流 RPC `track_events`（migration `20261201000003`，SQL 測試 `95_analytics.sql`）
  - [x] 事件：`app_open`、`venue_viewed`、`outbound_click`（導航、官網、社群專頁、報名、打電話；開連結或撥號前送）、`find_filter_applied`、`favorite_added`、`search_performed`、`report_opened`；記憶體批次（30 秒／50 筆／進背景）經 `requestQueue` 送出
  - [x] 「我的 → 本機資料」：「分享匿名使用統計」開關與「重設統計 ID」（e2e `e2e/analytics.spec.ts`）
  - [x] 驗收：事件不含座標與搜尋字串（jest＋e2e 檢查實際送出的內容）；排隊批次送出；可算出每週不重複點擊安裝數（北極星 SQL 與 `metrics_calculator.py` 交叉驗證一致，`scripts/db/analytics-crosscheck.sh`）
  - [ ] 隱私權政策寫入匿名統計（等上面「隱私權政策頁」）；App Store 隱私標示上架前填寫。兩者完成才把 ADR-0008 改成「已採用」
  - [x] 撥電話按鈕（2026-12-04：場地頁「打電話」，撥號前記 `contact_phone`；e2e 驗證撥號網址不含分機、送出的內容沒有電話號碼、沒有電話的場地不顯示；[ADR-0014](./adr/0014-admin-create-venue-and-dashboard.md) 補充十六）
  - 待確認（保持可見）：預設開啟是否需要事前同意（律師）；App Store「與身分連結」先保守申報「是」；Supabase API gateway 保留 IP 的天數（隱私權政策要揭露）；免費方案能否用 pg_cron（目前由 `track_events` 以 1/200 機率順手彙總與清理）；各輸入指標門檻仍是建議值

**品質與發布**
- [x] **畫面上的時間會自己更新**（2026-12-04，[ADR-0015](./adr/0015-live-clock.md)）：React Compiler 會把畫面裡的 `new Date()` 記成常數。畫面開著、或 App 從背景回來時，「今天」「營業中」「招商截止」都停在打開的那一刻，找攤位的「今天」還會查成前一天的星期。修法：
  - 改用共用時鐘 `useClock`，跨過整分鐘與 App 回到前景時更新，有 `minute`／`day` 兩種精度。
  - `src/lib` 的 `now` 一律明確傳入。
  - 驗證：jest 掃語法樹擋畫面直接讀時間，刻意改回舊寫法會失敗；e2e `live-clock.spec.ts` 測「停著跨過截止」與「背景放到隔天再回來」兩種情境，拿掉時鐘通知會失敗。
  - **未驗**：iPhone 實機從背景回來時的實際行為。
- [ ] **iOS 實機驗收（Expo Go）**：各頁 APP_SPEC 驗收逐項在 iPhone 上確認（Apple 地圖、定位、重開 App 後快取與收藏仍在、飛航模式）
  - 驗收：逐頁勾選上方「App 畫面」各項
- [ ] **效能與無障礙驗收**：iPhone 12 等級冷啟動 2 秒內可點；VoiceOver 走完主要流程；最大字級版面不破；「減少動態效果」生效；暗色模式對比通過 jest 測試
  - 驗收：以上逐項附截圖或錄影
- [ ] **試點發布**（擇一，依決策）
  - Web 試點：`npm run web:export` → Cloudflare Pages → LINE 分享連結。驗收：手機瀏覽器可完成找攤位→詳情→導航
  - TestFlight：申請 Apple Developer → EAS Build → TestFlight（內部測試只限 App Store Connect 團隊成員；給攤販用外部測試，需通過 Beta App Review）。驗收：創辦人與 ≥ 5 位攤販可安裝並完成同一流程
- [ ] **公開上線**：達成上線門檻＋以上全部勾選

### 第一階段尚未完成的功能（截至 2026-12-04）
1. ~~正式 Supabase 專案＋App 連上正式資料~~：2026-12-03 完成（iPhone 版經 EAS Update，ADR-0013；網頁預覽維持示意資料）
2. 真實場地資料：0／150
3. ~~管理員登入＋TOTP 註冊畫面（App 內）~~：2026-12-03 iPhone 實機驗收完成
4. App 內管理模式：管理首頁、新增場地、場地清單、修改基本資料、發佈／改回草稿、新增與修改／結束營業時段、新增與修改攤位費（改價／更正）、新增與更新招商、確認資料仍正確、待更新清單、下架（暫停營業／已歇業／恢復營業、刪除建錯的場地）、改位置（拖曳 pin）與位置沒錯、CSV 匯入場地 2026-12-03 程式完成，CSV 匯出、CSV 匯入營業時段與攤位費 2026-12-04 程式完成（等 iPhone 驗收）
5. ~~CSV 匯入畫面~~：2026-12-03 場地、2026-12-04 營業時段與攤位費的匯入程式完成（等 iPhone 驗收）；還不能用檔案批次修改既有資料
6. 隱私權政策、內容政策、排序與贊助政策頁與聯絡窗口
7. 埋點與北極星量測：程式完成（ADR-0008）；差隱私權政策與 App Store 隱私標示
8. 保活排程：2026-12-04 GitHub Actions 開始每天 2 次（連續 7 天成功後勾選；Cloudflare Worker 選用）；~~備份 secrets 設定與第一次還原演練~~：2026-12-02 完成
9. iOS 實機驗收（Expo Go）：2026-12-03 起可以用 EAS Update 的連結在 iPhone 上測
10. 效能與無障礙驗收
11. 試點發布
12. P1b 照片 Edge Functions：核准時搬移／改名並計算 `sha256`、下架時刪除 Storage 物件、`delete-account`（順序見 [ADR-0004](./adr/0004-auth-and-roles.md) §4）
13. ~~ESLint~~：2026-12-01 完成（V1.0 對照補項）
14. ~~地圖標記與底部資訊卡、地圖類別篩選~~：2026-12-01 網頁版驗收完成，iPhone 實機部分併入第 9 項（V1.0 對照補項）
15. ~~攤位費方案「有電／有水／限制」欄位（V1.0 採用）~~：2026-12-03 完成並套用到正式資料庫（iPhone 實機併入第 9 項）
16. ~~CSV 匯出（V1.0 採用）~~：2026-12-04 程式完成（等 iPhone 驗收）；用 Excel 批次修改再匯入還沒做（匯入只會新增）

---

## P1b：帳號與結構化回報

**範圍**
- Sign in with Apple＋同時上線的義務功能：App 內刪除帳號、檢舉、封鎖、EULA（[APP_SPEC §7.2](./APP_SPEC.md)）
- 結構化「回報更正」流程（§4.8.2）＋管理模式「審核回報」（§4.10 第 8 項）
- 管理員上傳照片（自行拍攝或書面授權）
- （選用）收藏雲端同步、分享連結（short_id）
- 路由（[APP_SPEC §3.2「路由對照」](./APP_SPEC.md#路由對照創辦人規格書-v10--現行)）：`profile/settings`（帳號設定、刪除帳號、封鎖名單）、`profile/submissions`（我的回報與審核狀態）、回報表單（V1.0 `/submit/venue`、`/submit/fee`）；（選用）`venue/[id]/map` 場地位置全螢幕地圖

**前置條件**
- Apple Developer Program（Sign in with Apple 正式環境需要）
- 使用條款／社群守則定稿；隱私權政策加入帳號資料
- Edge Function `delete-account`（secret 只放 `supabase secrets`；順序：刪 Storage 檔 → 撤銷 Apple token → 呼叫 `delete_my_account()`，它已刪除 `auth.users`，**不再** `auth.admin.deleteUser`，[ADR-0004](./adr/0004-auth-and-roles.md) §4）
- 照片 Edge Function：核准時從 `photos-pending/<uid>/` 搬到 `photos-public/<venue_id>/` 並改名、計算 `sha256`；下架時經 Storage API 刪除公開檔（`/object/public` 網址不經 RLS，[DATABASE.md](./DATABASE.md) §3.12）
- 封鎖功能所需 migration（例：`user_blocks`）
- 核准流程分「屬性」與「事實」：只改屬性（備註、尺寸說明…）的投稿核准時，不可把整列的可信度改成 community_reported、確認時間改成現在（現在的 `approve_submission` 會，[DATABASE.md §12](./DATABASE.md) #19）；改好後再用新 migration 把攤位費的有電／有水／限制加進投稿白名單
- 審核時間預算（建議每天 30 分鐘，待確認）

**進入門檻**：P1 公開上線滿 4 週，資料新鮮度維持 ≥ 80%；外部管道（LINE／Email）收到的更正需求每週 ≥ 5 則（建議值，待確認）。

---

## P2：攤商認領名錄、攤位圖合作、成本試算

**範圍**
- 攤商名錄＝**攤商自行認領**（未認領只顯示商號層級；聯絡方式需認領＋同意）、下架與當事人請求流程
- 內部攤位圖＝**只和簽約合作的管理單位做**（平面座標，不存每攤 GPS）
- 成本試算器（確定性計算，取代 AI）
- 招商「即將截止」篩選（14 天內）
- 開放第二個縣市（該縣市也要先達成 150 場地門檻）
- 路由：`vendors`、`vendor/[id]`（商品併在攤商頁）、`venue/[id]/stall-map`；V1.0 的 `/submit/vendor` 改成攤商本人認領（[SPEC_V1_RECONCILIATION §3.11](./SPEC_V1_RECONCILIATION.md#311-vendorsphonesocial_url-直接存攤商聯絡方式)）

**前置條件**
- **律師確認**：個資法（間接蒐集、告知、當事人權利期限）、肖像權、名錄編輯著作
- P2 migration：`vendors`、`vendor_contacts`、`vendor_claims`、`venue_maps`、`stall_slots`、`vendor_appearances`、`takedown_requests`、`data_subject_requests`、`suppression_list`（定義見 [DATABASE.md](./DATABASE.md)）
- 與管理單位的書面合作（攤位圖授權）
- 隱私權政策改版

**進入門檻**：北極星（每週可行動點擊不重複攤商）≥ 200，且連續 4 週成長。未達標就回頭調整定位，不往下擴功能。

---

## P3：活動與宮廟（限縮）

**範圍**
- 約 15 個高商機祭典（清單待確認），活動＝系列＋場次，日期狀態：預估／已公告／已確認／延期／取消
- 伺服器端農曆對照表 `lunar_days`、台灣國定假日 `tw_public_holidays`（人事行政總處辦公日曆表開放資料）
- 行事曆（`get_calendar`，一次最多 31 天）
- 提醒**錨定招募截止日**（預設截止前 7／3／1 天）；只對已公告場次排程
  - P3a：本機通知，每次回前景重排最近 50 則（iOS 本機通知上限 64 則）
  - P3b：伺服器推播（需 development build、APNs、Edge Function）
- 遶境停駐點與路線模式（動態路線只顯示起訖＋官方追蹤連結）
- 路由：`events`、`events/calendar`、`event/[id]`（招商併在活動頁）、`notifications`、`submit/event`；宮廟不另開頁，併入 `venue/[id]`（[APP_SPEC §3.2「路由對照」](./APP_SPEC.md#路由對照創辦人規格書-v10--現行)）

**前置條件**
- 農曆對照表產生並抽查中央氣象署曆象表（閏月、小月規則有測試：2028 閏五、2031 閏三、2033 閏十一、2026 七月無三十）
- 不使用 lunar-javascript 的節日字串與中國大陸假日
- P3b 需 Apple Developer＋EAS Build 額度
- 每年 11 月維運工作排入（見下方排程）

**進入門檻**：P2 上線後北極星 8 週不衰退，且招商資料新鮮度 ≥ 80%（建議值，待確認）。

---

## P4：社群（只評場域）

**範圍**
- 場域評價（市場、活動場次；結構化評分，文字選填、先審後發）；**不評個人攤主**
- 攤販經驗分享（人潮、營收區間、收費合理度；可匿名、先審後發）
- 使用者照片（改存 Cloudflare R2，Edge Function 簽發上傳網址）、信任等級

**前置條件**
- **律師確認**：誹謗、妨害信用、公平交易法風險
- 檢舉 24 小時內處理的人力或輪值（Apple 要求細節待確認）
- 關鍵字自動轉待審、法律保全（legal hold）流程

**進入門檻**：P1b 回報流程穩定（待審佇列長期 ≤ 50 筆），且有第二位審核人力或明確審核時間預算。

---

## P5：變現與 AI 再議

**範圍**
- 主辦單位認證檔案與招商刊登（B2B，App 外開發票）
- 攤商進階功能（數位功能須走 IAP，Small Business Program 抽成 15%，以 Apple 公告為準）
- 贊助版位（依 [APP_SPEC §6.7](./APP_SPEC.md) 中立政策）
- 桌面管理後台（有第二位營運人員時；獨立 web 專案、Cloudflare Pages＋Access＋CSP）
- AI：營收能支付 API 費用才評估

**前置條件**：完成稅籍登記；公開「排序與贊助政策」。

**進入門檻**：有主辦單位或攤商明確表示願意付費。

---

## 維運固定排程

| 頻率 | 工作 | 誰 |
|---|---|---|
| 每日（自動） | 03:17 加密備份到 R2；11:43、23:43 保活（紅燈＝可能被暫停或金鑰失效，紀錄寫明下一步） | GitHub Actions（Cloudflare Worker 選用） |
| 每週 | 處理待更新清單（管理首頁 →「待更新清單」：時段、攤費 30 天、招商 14 天、場地基本資料 365 天到期，最久的在前）；確認最近一次備份成功 | 創辦人 |
| 每月 | 檢查免費額度使用率；Security Advisor 三項為 0；若 repo 公開，確認排程未被 GitHub 停用（60 天無活動會停，待確認） | 創辦人＋Claude Code |
| **每季** | **備份還原演練**：`DB Backup` 的 `restore-drill` 每季自動執行（從 R2 下載最新備份 → 解密 → 還原到暫時資料庫 → 逐表核對列數，[DEVELOPMENT.md §9.4](./DEVELOPMENT.md)）；只要確認那次執行是綠燈，紅燈就把紀錄給 Claude 看 | Claude Code 協助 |
| **Expo SDK 發布後 2 週內** | 升級 SDK（`EXPO_OFFLINE=1 npx expo install --fix`）→ typecheck／test／web export → iPhone Expo Go 實測（App Store 版 Expo Go 只支援最新 SDK） | Claude Code |
| **每年 11 月（P3 起）** | 產生下一年度活動預估場次；抽查中央氣象署曆象表；匯入下一年國定假日 | Claude Code＋創辦人 |
| 每年 | Apple Developer、網域續約；檢視隱私權政策與內容政策 | 創辦人 |

**Supabase 被暫停時**：進 Dashboard 按 Restore（暫停後的可還原期限以官方為準）；App 期間顯示快取資料＋離線橫幅。

---

## 升級付費的觸發條件

| 項目 | 費用 | 何時申請／升級（任一成立） |
|---|---|---|
| Supabase Pro | 約 US$25／月（以官網為準，待確認） | ① 對外公開（Web 經 LINE 公開分享、TestFlight 外部測試或 App Store）且有真實使用者 ② 資料庫用量 ≥ 350 MB（免費 500 MB 的 70%）③ egress 或 Storage 任一用量 ≥ 70% ④ 月活躍使用者 ≥ 2,000（待確認）⑤ 需要 PITR 或更長 log 保存（同 [ADR-0002](./adr/0002-backend-supabase.md) §9） |
| 讀取改靜態快照（架構改動，不是付費） | 0 | egress 達免費額度 50%，或場地 > 5,000（依 ADR-0007） |
| EAS Starter | 約 US$19／月（待確認） | 免費 build 額度（約每月 30 次、iOS 約 15 次，待確認）連續 2 個月不夠用；先用 EAS Update 推 JS 改動省 build |
| Apple Developer Program | US$99／年 | 決定上 TestFlight／App Store 時；最晚在 P1b（Sign in with Apple）或需要 development build（推播、MapLibre）之前 |
| Google Play 開發者 | US$25（一次） | 決定做 Android 時；新個人帳號需 12 名測試者連續 14 天封閉測試，提早招募 |
| 網域 | 約 US$10–15／年（待確認） | 公開 Web 試點或上架前（隱私權政策頁、下架窗口信箱） |
| Cloudflare R2 | 10 GB 內免費（待確認） | P1 第一週開始備份；超過免費額度再評估 |
| 自訂寄信服務 | 免費方案額度待確認 | 只有開放 Email 登入時才需要 |
| 律師諮詢 | 依事務所 | P2 名錄前、P4 評價前 |

---

## 決策待辦（創辦人）
1. **主要使用者**：P1 只服務攤販找地點，消費者功能延到 P2 以後。建議：同意。
2. **試點資料來源**：建議先用政府開放資料（公有市場名冊等，欄位完整度待確認）建骨架，再逐筆電話／實地確認。
3. **Repo 公開或私有**：建議私有（migration 與 RLS 規則不公開；私有 repo 免費）。
4. **Android 時程**：建議 P1 只做 iOS＋Web。
5. **試點發布方式**：建議先 Web 版經 LINE 分享（免 Apple 年費），需求驗證後再上 TestFlight。
6. ~~**埋點存放**~~：已決定自有表（[ADR-0008](./adr/0008-analytics.md)，2026-11-30 同意實作）。仍待確認：預設開啟是否需要事前同意（律師）。
7. **對外聯絡**：一般聯絡、著作權／個資窗口 Email 與網域；投稿頁要放的 LINE 社群或 Email。
8. ~~**攤位費估算規則**~~：已決定保守規則：租金無法換算每營業日就不給估算（[ADR-0010](./adr/0010-fee-estimate-rule.md)）。仍待確認：沒有租金項目的方案是否也不給估算。
