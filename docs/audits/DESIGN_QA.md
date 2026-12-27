# Design QA 稽核報告（design-qa 技能）

> 稽核日期：2026-11-30（台灣時間 12-01）
> 範圍：`src/` 全部畫面（網頁輸出版，用手機寬度量測）
> 技能：`.claude/skills/design-qa`（`finish_lint.py`、`state_matrix_checker.py`、`capture_snapshot.mjs`＋`rendered_audit.py`，含 Playwright 鍵盤 Tab 走訪）
> 結論：**所有阻擋項已修正；最終 0 blocker、0 high。** 留下 1 個 WARN（`TOKEN_DRIFT`，接受，理由見 §5）。
> 簽核人：待創辦人確認（技能規定簽核要由人來做，不能是 agent）

## 1. 怎麼量的

```bash
# 1. 網頁輸出（示意資料模式）
EXPO_OFFLINE=1 CI=1 npx expo export --platform web --output-dir <scratchpad>/web-qa
# 用小型 SPA 靜態伺服器（找不到檔案就回 index.html）開在 localhost

# 2. 原始碼完工檢查
python3 -I .claude/skills/design-qa/scripts/finish_lint.py src/

# 3. 每條路由 × 320／390 寬，各跑一次真實鍵盤 Tab 走訪
node .claude/skills/design-qa/assets/capture_snapshot.mjs http://localhost:8766/<route> --width 320 --height 844 --out s.json
python3 -I .claude/skills/design-qa/scripts/rendered_audit.py --snapshot s.json [--waivers waivers.csv]

# 4. 狀態矩陣
python3 -I .claude/skills/design-qa/scripts/state_matrix_checker.py --matrix states.csv --evidence-root <scratchpad>/dqa
```

量測路由：`/`、`/explore`、`/county/66000`（試點）、`/county/10013`（非試點，屏東縣）、`/district/66000020`（東區）、`/venue/7b1c4a10-0001-4000-8000-000000000001`（示意場地）、`/search`、`/favorites`、`/submit`、`/profile`、`/about`。

載入中與錯誤狀態：另外輸出一份「假 Supabase 網址」的網頁版（`EXPO_PUBLIC_SUPABASE_URL=https://qa-placeholder.example.com`，key 是假字串，不是金鑰、沒有進 repo），用 Playwright 攔截請求：不回應＝載入中、回 400（`22023`）或 429（`PT429`）＝錯誤。

> 截圖、snapshot JSON、waivers、狀態矩陣 CSV 都放在 session scratchpad（`/tmp/claude-0/.../scratchpad/dqa/`），不進 repo；要重跑照上面指令即可。

## 2. 修正前的結果

| 檢查 | 結果 | 內容 |
|---|---|---|
| finish_lint | 0 blocker、1 warn | `TOKEN_DRIFT`：22 個原始色碼在 token 檔外（多數在 `src/constants/kinds.ts`） |
| rendered 首頁 320／390 | **BLOCKED** | `FOCUS_OBSCURED`：Tab 到「東部／離島」區域 chip 時，chip 被橫向捲動容器切掉，沒有捲進畫面 |
| rendered 找攤位 320 | **BLOCKED** | `FOCUS_OBSCURED`：篩選列最後一顆「含合法性未查證」chip 同樣被切掉 |
| rendered 搜尋 320／390 | **BLOCKED** | `NO_FOCUS_INDICATOR`：輸入框本身沒有焦點樣式（外框變色畫在外層 View 上，量不到）；而且輸入框是 autoFocus，靜止樣式其實就是聚焦樣式 |
| rendered 關於 320 | WARN | `TRUNCATED`：「政府資料開放授權條款第1版」按鈕文字被截成「…」 |
| rendered 我的 320 | WARN | `TRUNCATED`：資料模式說明被截成兩行 |
| rendered 場地 320 | WARN ×2 | `TRUNCATED`：「Apple 地圖」「Google 地圖」兩顆按鈕並排時被截斷 |

狀態擷取（載入中／錯誤）另外抓到 4 個**實際的 bug**，rendered_audit 本身量不到，是看截圖與文字發現的：

