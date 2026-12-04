# Apple HIG 稽核報告（apple-hig-expert 技能）

**App 名稱：** 攤販人生（Vendor Life Taiwan）
**平台：** iOS（iPhone 直式，`supportsTablet: false`；Expo SDK 58／React Native 0.88，Expo Go 執行）
**稽核方式：** Mode 2：HIG audit（`templates/hig-audit-template.md`＋`scripts/hig_checker.py`）；量測來源為網頁輸出版在 320／390pt 寬的實際排版與原始碼。
**日期：** 2026-11-30（台灣時間 12-01）

> **結論先講：HIG 分數 81／100（🟡 需要再打磨）。** 可量測的核心項目全部通過（hig_checker 核心 79 項 100 分）。扣分集中在三處：地圖上小縣市直接點擊區小於 44pt（已有等價的縣市清單）、沒有採用 Liquid Glass／原生分頁列、以及 VoiceOver 與大字級還沒在實機走過。
>
> 信心標記：🟢 工具驗證／🟡 需要實機／🔴 推測

## 0. hig_checker 結果

```bash
python3 -I .claude/skills/apple-hig-expert/scripts/hig_checker.py batch audit-core.json   # 63 組文字對比＋16 種觸控目標
python3 -I .claude/skills/apple-hig-expert/scripts/hig_checker.py batch map-labels.json   # 地圖標籤實際配對 10 組
python3 -I .claude/skills/apple-hig-expert/scripts/hig_checker.py batch audit-map.json    # 地圖直接點擊區 7 項
```

| 批次 | 項目數 | 分數 | 違規 |
|---|---|---|---|
| 核心（亮／暗 17 組 token 配對×2、29 種實心徽章白字、16 種觸控目標） | 79 | **100** | 無 |
| 地圖標籤（實際填色上的標籤色，亮暗各 5） | 10 | **100** | 無 |
| 地圖直接點擊區（390pt 寬） | 7 | 60 | 基隆市 20×20、新竹市 29×29、嘉義市 29×29、臺北市 path 21×28 |

對比最低的幾組（都 ≥ 4.5:1）：白字在 `#B45309`（主要按鈕、黃昏市場、商圈、資料可能過時）5.02、白字在 `#15803D`（日間市場）5.02、白字在 `#C2410C`（假日市集、市集場地）5.18。🟢

觸控目標（pt，hitSlop 依程式碼加計，iOS 有效）：Button 48 高、Chip 44、篩選 chip 36＋上下各 4＝44、清單／地圖切換 40＋上下各 2＝44（**本次新增 hitSlop**）、區域頁 segment 44（**本次由 42 改 44**）、ListRow 56、收藏移除 44×44、搜尋清除 44×48（**本次改成整塊可點**）、搜尋「取消」44×44（**本次新增**）、分頁列每格 78×56、收藏鍵 48、時段磚 88、sheet 選項 48、定位提示 36＋上下各 8＝52（拒絕定位的那顆**本次補 hitSlop**）。🟢

## 1. Visual Design & Aesthetic（16／20）

- [ ] **Liquid Glass**：沒有採用。分頁列是 `expo-router/js-tabs`（JS 繪製、不透明），iOS 26 不會自動套 Liquid Glass。要用必須換原生分頁列（例如 expo-router 的 native tabs），屬技術棧變更，需另寫 ADR 並確認 Expo Go 支援。🔴
- [x] **Typography**：系統字（iOS 為 PingFang TC），字級分 display／title／heading／body／caption，中文行高 ≥ 1.4；金額、日期用等寬數字。🟢
- [x] **Color**：全部走 `Colors.light／dark` 語意 token，`userInterfaceStyle: automatic`；暗色模式 13 張 snapshot 皆通過（SVG 標籤以 hig_checker 驗證）。🟢
- [x] **Spacing**：4／8 為基礎的間距 token（2、4、8、12、16、24、32）。🟢

**Notes：** 分頁圖示用 lucide 線條圖示，選取與未選取都是線條，只靠顏色＋標籤區分。SF Symbols 慣例是選取時用填色版本，建議之後評估（lucide 圖示可加 `fill`）。🔴

## 2. Navigation & Layout（18／20）

- [x] **Platform Native**：5 個分頁（HIG 上限 5）＋原生 Stack，返回鍵 `minimal` 樣式。🟢
- [x] **深層連結可返回（本次修正）**：根 layout 加 `unstable_settings = { anchor: '(tabs)' }`（SDK 58 用 `anchor`，`initialRouteName` 已 deprecated，查 `node_modules/expo-router/build/layoutAnchor.js` 確認）。修正前直接開 `/venue/…` 沒有返回鍵；修正後 Playwright 實測返回到 `/`。🟢
- [x] **Modal 一定有關閉鍵（本次修正）**：搜尋是 `presentation: 'modal'`，原本只能下滑關閉；加上右上「取消」（`accessibilityLabel="取消搜尋"`、hint「關閉搜尋，回到上一頁」），可返回就 `router.back()`，否則回首頁。🟢
- [x] **Reachability**：找攤位的篩選列與清單／地圖切換放在分頁列正上方（拇指區）。🟢
- [x] **Safe Areas**：分頁首頁用 `SafeAreaView edges=['top']`；分頁列高度＝56＋底部安全區；篩選 sheet 底部加 `insets.bottom`；Stack 內頁 `contentInsetAdjustmentBehavior="automatic"`。🟡（Dynamic Island／Home 指示條要實機看）
- [ ] **Information Density**：分頁列內容高 56pt（系統 49pt），是為了中文標籤不被裁切的刻意選擇，可接受。

