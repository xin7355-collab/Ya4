# E2E 測試（Playwright，網頁版手機尺寸）

- 日期：2026-11-30（台灣時間）
- 依據：`.claude/skills/e2e-testing/SKILL.md`。做法包括 Page Object、穩定的角色／文字定位器、不寫固定等待、只有 CI 重試、失敗才保留產物。
- 範圍：新增 `e2e/**`、`playwright.config.ts`；`.github/workflows/ci.yml` 只新增 `e2e` job；`package.json` 只改 `e2e:build`（加上 `EXPO_NO_DOTENV=1`）。**沒有改 `src/**`**。
- 結果：**44／44 通過**（2 個裝置 × 22 個測試）。連續跑 3 次都通過；壓力測試另跑了 90 次（5 輪），也全部通過。不穩定（flaky）0 次。

## 怎麼跑

```bash
npm run e2e:build      # expo export --platform web → dist-e2e（強制示意資料模式，見下方「設計」）
npm run e2e            # = npx playwright test；webServer 自動用 e2e/serve.mjs 提供 dist-e2e
npx playwright show-report   # 打開 HTML 報告（playwright-report/）
```

- 裝置有兩個專案。`iphone-13` 是 iPhone 13 的尺寸（390×664、DPR 3、觸控、iOS UA），用 Chromium 跑。`iphone-se-320` 是 320×568、DPR 2、isMobile、hasTouch，這是最窄的支援寬度。
- 時區固定 `Asia/Taipei`、語系 `zh-TW`（CLAUDE.md §5.1）。
- 每個測試使用全新的 browser context，localStorage 互不影響（收藏測試不會殘留資料給其他測試）。

## 測試清單（每一項都在兩個裝置上跑）