1. **場地頁載入中標題顯示「找不到場地」**：App 開啟時離線快取還在還原，TanStack Query 暫停查詢（`isLoading=false`、`isPending=true`），畫面先走到「找不到」分支、把標題設成「找不到場地」，之後即使載入成功或失敗標題都卡住。
2. **縣市頁件數查詢失敗時，29 區全部標成「尚無收錄場地」並淡化**：會讓人以為整個臺中市都沒有場地。
3. **區域頁分類磚在載入中／失敗時顯示「0 個場地」**。
4. **找攤位查詢失敗時狀態列寫「已顯示 0 筆」**，和下方錯誤訊息矛盾。

## 3. 做了哪些修正（都在 `src/`）

| 問題 | 修正 | 檔案 |
|---|---|---|
| 焦點被橫向捲動列切掉 | 新增 `revealOnFocus`：網頁聚焦時 `scrollIntoView({ block: 'nearest', inline: 'nearest' })`；Chip、FilterChip 都掛上（原生 App 由 VoiceOver 自動捲動，不受影響） | `src/components/common/revealOnFocus.ts`（新）、`Chip.tsx`、`find/FilterChip.tsx` |
| 搜尋框焦點量不到 | 外框改畫在 TextInput 本身（`#D9C9A3` → 聚焦 `#153E35`，2pt）；搜尋圖示改絕對定位、清除鍵改成完整 44×48pt 可點區（不靠 hitSlop） | `src/app/search.tsx` |
| 搜尋 placeholder 在 320 被切 | 縮成「縣市、鄉鎮市區或市場名稱」；台／臺互通的說明本來就在下方空狀態 | `src/app/search.tsx` |
| 按鈕文字截斷 | Button 標籤允許折成兩行（置中），窄螢幕與大字級都不再出現「…」（2026-12-04 起不限行數：最大的輔助字級下兩行也放不下，DESIGN §3.1） | `src/components/common/Button.tsx` |
| 地圖連結兩顆擠在一起 | 改成 `flexWrap`＋每顆至少 150pt：390 寬並排、320 寬上下排 | `src/components/venue/ExternalMapLinks.tsx` |
| 資料模式說明被截 | ListRow 新增 `subtitleLines`（預設 2，靜態說明列傳 0＝不截）（2026-12-04 起 ListRow 的標題與說明都不限行數，`subtitleLines` 已移除，DESIGN §3.1） | `ListRow.tsx`、`(tabs)/profile.tsx` |
| 場地頁「找不到場地」閃現 | 載入判斷改用 `isPending`；錯誤但手上已有快取資料時照常顯示資料 | `src/app/venue/[id].tsx` |
| 件數失敗時誤標「尚無收錄場地」 | 件數未取得時清單照樣可點，但不顯示件數、不淡化 | `src/app/county/[code].tsx` |
| 分類磚顯示 0 | `SessionTypeTiles` 新增 `countsKnown`，未取得時顯示「場地數未取得」 | `cards/SessionTypeTiles.tsx`、`district/[code].tsx` |
| 錯誤時狀態列寫「已顯示 0 筆」 | 改成「查詢失敗，請稍後再試」 | `src/app/(tabs)/explore.tsx` |
| 搜尋結果載入中判斷 | 同樣改用 `isPending`，避免快取還原時先閃「沒有符合的場地」 | `src/app/search.tsx`、`district/[code].tsx`、`county/[code].tsx` |
| 找不到頁面沒有下一步 | 場地／縣市／鄉鎮「找不到」空狀態加「回到地圖」 | `venue/[id].tsx`、`county/[code].tsx`、`district/[code].tsx` |
| 營業中徽章寫死色碼 | 移到 `kinds.ts` 的 `OPEN_STATUS`（與招商狀態共用已測過對比的色） | `constants/kinds.ts`、`venue/SessionList.tsx`、`venue/[id].tsx` |

HIG 稽核一併修的項目（觸控目標、modal 取消鍵、深層連結返回、地圖 VoiceOver）見 `docs/audits/HIG_AUDIT.md`。

## 4. 修正後的結果

### 4.1 finish_lint