## 3. Accessibility（25／30）

- [x] **VoiceOver 標籤**
  - 地圖（**本次修正**）：原本外層 View 設 `accessible={false}` 又給 label，等於沒作用；縣市 path 沒有設 `accessible`，VoiceOver 直接跳過地圖，也沒人告訴使用者下面有清單。現在全台地圖與縣市地圖都是一個 `accessibilityRole="image"` 元素，label 唸摘要（「台灣縣市地圖。臺中市為試點縣市，其他縣市資料建置中。」／「臺中市鄉鎮市區地圖，12 個區已有收錄場地。」），hint 指向下方清單，並用 `onAccessibilityTap` 接住點兩下。🟢（程式）🟡（實機）
  - 為什麼不把每個縣市 path 開成無障礙元素：react-native-svg 在 iOS 只支援 `accessible`＋`accessibilityLabel`（查 `RNSVGFabricConversions.h`），沒有 role／hint；VoiceOver 點兩下是點在元素外框中心，新北市的外框中心落在臺北市、嘉義縣落在嘉義市，會被導到錯的縣市。等價路徑是地圖下方的縣市 chip（44pt、有 label 與 hint）。
  - 區域 chip（**本次補 hint**）：「地圖與縣市清單只顯示北部」等；縣市 chip 原本就有「臺中市，試點，N 個場地」與「查看臺中市的鄉鎮市區」。
  - 首頁搜尋列（**補 hint**「開啟搜尋畫面」）、附近場地卡（**補 hint**「查看場地資訊」）、拒絕定位提示（**補 hint**「開啟系統設定的定位權限」）。
  - 篩選 chip：「星期，週五，已選取」＋hint「開啟選項」；sheet 選項是 radio／checkbox 並帶狀態；清單／地圖切換是 tablist／tab。🟢
- [ ] **Tap Targets**：核心控制項全部 ≥ 44pt（§0）。地圖上的小縣市直接點擊區仍小於 44pt（4 項），因為放大點擊圓會蓋到鄰近縣市；以縣市清單作為等價路徑（WCAG 2.5.8 Equivalent），接受。🟢
- [x] **Dynamic Type**：`AppText` 不關 `allowFontScaling`；chip 與切換鍵上限 1.5 倍；分頁標籤跟隨系統字級。**本次** Button 標籤改為最多兩行、地圖連結在窄螢幕自動上下排，大字級不再截成「…」。🟡（AX1–AX5 要實機看分頁標籤與 36pt 篩選 chip）
- [x] **Contrast**：63 組全部 ≥ 4.5:1（最低 5.02）；地圖標籤 10 組 ≥ 5.09。🟢

## 4. Interaction & Motion（16／20）

- [x] **減少動態效果**：骨架呼吸、地圖點擊放大、收藏彈跳都看 `useReducedMotion()`；**本次** 篩選 sheet 在減少動態時改用淡入（原本固定 slide）。🟢
- [x] **Haptics**：只有收藏用（加入 Medium、取消 Light），網頁不觸發；用得節制、有意義。🟡（手感要實機）
- [ ] **Predictability**：篩選 sheet 上方有 grabber（小橫條），但目前不能往下拖關閉，只能點遮罩、按「不限／完成」或 Android 返回鍵。HIG 的 grabber 代表可以拖曳；建議二擇一：用 react-native-gesture-handler（Expo Go 內建）做下拉關閉，或拿掉 grabber。屬設計決定，本次未改。🔴
- [x] 收藏彈跳用 spring；搜尋 modal 可下滑關閉（原生）。

## 5. Platform Features（6／10）

- [x] 定位權限只在使用者按「附近」或「使用我的位置」時才詢問（`requestForegroundPermissionsAsync`），只申請前景權限；權限說明文字（`app.json`）：「攤販人生使用你的位置來顯示附近的市場與活動。位置只用於查詢，不會被儲存。」清楚說明用途。已確認帶座標的查詢不寫入離線快取（`src/features/venues/hooks.ts` 只在 `near === null` 時持久化），「不會被儲存」屬實。🟢（2026-12-03 補記：權限文字已依 [ADR-0014](../adr/0014-admin-create-venue-and-dashboard.md) 改寫，加上「管理員新增場地時，可以把目前位置存成場地的位置」；同日「改位置」也能用目前位置，改成「管理員新增或修改場地時」）
- [x] 外部地圖交給 Apple 地圖／Google 地圖（URL），iOS 直接開地圖 App；`vendorlife://` scheme 可深層連結。🟢
- [ ] Dynamic Island、Live Activities、小工具：P1 僅限 Expo Go 內建模組，不適用。