| 檔案 | 驗證內容 |
|---|---|
| `journey.spec.ts` | 首頁出現「示意資料」徽章與台灣地圖。**點地圖上的「台中」**：點標籤所在座標，標籤本身 pointer-events: none，點擊會穿透到臺中市色塊。進入 `/county/66000` 後，摘要寫「29 個鄉鎮市區」，清單也正好 29 列。接著點東區，到 `/district/66000020`。點「早市」分類磚，看得到【示意】東區公有零售市場；改點「黃昏市場」，看得到**同一個市場**，卡片標示「早市、黃昏市場」。最後打開場地：攤位費卡片內有「每營業日固定成本估算」、「約 NT$…／營業日」，以及「資訊僅供參考，擺攤前請向主管機關或管理單位確認」。 |
| `find.spec.ts` | 找攤位：先選「週六」，再選「NT$1,000 以內」，兩個 chip 都顯示已選取。結果筆數變少但不是 0，只在週一、四營業的「北屯週間夜市」消失；每張卡片的每營業日最低估算都 ≤ 1,000。切到**地圖模式**後，場地列數和清單筆數相同，篩選條件也還在；切回清單，筆數不變。另一項（2026-12-10，ADR-0019）：一開始狀態文字是「全台・…」；「縣市」選單裡臺中市念「臺中市，13 個場地」、屏東縣念「屏東縣，資料建置中」；選屏東縣 → 0 筆、狀態文字「屏東縣・…」、空畫面說「有些縣市的資料還在建置中」；按「放寬條件」回到全台、筆數恢復。 |
| `coverage.spec.ts`（2026-12-26） | 沒有營業時段、攤位費、可擺類別資料的場地，畫面要說清楚（APP_SPEC §4.1～4.3、§4.5）：縣市頁與鄉鎮市區頁的分類磚下面、首頁選了時段、縣市摘要卡、找攤位設了條件，都說有幾個場地沒算進來；每個都有、沒設條件、不知道件數時不亂寫。示意資料的「沙鹿黃昏市場」三樣都沒有；「太平早市」只知道是早市：選「早市」找得到，再選星期就不列，說明改說營業日。其他情況改寫手機裡的快取、離線重開來看。 |
| `search.spec.ts` | 從首頁搜尋列分別搜「台中」和「臺中」，兩個都找得到「臺中市 29 個鄉鎮市區」，點下去會進入縣市頁。 |
| `county-nonpilot.spec.ts`（2026-12-10 起測「沒有資料的縣市」，ADR-0019；檔名沿用舊名，改名會被品質底線當成刪掉測試） | `/county/10013`（屏東縣，示意資料沒有它的場地）顯示「屏東縣資料建置中」、按鈕「回到地圖」「我要投稿」和淡色地圖；沒有時段 chip、分類磚、地圖標記。檢查整個無障礙樹（文字＋按鈕／圖片名稱），**沒有任何單獨的「0」**。展開「列出 33 個鄉鎮市區」後，33 列都標「資料建置中」，仍然沒有「0」。另外確認首頁縣市清單裡，沒有資料的縣市的 chip 不顯示件數。 |
| `favorites.spec.ts` | 一開始收藏是空的。在場地頁加入收藏後**重新整理**，仍是「已收藏」。重新載入收藏分頁，看得到該場地，點了會回到場地頁。移除後再重新整理，仍是空狀態。 |
| `theme.spec.ts` | 分別用淺色、深色（`colorScheme: 'dark'`）開首頁，地圖、搜尋列、分頁列都要出現。深色背景的相對亮度 < 0.1，淺色背景 > 0.5；標題對比度 ≥ 4.5:1（WCAG AA）。兩種模式各附一張截圖在報告中。 |
| `layout.spec.ts` | 12 個主要路由（首頁、找攤位、投稿、收藏、我的、搜尋、關於、臺中市、屏東縣、東區、場地頁、我要賣什麼（2026-12-11））在 390px 與 **320px** 都**不能左右溢出**：整頁寬度 ≤ 視窗，看得到的元素也不能超出視窗左右邊。刻意設計成可左右捲動的 chip 列（overflow-x: auto）除外。另有一個對照組：塞入 150vw 的元素，確認檢查器真的抓得到。 |
| `layout-shift.spec.ts`（2026-12-26） | 出現以後可以點的東西不再移動（APP_SPEC §3.4）：每一格畫面記下按鈕、連結、分頁、標題、清單列在內容裡的位置（`support/layoutShift.ts`），出現以後差 4px 以上就算移動。示意資料每個請求都是 120 毫秒、看不出先後，所以逐頁讓其中一個請求晚 700 毫秒才回來（`installRequestLog(page, { delayMs })`）：場地頁（場地資料、攤位清單）、縣市頁（縣市件數、區件數、標記）、鄉鎮市區頁（件數、清單）、首頁（件數）。 |
| `console-guard.spec.ts` | **守門對照組**（見下方）。 |

**沒有 console 錯誤**：`e2e/fixtures.ts` 的 `consoleGuard` 是 `auto: true` fixture，所有測試都會自動套用。它收集測試期間每個分頁的 `console.error` 和未攔截的例外（`pageerror`）；只要有一筆，測試就失敗，內容會附在報告裡。上表每個測試走過的頁面都受它檢查，`layout.spec.ts` 等於把 12 個路由都巡過一次。

## 對照組：確認檢查不是形同虛設

| 檢查 | 怎麼證明它會失敗 | 結果 |
|---|---|---|
| console 守門 | `console-guard.spec.ts` 刻意 `console.error`，並用 `test.fail()` 標成「預期失敗」。暫時把 fixture 改成 `auto: false` 再跑一次，Playwright 回報「Expected to fail, but passed」，代表守門失效時一定會被發現。驗證完已改回。 | ✓ 失效時會被抓到 |
| 溢出檢查器 | `layout.spec.ts` 的對照組塞入 150vw 的元素，斷言檢查器有回報它。 | ✓ 抓得到 |
| 出現後不移動（2026-12-26） | 換回修好之前的畫面程式打包，`layout-shift.spec.ts` 的 8 個測試（390px）全部失敗，印出誰從哪裡移到哪裡（例：「地點與聯絡」2882 → 3537）；修好後 390／320px 全部通過。 | ✓ 抓得到 |
| 「單獨 0」規則 | `STANDALONE_ZERO` 會命中「夜市，0 個場地」「0」「共 0 筆」；不會命中「10013」「第1版」「2026/01/01」「0.5」「NT$1,000」「06:00」「100 號」。 | ✓ |
| 示意資料模式 | 首頁測試斷言「示意資料」徽章存在。萬一打包時讀到開發者本機 `.env`、變成 Supabase 模式，測試會直接失敗，不會默默打到真的後端。 | ✓ |