```
design-qa finish lint: FINDINGS  (95 files; 0 blocker, 0 high, 1 warn; template traits 0 -> generic risk LOW)
[WARN] TOKEN_DRIFT  22 distinct raw colors/arbitrary values outside token files (limit 12).
```

排除 `src/constants/kinds.ts` 再跑一次：`CLEAN (95 files; 0 blocker, 0 high, 0 warn; template traits 0 -> generic risk LOW)`。

### 4.2 rendered_audit（真實鍵盤 Tab 走訪）

| Snapshot | 寬度 | 狀態 | 結果 | waived |
|---|---|---|---|---|
| 11 條路由（亮色） | 320 | 有資料 | 11／11 CLEAN | 0 |
| 11 條路由（亮色） | 390 | 有資料 | 11／11 CLEAN | 0 |
| 首頁、找攤位、場地、縣市（試點）、區域、搜尋、我的（暗色） | 390 | 有資料 | 7／7 CLEAN | 38（見 §5） |
| 首頁、找攤位、場地、縣市（試點）、區域、搜尋（暗色） | 320 | 有資料 | 6／6 CLEAN | 34（見 §5） |
| 找攤位、區域、場地、縣市（試點）、搜尋 | 320 | 載入中 | 5／5 CLEAN | 0 |
| 同上 | 320 | 錯誤 400 | 5／5 CLEAN | 0 |
| 同上 | 320 | 錯誤 429（限流） | 5／5 CLEAN | 0 |
| 區域無場地、搜尋無結果、搜尋「台中」長清單、找攤位篩到 0 筆、收藏有資料、場地不存在 | 320 | 空／長內容／其他 | 6 張皆 0 blocker、0 high（找攤位篩選那張有 `FOCUS_UNVERIFIED` WARN，見 §5） | 0 |
| 附近：定位成功／在國外／拒絕定位 | 320 | 附近區塊 | 0 blocker、0 high（同上，只有 `FOCUS_UNVERIFIED` WARN） | 0 |
| 首頁、找攤位、場地、縣市 | 1440 | 有資料 | 4／4 CLEAN | 0 |
| 找攤位＋「星期」篩選 sheet 開啟 | 320 | modal 開啟 | CLEAN | 22（見 §5） |

320 寬全部沒有水平捲動（`scrollWidth == innerWidth`）。

### 4.3 鍵盤操作與導覽（Playwright）

- 篩選 sheet：Tab 到「星期」chip → Enter 開啟 → 焦點進到 sheet、Tab 只在 sheet 內循環（今天、週一…週日、不限、關閉選項）→ Esc 關閉 → 焦點回到「星期」chip；Enter 選「週五」後 chip 顯示「星期，週五，已選取」。
- 深層連結 `/venue/…` 點返回 → `/`（修正前沒有返回鍵）；深層連結 `/search` 按「取消」→ `/`。
- 首頁 → 搜尋 → 取消 → 首頁；縣市 chip → `/county/66000` → 東區 → 場地卡片 → 瀏覽器返回回到 `/district/66000020`；過程沒有 page error。
- 地圖點「臺中市」path → `/county/66000`；縣市圖點區 → `/district/66000020`（地圖改成無障礙圖片後，滑鼠／手指點擊照常運作）。

### 4.4 狀態矩陣

```
design-qa state matrix: COMPLETE  (17 surfaces, 100% of required states covered; 0 blocker, 0 high, 0 warn)
```