## 本次改動一覽（`src/`）

| 檔案 | 改了什麼 |
|---|---|
| `src/app/_layout.tsx` | `unstable_settings.anchor = '(tabs)'`：深層連結有返回鍵 |
| `src/app/search.tsx` | 右上「取消」鍵；焦點外框畫在輸入框本身；清除鍵整塊 44pt；載入判斷改 `isPending` |
| `src/app/district/[code].tsx` | segment 由 42pt 改 44pt；找不到頁加「回到地圖」 |
| `src/components/find/ViewToggle.tsx` | 40pt 項目上下 hitSlop 2pt＝44pt |
| `src/components/find/FindFilterBar.tsx` | 拒絕定位提示鍵補 hitSlop 與 hint |
| `src/components/find/FilterSheet.tsx` | 減少動態效果時改淡入 |
| `src/components/map/TaiwanMap.tsx`、`CountyMap.tsx` | 地圖成為一個 VoiceOver 圖片元素（摘要 label＋hint＋接住點兩下） |
| `src/app/(tabs)/index.tsx` | 搜尋列、區域 chip、附近場地卡補 hint |
| `src/components/common/Button.tsx`、`venue/ExternalMapLinks.tsx` | 大字級／窄螢幕不截字 |
| `src/components/common/ListRow.tsx` | 新增 `accessibilityHint`、`subtitleLines`（`subtitleLines` 於 2026-12-04 移除：標題與說明都不限行數，DESIGN §3.1） |

## 需實機驗收（iPhone，Expo Go）

下表已併入照順序一次走完的 [IPHONE_ACCEPTANCE.md](../IPHONE_ACCEPTANCE.md)（2026-12-04）；在那裡打勾後回來更新這裡。

| 項目 | 怎麼驗 | 為什麼腳本驗不到 |
|---|---|---|
| VoiceOver 主流程 | 開 VoiceOver，首頁 → 地圖（應唸摘要與提示，點兩下**不應**跳到任何縣市）→ 縣市 chip → 區域 → 場地 → 收藏 → 收藏分頁 | 網頁只能驗 aria 屬性，`onAccessibilityTap` 只在 iOS 生效 |
| 返回鍵的 VoiceOver 名稱 | `headerBackButtonDisplayMode: 'minimal'` 時返回鍵唸「返回」還是上一頁標題 | 原生 UINavigationBar 行為 |
| 分頁列在 AX1–AX5 字級 | 設定 → 輔助使用 → 顯示與文字大小 → 更大的文字，打開「更大的輔助使用字級」拉到最大：標籤最多放大 1.5 倍、分頁列跟著加高（2026-12-04 起，DESIGN §3.1），標籤不被裁切、不壓到 Home 指示條；長按分頁應出現大型內容檢視器（React Navigation 的分頁按鈕有開 `accessibilityShowsLargeContentViewer`；這一格原本寫「沒有」，2026-12-04 查程式更正） | 需要系統字級 |
| 36pt 篩選 chip 在大字級 | chip 文字上限 1.5 倍，確認不被裁切 | 同上 |
| 收藏的觸覺回饋手感 | 加入／取消收藏各按一次 | 觸覺只能實機感受 |
| 減少動態效果 | 開啟後點縣市、收藏、開篩選 sheet，應無放大／彈跳／滑入 | 系統設定 |
| Liquid Glass | iOS 26 上看分頁列、導覽列外觀；JS 分頁列不會有玻璃材質 | 需要 iOS 26 裝置；是否改原生分頁列需 ADR |
| 安全區 | 有 Dynamic Island 的機型：標題不被遮；Home 指示條不蓋到篩選列與分頁列 | 需要實機 |
| 定位權限文字與設定路徑 | 第一次按「附近」看權限視窗文字；拒絕後的提示「設定 → 隱私權與安全性 → 定位服務」是否與手機上的選單名稱一致 | 系統對話框與 iOS 版本 |
| 搜尋 modal | 下滑與「取消」都能關；開啟時鍵盤自動彈出 | 原生 modal 手勢 |

## Final Score：81／100（🟡 70–84：需要再打磨）

| 區塊 | 分數 |
|---|---|
| Visual Design | 16／20 |
| Navigation & Layout | 18／20 |
| Accessibility | 25／30 |
| Interaction & Motion | 16／20 |
| Platform Features | 6／10 |

## Primary Recommendations

1. **實機跑一次 VoiceOver 主流程**（上表第一項），特別確認地圖點兩下不會誤導航。🟡
2. **篩選 sheet 的 grabber**：做下拉關閉，或拿掉 grabber，讓外觀與行為一致。🔴
3. **Liquid Glass／原生分頁列**：iOS 26 的系統外觀需要原生分頁列；是否值得為此改技術棧，先寫 ADR 評估 Expo Go 相容性。🔴
4. **分頁圖示選取態**：考慮選取時改填色圖示，貼近 SF Symbols 慣例。🔴
5. **地圖小縣市**：P2 可考慮「點地圖先放大該區、再選縣市」，讓直接點擊也達到 44pt；在那之前縣市清單是正式的無障礙路徑。🔴