說明：`console-guard.spec.ts` 在清單報告裡顯示 ✘，但計為「通過」（expected failure）。標題已寫明「預期失敗」。

## 執行紀錄（本機，4 核心，Chromium 1.63.0 預裝版）

| 執行 | 設定 | 結果 | 時間 |
|---|---|---|---|
| 第 1 次 | 預設（本機 workers=4、retries=0） | 44 passed | 37.2 秒 |
| 第 2 次 | 同上 | 44 passed | 36.7 秒 |
| 第 3 次 | 同上 | 44 passed | 36.4 秒 |
| 壓力測試 | 互動類 spec 各重複 5 次（`--repeat-each=5 --retries=0 --workers=4`） | 90 passed | 1 分 13 秒 |
| 模擬 CI | `CI=1`（workers=2、retries=2、forbidOnly、github reporter） | 44 passed，0 flaky | 37.2 秒 |
| 乾淨環境 | 暫存資料夾全新 `npm ci --ignore-scripts` → `npm run e2e:build` → `CI=1 npx playwright test` | 44 passed | 36.4 秒 |

各測試耗時（iphone-13／iphone-se-320，毫秒）：

- 收藏流程 5123／4621
- 地圖探索路徑 3764／3432
- 找攤位 3400／2869
- 搜尋兩項各約 2550／2580
- 非試點縣市（`county-nonpilot.spec.ts`，現在測沒有資料的縣市）1378／1088
- 版面 11 頁每頁 760–1630

`npm run e2e:build` 本機有 Metro 快取，約 4 秒；CI 沒有快取，會比較久。

## 設計重點（對應技能規範）

- **Page Object**：`e2e/pages/` 下共 7 個頁面物件（Home／County／District／Venue／Find／Search／Favorites），由 `fixtures.ts` 注入。spec 只描述使用者行為。示意資料的代碼與名稱集中在 `e2e/support/demo.ts`，示意資料改版時只要改這一個檔案。
- **穩定定位器**：只用 `getByRole`／`getByText`／無障礙名稱，不用 CSS class（react-native-web 的 class 是雜湊值）。唯一的結構定位是「同時包含『攤位費』標題與估算文字的最內層 div」，用來把免責聲明的檢查限定在攤位費卡片內。
- **不寫固定等待**：`e2e/` 裡沒有 `waitForTimeout`／`sleep`，一律等待具體條件：`expect(...).toBeVisible()`、`toHaveCount`、`toHaveAccessibleName`、`expect.poll`。找攤位的狀態文字會先顯示舊筆數再更新，所以用 `expect.poll` 等到筆數真的改變，再等「更新中…」消失。
- **只有 CI 重試**：`retries: CI ? 2 : 0`，所以本機一跑就看得出不穩定的測試。
- **失敗才留產物**：截圖 `only-on-failure`、影片 `retain-on-failure`；trace 本機用 `retain-on-failure`，CI 用 `on-first-retry`。CI 在失敗、或有測試重跑才過（flaky）時上傳 `playwright-report/`，保留 14 天：重跑才過時 Playwright 仍算成功，2026-12-05 以前那次失敗的截圖與影片會跟著成功的 job 消失，查不出原因。CI 另寫 `test-results/e2e-summary.json`（json reporter），workflow 讀 `stats.flaky` 決定要不要上傳，並出現黃燈「有 N 個 E2E 測試重跑才過」；摘要不見或看不懂時出黃燈「讀不到 E2E 摘要」並照樣上傳（偵測壞了不能當成 0 個）。
- **靜態伺服器** `e2e/serve.mjs`：只用 Node 內建模組，只聽 127.0.0.1。路徑沒有副檔名時回 `index.html`（SPA 後備，深層連結重新整理仍可用）。缺少的 `.js` 回 404，不會回成 HTML。`../` 和編碼過的 `..%2f` 都無法跳出根目錄（已用 `curl --path-as-is` 驗證）。2026-12-04 起檔名含內容雜湊的檔案（`back-icon.<32 碼>.png`、`[code]-<32 碼>.js`）回長快取，其他（`index.html`）維持 no-store：離線 e2e 才測得到 App 的行為（手機 App 的圖檔打包在 App 裡），不會因為斷網後重抓返回鍵圖示而出現 console 錯誤；每個測試是新的瀏覽器 context，快取不會跨測試。
- **CI job `e2e`**：`npm ci --ignore-scripts`（與 app job 相同）→ `npx playwright install --with-deps chromium` → `npm run e2e:build` → `npx playwright test` → 算「重跑才過」幾個 → 失敗或有測試重跑才過時上傳報告。不需要任何 secret，也不連後端。已用 js-yaml 與 PyYAML 解析 `ci.yml`，jobs 依序是 app、e2e、database。