| 介面 | 種類 | 載入中 | 空 | 錯誤 | 有資料 | 長內容 | 備註 |
|---|---|---|---|---|---|---|---|
| 找攤位清單 | data_view | 骨架＋「搜尋中…」 | 「沒有符合條件的場地」＋放寬條件 | ErrorState＋重新載入 | ✓ | 每頁 20 筆＋載入更多 | |
| 區域場地清單 | data_view | 骨架；磚顯示「場地數未取得」 | 「這一區還沒有收錄場地」＋我要投稿，下面列離這裡最近的 5 個；離島改給縣市的找攤位（2026-12-27） | ✓ | ✓ | FlashList | |
| 縣市鄉鎮清單 | data_view | 骨架 | 非試點「資料建置中」 | 清單可點、不標件數 | ✓ | 29 區 | |
| 場地詳情 | data_view | 骨架，標題維持「場地資訊」 | 找不到＋回到地圖 | ✓ | ✓ | ✓ | |
| 搜尋結果 | data_view | 骨架 | 「找不到「關鍵字」」＋建議＋兩個去處／未輸入「想找哪裡？」 | 22023 改寫成搜尋說法；離線說明場地要連網 | ✓ | 每組先 5 筆＋「顯示全部 N 個」 | 2026-12-04 依 §4.6 更新 |
| 收藏清單 | data_view | 骨架 | 「還沒有收藏」＋「在場地頁按收藏，資料只存在這支手機。」＋去找攤位 | 「收藏讀取失敗」＋重試（不說成沒有收藏）；最新狀態沒讀到時說幾個＋重新讀取 | ✓ | 名稱 2 行 | 本機資料；收藏、取消收藏不經網路（2026-12-04 依 APP_SPEC §4.7 更新） |
| 我的→最後成功更新 | data_view | 「讀取中…」（從手機讀回快取時） | 「還沒有讀過場地資料」 | NA：讀取失敗不改時間（顯示的就是最後一次「成功」） | 「今天／昨天 HH:MM」等 | NA（一行） | 2026-12-04 依 APP_SPEC §4.9 新增，用 e2e `about.spec.ts` 與截圖驗證（沒有重跑 state_matrix_checker）；關於頁的授權按鈕 320 寬折成兩行、不截斷 |
| 附近的場地 | data_view | 定位中轉圈＋骨架 | 「附近 10 公里內還沒有收錄的場地」 | 拒絕／國外各有說明 | ✓ | NA（RPC 有上限） | |
| 附近按鈕 | action | | | | | | busy＝轉圈＋disabled；失敗＝說明卡 |
| 收藏按鈕 | action | | | | | | busy／failure NA：同步更新記憶體（理由見 §6） |
| 篩選 chip、篩選 sheet、搜尋欄 | control | | | | | | focus_visible 皆以鍵盤實測；hover NA（iPhone 觸控） |
| 5 類頁面 | page | | | | | | narrow_320 全部 DONE；wide_1440 4 頁實測，其餘 NA（iPhone 直式、`supportsTablet=false`） |

## 5. 接受的警告與 waiver（每一條都有理由）

| 代碼 | 數量 | 理由 |
|---|---|---|
| `TOKEN_DRIFT`（WARN） | 1 | 原始色碼幾乎都在 `src/constants/kinds.ts`：這是時段／場地類型／可信度／招商狀態的**色彩註冊表**，功能上就是 token 檔（檔名不含 theme/token，linter 認不出來），白字對比由 `contrast.test.ts` 逐一檢查。排除該檔後 lint 為 CLEAN。其餘只剩 `#FFFFFF`（實心徽章上的白字）與 `#000000`（地圖透明點擊區，`fillOpacity 0.001`）。 |
| `TEXT_CONTRAST`（暗色，waived） | 首頁 20、縣市 18（390）；首頁 20、縣市 14（320） | **量測限制，不是實際對比不足。** SVG `<text>` 用 `fill` 屬性上色，底下是縣市色塊（`<path>`），collector 只讀 CSS `color`（預設黑）和頁面底色，量到「黑字在深綠底 1.23:1」。實際配對改用 `hig_checker.py` 驗證：亮色 6.03–11.47、暗色 5.09–9.85，全部 ≥ 4.5:1（10 組，見 HIG_AUDIT §3）。亮色模式的同一批文字也是量測假象（剛好「黑字在米色」會過），同樣以 hig_checker 為準。 |
| `NOT_KEYBOARD_REACHED`（sheet 開啟，waived） | 22 | WCAG 2.4.3／2.1.1：篩選 sheet 是 modal，開著時背景本來就不該拿到焦點；關閉後全部可達（§4.3 實測）。 |
| `FOCUS_UNVERIFIED`（WARN） | 狀態截圖中的控制項 | 狀態截圖用的是 script focus；同一批控制項在 §4.2 的鍵盤走訪都已驗證。 |

另外一個工具限制：技能內建的 `capture_snapshot.mjs` 在 `/search` 會量到 `NO_FOCUS_INDICATOR`，因為搜尋框 autoFocus，「靜止樣式」被量成聚焦樣式。我在 scratchpad 複製一份變體，擷取前先 `blur()` 再量（其他邏輯不變），量到輸入框外框 `borderColor` 由 `rgb(217,201,163)` 變成 `#153E35`，`indicator: true`、`obscured: false`。

## 6. 腳本量不到、要人看的

- [ ] **VoiceOver 實機走一遍主流程**（首頁 → 縣市 → 區域 → 場地 → 收藏），確認地圖圖片的摘要與提示、chip 的選取狀態、分頁列都唸得通。見 HIG_AUDIT「需實機驗收」。
- [ ] 文案朗讀一次：每顆按鈕說清楚按了會怎樣；錯誤訊息都有說下一步（目前白話訊息由 `src/lib/apiError.ts` 統一）。
- [ ] 真實資料：最長的場地名稱、最多時段的場地、慢速網路（目前只用示意資料與攔截請求）。
- [ ] 收藏寫入 SQLite 失敗：依 ADR-0006 重試 3 次後放棄並記錄，畫面不會提示。下次開 App 這筆收藏可能不見。建議 P1b 登入同步時一併加提示（屬 `src/services/storage`，已回報）。
- [ ] 網頁版的限制（只影響網頁預覽，不影響 iPhone）：`hitSlop` 在 react-native-web 不生效，篩選 chip 在網頁是 36px 高（仍 ≥ WCAG 2.5.8 的 24px）；網頁導覽列返回鍵是 30×30px（iPhone 用系統返回鍵）。

## 7. 簽核

- 修正後 rendered：亮色 22／22 CLEAN、暗色 13／13 CLEAN（含 waiver）、載入中與錯誤 15／15 CLEAN、空狀態與其他 6 張＋附近 3 張＋sheet 1 張皆 0 blocker／0 high、1440 寬 4／4 CLEAN。
- 狀態矩陣：17 個介面、100%。
- `npx tsc --noEmit`：0 錯誤；`npx jest`：20 個測試檔、403 個測試全部通過。
- 決定：
  - [ ] 可上線：沒有阻擋項，每個 waiver 都有 WCAG 理由或量測說明
  - [ ] 可上線，附後續事項：§6 的實機項目
  - [ ] 未完成

簽核人：＿＿＿＿＿＿　日期：＿＿＿＿＿＿

---

## 附錄 A：地圖標記＋底部資訊卡（2026-12-01，spec V1.0 地圖頁）

> 範圍：`/`（縣市彙總標記、時段 chip、地圖／清單切換、縣市摘要卡、附近卡）與 `/county/66000`（場地標記、群聚放大、場地摘要卡）。
> 方法同 §1：`finish_lint.py`、`rendered_audit.py`（亮／暗 × 320／390，含真實 Tab 走訪），另以 scratchpad 變體腳本先「打開摘要卡、等彈出動畫結束」再擷取（技能內建腳本只載入網址就量，會量到動畫中途的半透明標記）。
> HIG 快速檢查用 `hig_checker.py batch`（24 項）。截圖與 snapshot 在 session scratchpad，不進 repo。

### A.1 發現與修正