## 與其他檢查的相容性

- `npm run check`：typecheck 0 錯誤；Jest 25 個測試檔、459 個測試全數通過。e2e 的 `.ts` 也納入 `tsc`（tsconfig 的 `**/*.ts`），Jest 照 `testPathIgnorePatterns` 略過 `e2e/`。
- `npm run quality:floors`：全部底線守住。e2e 沒有 skip／only／fixme、壓制註解或 TODO，floor-guard 會掃 `e2e/`。

## 沒有涵蓋到的部分（誠實列出）

1. **只測 Chromium**。真正的 iPhone 是 WebKit（Safari），這裡只模擬了 iPhone 的尺寸、UA 與觸控。環境裡沒有 WebKit 瀏覽器，而且依指示不執行 `playwright install`。原生 App（Expo Go、iOS／Android）不在 E2E 範圍。
2. **只測示意資料模式**，沒有測 Supabase 模式：E2E 不連任何後端。
3. **定位相關流程**（「附近」、距離篩選）沒有測，因為瀏覽器定位權限的模擬需要另外設計。
4. 本機沒有實際跑過 GitHub Actions。CI job 的每一步都已在本機的乾淨副本驗證，只有 `npx playwright install --with-deps chromium` 這一步沒跑（依指示）。

## 測試過程發現的 App 問題（交給負責 `src/**` 的人；本次沒有修改）

1. **網頁版沒有輸出選取狀態**：`accessibilityState` 在 react-native-web 0.21 不會轉成 `aria-selected`／`aria-checked`。用 DOM 實測，以下元素的 `aria-selected` 和 `aria-checked` 都是 null：
   - `src/components/find/ViewToggle.tsx`（清單／地圖切換）
   - `src/app/district/[code].tsx`（清單／地圖模式 segment）
   - `src/components/find/FilterSheet.tsx`（選項 radio／checkbox）。其中篩選選單的選項名稱也不含「已選」，**網頁版螢幕閱讀器完全無法知道目前選了哪一天**。

   底部分頁列有正確輸出，因為 react-navigation 直接設 aria-*。建議同時加上 `aria-selected={selected}`／`aria-checked={on}`；RN 0.88 原生也支援這些 aria 屬性。`FilterChip`、`SessionTypeTiles`、`FavoriteButton` 的選取狀態已寫進名稱（「已選取」「已篩選」「取消收藏」），影響較小。
2. **網頁版地圖模式看不到筆數**：`src/components/find/FindFilterBar.tsx` 用 `hint ?? statusText`，沒有定位權限時只顯示「使用我的位置」提示，地圖模式因此沒有「已顯示 N 筆」。這不影響正確性，但地圖模式下使用者不知道有幾筆。
3. **返回連結帶著目前頁面的參數**：網頁版導覽列的返回連結 href 是 `/?code=66000`、`/?id=…`，看起來是 expo-router 網頁版把目前路由參數帶進返回網址。點擊返回正常，只是語意上的網址不乾淨。影響低，供參考。

## 後續處理（2026-12-01）

| 發現 | 結果 | 回歸測試 |
|---|---|---|
| 1. 網頁版沒有輸出選取狀態 | **已修**：`ViewToggle`、鄉鎮頁清單／地圖切換加上 `aria-selected`；篩選選單選項加上 `aria-checked`（checkbox 全平台；radio 只給網頁，因為 RN 會把 `aria-checked` 併進原生的 `accessibilityState.checked`，與 radio 原本的 `selected` 一起會念兩次）。`accessibilityState` 保留給原生 | `find.spec.ts`：切換後 `aria-selected` 為 true／false、重新打開星期選單時「週六」`toBeChecked()`、「週日」沒有；`journey.spec.ts`：鄉鎮頁「清單」`aria-selected="true"`、「地圖模式」`"false"`。`FindPage.switchTo` 改用 `aria-selected` 判斷 |
| 2. 網頁版地圖模式看不到筆數 | **已修**：`FindFilterBar` 定位提示與狀態文字都顯示（提示在上），狀態文字加 live region | `find.spec.ts`：地圖模式同時看得到「使用我的位置」與「已顯示 N 筆」，N 等於清單筆數 |
| 3. 返回連結帶著目前頁面的參數 | 未處理（影響低） | — |

另外新增收藏失敗情境的 3 個測試（見 `favorites.spec.ts`）。目前 **50／50 通過**（2 個裝置 × 25 個測試）。`.gitignore` 已加入 `playwright-report/`、`test-results/`、`blob-report/`、`dist-e2e/`、`dist-ci/`；floor-guard 也把這些產物資料夾的 guardrails 結果排除（審計腳本只略過 `dist`）。

## 偶發失敗（重跑才過）調查（2026-12-05）

前 14 次 CI 有 2 次各出現 1 個「第一次失敗、重跑才過」，兩個都在 12/5。CI 從這天起，重跑才過時也會上傳報告（含那次失敗的截圖、影片），並出現黃燈（見上方「設計重點」）。

| 測試 | 結果 | 根本原因 | 處理 |
|---|---|---|---|
| `map-markers.spec.ts`「抓取條往下拖曳也能關閉」：拖 160px 後摘要卡沒關 | **已找到原因並修好** | 卡片打開有 240ms 的滑入動畫（往上 48pt），`toBeVisible` 在動畫一開始就成立，測試接著量標題位置當拖曳起點。照原流程（打開→關閉→再打開）實測，量到的標題比停好時低 13～18px；拖曳範圍（抓取條＋標題列）只到標題中心往下約 26px，餘裕只剩 8～13px。CI 機器一忙、量得更早，起點就落到下面的內容區。從停好時的標題中心往下 30px 開始拖，卡片不會關閉（本機重現） | `HomePage.cardHeadingRestingBox()`：連續 3 次（間隔 100ms）量到同一個位置才算停好，再拿座標拖曳。另外補兩個原本缺的檢查：拖 30px 時卡片要跟著手指往下（起點拖錯會擋下來：故意從內容區開始拖，這個檢查確實會失敗）；放開後要彈回原位，才開始第二次拖曳。兩種尺寸各重複 10 次都通過 |
| `demo-banner.spec.ts`：直接開 `/district/66000020` 後 7 秒內找不到「東區」標題 | **原因還沒確定，沒有改程式**（2026-12-26 找到原因，見下一節） | 量到的事實：網頁版直接開內頁時，路由程式片段是排隊下載的（根 `_layout` → 分頁 `_layout` → 墊在底下的首頁 `index` → 鄉鎮市區 `[code]`），本機 1 倍速約 0.5～1 秒畫完，CPU 降速 6 倍約 3.4 秒，20 倍時超過 7 秒、錯誤訊息和 CI 一樣。但 CI 當時「示意資料橫幅已經找到、標題卻找不到」：導覽元件會把不在最上層的頁面加上 `inert`，測試只數最上層那一條，所以找到的應該是鄉鎮市區頁自己的橫幅，標題應該同時出現。2～8 倍降速、每 1 個畫面記一次（共 12 次），都沒有出現這種組合 | 等下次 CI 自動上傳的截圖與影片再查。沒有證據前不加長等待時間（加了也解釋不了上面的矛盾） |