| 發現 | 嚴重度 | 修正 |
|---|---|---|
| 摘要卡開著時，Tab 到卡片後面的縣市 chip／鄉鎮列會被卡片整個蓋住（`FOCUS_OBSCURED`，首頁 32 個、縣市頁 33 個） | blocker | 卡片是非強制回應（地圖要能繼續點），所以不鎖焦點；改成網頁版 `focusin` 時若元素落在卡片範圍就捲到卡片上方，捲動內容底部同時留出卡片高度的空白。修正後 0 個 |
| 打開卡片時被點的標記（320 寬）被卡片蓋住，看不到選取狀態 | 體驗 | 卡片出現後，若觸發元素被蓋住就捲到卡片上方（網頁）；原生版見 A.3 |
| 選取／聚焦外圈用橘色 `mapHighlight`，在深綠的試點縣市上只有 1.96:1（暗色 1.56:1），未達 WCAG 1.4.11 的 3:1 | blocker（hig_checker） | 改成雙層外圈（主文字色＋地圖描邊色），任何底色至少一層 ≥ 5.09:1；選取時標記同時放大，不只靠顏色 |
| 選取中的標記外圈蓋住鄰區名稱（「外埔區」只剩半個字） | 體驗 | 被標記蓋住的鄉鎮名稱不畫；選取中的標記用 44pt 範圍判斷。放大時只替可視範圍內的區排標籤 |
| 縣市圖放大後 `layout` 檢查器把 SVG 裡被裁掉的 path 算成溢出 | 量測誤判 | `e2e/support/layout.ts` 增加規則：被 `overflow: hidden/clip` 或 `<svg>` 裁切、且裁切的祖先本身在視窗內，才略過；對照組（150vw 探針）仍抓得到 |
| 抓取條原本只是裝飾，iPhone 使用者會想往下拖 | HIG | 抓取條＋標題列可往下拖曳關閉（> 80pt 或快速下滑，否則彈回；react-native-gesture-handler v3 `usePanGesture`）；關閉按鈕（44pt）與 Esc 是等價替代（WCAG 2.5.7） |
| 技能腳本量到「13」只有 2.56:1 | 量測誤判 | 擷取時標記還在彈出動畫（半透明）；等動畫結束重量：白字在 #B45309 為 5.02:1，亮色全部 CLEAN |

### A.2 結果

- `finish_lint`：23 個檔案 CLEAN（0 blocker／0 high／0 warn）。
- rendered（修正後）：亮色 8／8 CLEAN（首頁、首頁＋縣市卡、縣市頁、縣市頁＋場地卡 × 320／390）。暗色 8 張只剩 `TEXT_CONTRAST`，全部是 §5 已記錄的 SVG `<text>` 量測假象（collector 讀不到 `fill`，量成黑字 `rgb(0,0,0)`）；逐筆確認沒有其他代碼。
- `hig_checker.py batch`（24 項：卡片標題／副標／金額、關閉鈕、主要按鈕、縣市標記數字、群聚數字、件數 pill、標記描邊、聚焦外圈 × 亮暗；關閉鈕、標記、主要按鈕、看全縣市的觸控尺寸）：修正後全部通過。
- 觸控目標：每個標記（單一場地、群聚、縣市）固定 44×44pt 透明觸控區，距離 < 44pt 的標記先合成群聚，所以觸控區不會互相重疊（`clusterScreenPoints` 有 150 個隨機點的單元測試；e2e 量測每個標記 ≥ 44×44）。
- 動畫：標記彈出約 240ms、卡片滑入 240ms；e2e 有對照組（一般設定量得到半透明與位移）與減少動態效果組（第一個畫格就是透明度 1、無 transform）。

### A.3 HIG 快速檢查（底部卡）與要實機驗收的項目

> 下面三個「實機」項目已併入 [IPHONE_ACCEPTANCE.md](../IPHONE_ACCEPTANCE.md) A3、A13-6（2026-12-04）。

- 抓取條／關閉：有抓取條（可拖曳）＋ 44pt 關閉鈕＋網頁 Esc。🟢 e2e 驗證
- 安全區：首頁卡片在分頁列上方；縣市頁（沒有分頁列）卡片底部加 `useSafeAreaInsets().bottom`。🟡 需 iPhone 實機看 Home 指示條
- VoiceOver 焦點：開卡與換內容時焦點移到卡片標題（原生 `AccessibilityInfo.sendAccessibilityEvent(…, 'focus')`；網頁 `focus()`，e2e 驗證 `toBeFocused`），關閉後焦點回到標記（網頁 e2e 驗證）。🟡 原生版需實機確認
- 非強制回應：卡片開著時地圖仍可操作（點別的標記直接換內容），不是 modal sheet，所以不設 `accessibilityViewIsModal`。
- [ ] 實機：VoiceOver 下卡片後面的元素被聚焦時，iOS 會不會自動捲到卡片上方（網頁版已處理；原生版沒有對應的 focus 事件，目前只靠內容底部留白）
- [ ] 實機：打開卡片時被點的標記若被卡片蓋住，原生版不會自動捲動（網頁版會）
- [ ] 實機：往下拖曳關閉的手感（距離 80pt、速度 800pt/秒）