另外檢查了其他「剛打開就量位置」的測試：合法性、可信度說明的 sheet（`BottomSheet`，CSS 動畫 0.25 秒）剛顯示時量到的「知道了」位置和停好後一樣（差 0），沒有這個問題。

## 偶發失敗的兩條測試，原因都找到了（2026-12-26）

12 月 13 日到 25 日又有 5 次 CI 是「第一次失敗、重跑才過」，都是下面兩條測試。原因都在本機重現過，症狀和 CI 紀錄寫的相同（CI 當時的截圖在 GitHub 的儲存空間，從這裡下載不了，沒有看到）。

| 測試 | 根本原因 | 處理 |
|---|---|---|
| `demo-banner.spec.ts`「分頁、堆疊頁、搜尋：每一頁最上方都有一條…」（3 次）：示意橫幅在、「東區」標題不在 | **測試的時間差，App 沒有壞**。測試點「地圖」分頁後馬上 `page.goto` 下一頁；切回第一個分頁時，expo-router 網頁版會呼叫 `history.go(-1)`，要等 `popstate` 才算完。換頁撞在中間會被帶回首頁——首頁也有示意橫幅，所以橫幅找得到、「東區」找不到（12 月 5 日說不通的地方）。本機在 0～60 毫秒之間隨機換頁，295 回合重現 33 次 | 切回地圖後先等網址變回 `/` 再換頁；同樣的做法跑 400 回合，0 次失敗 |
| `analytics.spec.ts`「場地頁的打電話…」（2 次）：點了「打電話」卻沒有撥號 | **App 真的會跳**。攤位清單是另一個查詢，晚一步插在「地點與聯絡」上面，把「打電話」從畫面上往下推 573 像素；剛好在手指按下或放開那一刻推走，點到的是清單上的「大腸包小腸」。讓清單剛好在那一刻回來，24 次裡 24 次撥不出去 | 改 App：清單還沒回來前，下面先放骨架（APP_SPEC §3.4）；同樣的做法再跑 72 次，每次都撥得出去 |

跟著把每一頁「出現以後會不會移動」量了一遍（每一格畫面記位置；正式資料的副本每個請求延遲 0.4 秒）：

| 畫面 | 修好之前 | 現在 |
|---|---|---|
| 有攤位清單的場地頁：「地點與聯絡」以下 | 往下推 916～958 像素 | 0 |
| 縣市頁：分類磚下面 | 往下推 840 像素（示意資料） | 0 |
| 縣市頁：超過 150 個場地的縣市（例：臺南市）的區清單 | 標記載完再推 54 像素 | 0 |
| 鄉鎮市區頁（從搜尋、分享連結進來）：「清單／地圖模式」 | 31 像素 | 0 |
| 首頁：地圖下面的縣市清單 | 23 像素 | 0（標記自己排開時最多動 5 像素，規格的例外） |

以前沒發現，是因為走查只看最後的畫面，沒有看載入的過程。之後由 `layout-shift.spec.ts` 每次 CI 檢查。
