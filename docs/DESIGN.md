# 攤販人生 設計規範（DESIGN）

> 版本：2026-12-10｜適用：P1（全國開放，[ADR-0019](./adr/0019-nationwide-open.md)；第一個有資料的是臺中市）
> 程式對應：[`src/constants/theme.ts`](../src/constants/theme.ts)（色彩、字級、間距、圓角）、[`src/constants/kinds.ts`](../src/constants/kinds.ts)（類型色與圖示）、[`src/lib/contrast.ts`](../src/lib/contrast.ts)（對比計算）
> **本文件與 theme.ts／kinds.ts 不一致時，以程式現值為準**；已知差異列在文末「§9 與程式碼的差異（待辦）」。
> 相關文件：畫面與流程 [APP_SPEC.md](./APP_SPEC.md)、資料欄位 [DATABASE.md](./DATABASE.md)、地圖技術 [ADR-0001](./adr/0001-map-stack.md)、離線與請求 [ADR-0006](./adr/0006-offline-cache-and-request-control.md)

---

## 1. 設計原則

| # | 原則 | 具體做法 |
|---|---|---|
| 1 | **台灣市集插畫風 × 現代地圖介面** | 品牌感只放在「地圖、空狀態、插圖」；資訊區（卡片、攤位費、徽章）一律乾淨、高對比、好掃讀。米黃底＋深綠字為主調；不用漸層、紙紋貼圖（強光下難讀、增加檔案大小）。 |
| 2 | **Mobile-first、iPhone 單手** | 常按的東西放**螢幕下半部**：搜尋列、篩選 chip、「導航／電話／報名」行動列、底部分頁。上半部只放標題與狀態。觸控目標 ≥ 44×44pt。 |
| 3 | **戶外強光高對比** | 文字對比 ≥ 4.5:1（內文盡量 ≥ 7:1）；字重 ≥ 400，不用細體與淺灰小字；重要資訊不疊在照片上。 |
| 4 | **夜間使用 → 完整暗色模式** | 夜市攤販晚上看手機。跟隨系統（app.json `userInterfaceStyle: automatic`），真實地圖同步切暗色。暗色是**重新選色並驗證對比**，不是把亮色反轉。 |
| 5 | **中文排版** | 系統字（iOS＝PingFang TC），不打包字型；行高 ≥ 1.4（內文 1.5）；金額、日期、距離用 `fontVariant: ['tabular-nums']`；支援動態字級（不關 `allowFontScaling`）。 |
| 6 | **誠實呈現** | 可信度、合法性、「示意」永遠看得到；顏色不是唯一訊號（**圖示＋文字＋顏色**三者並用，色弱可辨）。 |

**基準機型**：iPhone SE（寬 375pt）不得破版、不得水平捲動；iPhone 12 等級冷啟動 2 秒內可點縣市。

**畫面分區（由上到下）**
1. 標題列：頁名、狀態（離線 banner 出現在此下方）。不放常用按鈕。例外：找攤位標題右邊的「我要賣什麼」（不常用的次要入口；操作區已經放滿篩選 chip 與清單／地圖切換，放在標題列地圖模式也看得到，2026-12-11，[ADR-0020 補充二](./adr/0020-stall-item-lists.md)）。
2. 內容區：地圖、清單、詳情。
3. 操作區（拇指區）：搜尋列／篩選 chip／詳情頁行動列。
4. 底部分頁。

**文字格式**
- 數字與中文之間加半形空格：「30 公里」「每週 2 天」。標點用全形（，。：「」（））。
- 金額：`NT$1,200`；區間 `NT$600–800`（en dash）；單位後綴沿用 `src/lib/fee.ts`（例：`NT$800／日`）。
- 日期：`2026/11/02`；跨午夜時段：`17:00–翌日 01:00`。
- 官方名稱用「臺」（臺中市）；地圖短標籤可用「台中」（來自地圖資產 `shortName`）。

---

## 2. 色彩

### 2.1 品牌原色（theme.ts `Brand`）

品牌原色**不直接當文字色**；文字一律用 §2.2 的語意 token。

| Token | 色碼 | 用途 | 禁止 |
|---|---|---|---|
| `brand.forest` | `#153E35` | 主色、文字、次要按鈕底 | 暗色底上當文字（黑底 1.77） |
| `brand.orange` | `#D97706` | 裝飾、圖示、大面積色塊、地圖選取描邊 | 當文字（米黃底 2.58）、白字按鈕底（3.19） |
| `brand.cream` | `#F5E6C8` | 亮色背景、暗色主文字 | — |
| `brand.brick` | `#C2410C` | 假日市集底色（白字 5.18） | 米黃底上當文字（4.20） |
| `brand.grass` | `#166534` | 早市、官方確認 | — |
| `brand.purple` | `#7C3AED` | 夜市 | — |
| `brand.slate` | `#64748B` | 只作圖示 | 米黃底上當文字（3.86） |
| `brand.temple` | `#B91C1C` | 廟會 | — |

### 2.2 語意 token（亮／暗兩套）

左欄是本文件用的語意名稱，右側是 theme.ts `Colors.light / Colors.dark` 的實際鍵名。

| 語意名稱 | theme.ts 鍵 | 亮 | 暗 | 用途 |
|---|---|---|---|---|
| `bg` | `background` | `#F5E6C8` | `#0F1F1B` | 畫面背景 |
| `surface` | `card` | `#FFFBF2` | `#173029` | 卡片、清單列、分頁列 |
| `surface.muted` | `surfaceMuted` | `#EFE2C4` | `#1E3B33` | 輸入框、未選 chip、估算框 |
| `border` | `border` | `#D9C9A3` | `#2B4A41` | 分隔線（裝飾，不承載資訊） |
| `text.primary` | `text` | `#153E35` | `#F5E6C8` | 主要文字 |
| `text.secondary` | `textSecondary` | `#475569` | `#C9BFA8` | 次要文字、日期、來源 |
| `text.accent` | `accentText` | `#92400E` | `#FBBF24` | 金額、強調 |
| `action.primary` | `primary`／`onPrimary` | `#B45309`／`#FFFFFF` | `#F59E0B`／`#0F1F1B` | 主要按鈕 |
| `action.secondary` | `secondary`／`onSecondary` | `#153E35`／`#FFFFFF` | `#F5E6C8`／`#0F1F1B` | 次要按鈕、已選 chip |
| `tint` | `tint` | `#153E35` | `#FBBF24` | 分頁選取、連結 |
| `tab.inactive` | `tabInactive` | `#475569` | `#C9BFA8` | 未選分頁 |
| `demo` | `demoBg`／`demoText` | `#92400E`／`#FFFFFF` | `#FBBF24`／`#0F1F1B` | 「示意」徽章 |
| `warning` | `warningBg`／`warningText` | `#FDF0D5`／`#7C2D12` | `#3A2A12`／`#FDE68A` | 免責聲明、離線／錯誤 banner |
| `skeleton` | `skeleton` | `#E9DBBB` | `#213F37` | 載入骨架 |
| `overlay` | `overlay` | `rgba(15,31,27,0.4)` | `rgba(0,0,0,0.5)` | sheet 背後遮罩 |

地圖專用 token 見 §6.1。

### 2.3 場次類型色（kinds.ts `SESSION_TYPES`）

規則：類型一律「圖示＋文字」一起出現。`solid` 是白字可讀的底色；`accent` 只畫圖示或色條。

| 類型 | 圖示 | 底色（白字對比） | 亮色圖示 | 暗色圖示 |
|---|---|---|---|---|
| 早市 | Sunrise | `#166534`（7.13） | `#166534` | `#86EFAC` |
| 黃昏市場 | Sunset | `#B45309`（5.02） | `#D97706`（見 §9） | `#FBBF24` |
| 夜市 | MoonStar | `#7C3AED`（5.70） | `#7C3AED` | `#C4B5FD` |
| 假日市集 | Tent | `#C2410C`（5.18） | `#C2410C` | `#FDBA74` |
| 廟會 | Landmark | `#B91C1C`（6.47） | `#B91C1C` | `#FCA5A5` |
| 日間市場 | Sun | `#15803D`（5.02） | `#15803D` | `#BBF7D0` |
| 其他 | Store | `#475569`（7.58） | `#64748B` | `#CBD5E1` |

### 2.4 可信度狀態色（kinds.ts `CREDIBILITY`）

| 標籤 | 何時顯示 | 圖示 | 底色（白字對比） | 暗色圖示 |
|---|---|---|---|---|
| 官方確認 | `official_confirmed` 且未過時 | ShieldCheck | `#166534`（7.13） | `#86EFAC` |
| 近期確認 | `staff_verified` 且未過時 | BadgeCheck | `#1D4ED8`（6.70） | `#93C5FD` |
| 待驗證 | `community_reported`／`unverified`；從未確認（不論等級） | CircleHelp | `#475569`（7.58） | `#CBD5E1` |
| 資料可能過時 | 確認過、時效為 stale／historical（**優先於上面三者**） | Clock | `#B45309`（5.02） | `#FBBF24` |

時效門檻（例：攤位費 30／90／180 天）由 `freshness_policies` 決定，見 [DATABASE.md](./DATABASE.md)；前端計算在 `src/lib/freshness.ts`。

### 2.5 招商狀態色（kinds.ts `RECRUITMENT_STATUS`）

| 狀態 | 底色（白字） | 圖示 |
|---|---|---|
| 招商中、常態招商 | `#166534` | Megaphone |
| 尚未公告、已截止 | `#475569` | Megaphone |
| 已額滿 | `#B91C1C` | Megaphone |

### 2.6 合法性徽章色（`venues.legal_basis`；**程式尚未實作，本表為規格**）

合法性用「外框（outline）」樣式，和可信度的「實心」樣式區分。

| legal_basis | 顯示文字 | 圖示 | 亮（框線＝文字） | 暗 |
|---|---|---|---|---|
| `public_market` | 公有市場 | Scale | `#153E35` | `#F5E6C8` |
| `vendor_zone` | 攤販集中區 | Scale | `#153E35` | `#F5E6C8` |
| `licensed_night_market` | 合法夜市 | Scale | `#153E35` | `#F5E6C8` |
| `private_land` | 私人場地 | Scale | `#153E35` | `#F5E6C8` |
| `private_market` | 民有市場 | Scale | `#153E35` | `#F5E6C8` |
| `event_permit` | 活動許可 | Scale | `#153E35` | `#F5E6C8` |
| `unknown` | 合法性未查證 | ShieldQuestion | `#475569` | `#CBD5E1` |

### 2.7 區域色（提案，之後要依區域上色時才用）

地圖目前只用「已有資料／資料建置中／按壓」三態（§6.1；2026-12-10 起看件數，ADR-0019）。之後要依區域上淡色時用下表，標籤一律加 halo。

| 區域 | 亮 | 暗 | 標籤對比（亮／暗） |
|---|---|---|---|
| 北部 | `#CFE0D4` | `#234A3E` | 8.61／8.03 |
| 中部 | `#E9D49A` | `#4A4222` | 8.10／8.14 |
| 南部 | `#EFC7A8` | `#4E3322` | 7.56／9.36 |
| 東部 | `#C9DBE6` | `#1F3D4E` | 8.33／9.28 |
| 離島 | `#D9D0EA` | `#3A3152` | 7.99／9.78 |

（標籤色：亮 `#153E35`、暗 `#F5E6C8`。）

### 2.8 WCAG 對比表

標準：一般文字 ≥ 4.5:1；大字（≥ 18pt 粗體或 ≥ 24pt）≥ 3:1；圖示與圖形 ≥ 3:1。
數值以 WCAG 2.x 相對亮度公式計算（與 `src/lib/contrast.ts` 相同）。

**A. 原色票的問題與修正（必須遵守）**

| 前景 | 背景 | 對比 | 結果 → 改用 |
|---|---|---|---|
| `#64748B` 灰藍字 | `#F5E6C8` 米黃 | 3.86 | 不合格 → 次要文字 `#475569`（6.15） |
| 白字 | `#D97706` 暖橘 | 3.19 | 不合格 → 主要按鈕底 `#B45309`（5.02） |
| `#D97706` 暖橘字 | 米黃 | 2.58 | 不合格 → 強調文字 `#92400E`（5.75）或 `#9A3412`（5.93） |
| `#C2410C` 磚紅字 | 米黃 | 4.20 | 不合格 → 同上 |
| `#153E35` 深綠字 | 米黃 | 9.61 | 合格 |
| 白字 | `#153E35` 深綠 | 11.85 | 合格 |
| 白字 | `#7C3AED` 紫 | 5.70 | 合格 |
| 白字 | `#166534` 青草綠 | 7.13 | 合格 |
| 白字 | `#C2410C` 磚紅 | 5.18 | 合格 |
| `#F5E6C8` 米黃字 | `#0F1F1B` 暗色底 | 13.83 | 合格 |
| `#153E35` 深綠字 | 黑底 | 1.77 | 不合格 → 暗色模式不得沿用亮色前景 |

**B. theme.ts 現行組合（全部 ≥ 4.5）**

| 組合 | 亮 | 暗 |
|---|---|---|
| `text` / `background` | 9.61 | 13.83 |
| `text` / `card` | 11.47 | 11.42 |
| `text` / `surfaceMuted` | 9.22 | 9.85 |
| `textSecondary` / `background` | 6.15 | 9.33 |
| `textSecondary` / `card` | 7.34 | 7.71 |
| `textSecondary` / `surfaceMuted` | 5.90 | 6.65 |
| `accentText` / `background` | 5.75 | 10.21 |
| `accentText` / `card` | 6.86 | 8.44 |
| `accentText` / `surfaceMuted` | 5.52 | 7.28 |
| `onPrimary` / `primary` | 5.02 | 7.94 |
| `onSecondary` / `secondary` | 11.85 | 13.83 |
| `demoText` / `demoBg` | 7.09 | 10.21 |
| `warningText` / `warningBg` | 8.30 | 11.09 |
| `tint` / `card`（分頁列） | 11.47 | 8.44 |
| `tabInactive` / `card` | 7.34 | 7.71 |
| `mapLabel` / `mapLand` | 8.02 | 7.89 |
| `mapLabel` / `mapLandDim` | 9.13 | 9.85 |
| `mapStroke`（標籤）/ `mapHasData` | 11.47 | 8.61 |
| `mapStroke`（標籤）/ `mapActive` | 6.03 | 5.09 |

**C. 圖形對比（≥ 3:1）注意事項**
- 亮色 `#D97706` 圖示：米黃底 2.58、卡片底 3.08 → **在米黃底上不合格**（見 §9）。
- 亮色 `#64748B` 圖示：米黃底 3.86 → 合格。
- 暗色所有 `accentDark` 在 `#0F1F1B`／`#173029` 上皆 ≥ 7.4 → 合格。
- 地圖選取描邊 `#D97706` 與陸地 `#E4D3AC` 只有 2.16；暗色選取填色 `#4F9A82` 與陸地 `#2B4A41` 只有 2.91 → 選取狀態**不能只靠顏色**，必須同時加粗描邊＋放大＋底部卡片顯示縣市名（§6.1）。

**自動檢查**：`src/lib/__tests__/contrast.test.ts`（theme.ts 開頭註明）必須涵蓋表 B 全部組合與 §2.3–2.5 的白字底色。新增文字色 token 時同步加進測試，低於 4.5 測試要失敗。

---

## 3. 字級、間距、圓角、陰影

### 3.1 字級（theme.ts `Typography`）

| 名稱 | 字級／行高 | 字重 | 用途 |
|---|---|---|---|
| `display` | 28／38 | 700 | 首頁大標（行高 1.36，見 §9） |
| `title` | 22／31 | 700 | 頁面標題、詳情頁場地名 |
| `heading` | 18／26 | 600 | 區塊標題、卡片場地名 |
| `body` | 16／24 | 400 | 內文 |
| `bodyStrong` | 16／24 | 600 | 金額、重點 |
| `caption` | 13／19 | 400 | 日期、來源、輔助說明 |
| `captionStrong` | 13／19 | 600 | 徽章、chip 文字 |

規則：
- 最小 13pt。例外只有三個：底部分頁標籤（12pt，`TabLabel`）、地圖出處標示（可 11pt）、全台圖的縣市標記（12pt，`MapMarkers`；字大一號，北部的泡泡就要多移開 8pt，§6.1）。
- 不用 `fontWeight` < 400。
- 金額、日期、距離、件數一律 `fontVariant: ['tabular-nums']`。
- **動態字級**：不關 `allowFontScaling`（預設就會放大，程式裡不寫這個屬性），也不用 `adjustsFontSizeToFit`、`minimumFontScale` 把字縮回去；文字容器不寫死高度；字放大時換行、卡片跟著長高，最大字級下卡片改為上下排列。**金額、可信度、場地名在任何字級都不得被截斷**（§8）。
- **字級上限的例外**（`maxFontSizeMultiplier`；值寫在 `src/constants/fontScale.ts` 的 `FontScaleCap`，程式只能用這張表的值，其他地方一律不設上限；2026-12-04 整理）：

  | 位置 | 程式 | 上限 | 為什麼可以設 |
  |---|---|---|---|
  | 底部分頁標籤（`TabLabel`） | `FontScaleCap.tabLabel` | 1.5 | 分頁列高度有限：分頁列依倍率加高（`src/lib/tabBarLayout.ts`，1.5 倍時 64pt）；開輔助字級時長按分頁，iOS 在畫面中間顯示放大的標題（大型內容檢視器） |
  | chip（`Chip`、`FilterChip`、管理員的 `MultiChoiceChips`）與「清單／地圖」切換（`ViewToggle`） | `FontScaleCap.chip` | 1.5 | 一列好幾個並排；同樣的選項在篩選面板裡是完整放大的清單 |
  | 場地頁底部行動列（§5.12；`VenueActionBar`、`FavoriteButton`） | `FontScaleCap.actionBar` | 1.5 | 四格並排；同樣的按鈕在頁面內容裡都有 |
  | 疊在地圖上的按鈕（縣市圖的「看全縣市」，`CountyMap`） | `FontScaleCap.mapControl` | 1.5 | 放太大會蓋住地圖 |
  | 地圖標記裡的字（`MapMarkers`：縣市名稱與件數、群聚的件數） | `FontScaleCap.mapMarker` | 1.2 | 泡泡一個挨一個，字放大會互相蓋住；同樣的資訊在清單與分類磚上可以完整放大 |

- **行數限制的例外**（`numberOfLines`；其他地方一律不設，字放大時換行）：chip（`Chip`、`FilterChip`）與分頁標籤（`TabLabel`）一行——都有放大上限，chip 在可左右捲動的列裡；地圖資訊卡（`MapBottomCard`）的標題最多兩行——卡片有高度上限、標題不在捲動區裡，完整名稱在 VoiceOver 念的名稱與場地頁；管理畫面（`src/components/admin`）的清單列最多兩行——員工工具，點進去看完整內容。
- 自動檢查：Jest `src/components/common/__tests__/fontScaling.test.ts`（不在上面兩項例外裡的上限、行數限制、關掉縮放的寫法都會失敗，也檢查這張表與 `FontScaleCap` 一致）；網頁版 e2e `e2e/large-text.spec.ts`（把字放大到 iPhone 最大的一般字級 1.353 倍與最大的輔助字級 3.571 倍，檢查截斷與左右溢出）。iPhone 實機仍要照 §8 自己測。
- 字型：iOS 系統字（PingFang TC）；web 的字型堆疊見 theme.ts `FontFamily`。

### 3.2 間距（theme.ts `Spacing`，4pt 網格）

| Token | pt | 常用位置 |
|---|---|---|
| `xxs` | 2 | 徽章內圖示與文字 |
| `xs` | 4 | 圖示與文字 |
| `sm` | 8 | chip 之間、徽章之間 |
| `md` | 12 | 卡片之間、卡片內行距 |
| `lg` | 16 | 畫面左右邊距、卡片內距 |
| `xl` | 24 | 區塊之間 |
| `xxl` | 32 | 頁首與內容、空狀態上下 |

觸控最小尺寸：`MIN_TOUCH = 44`。視覺較小的元件（chip 36pt、徽章）用 `hitSlop` 補到 44pt。內容最大寬度 `MaxContentWidth = 720`（平板／網頁置中）。

### 3.3 圓角（theme.ts `Radius`）

| Token | pt | 用途 |
|---|---|---|
| `sm` | 8 | 輸入框、小按鈕、地圖插圖框 |
| `md` | 12 | 卡片、攤位費子卡 |
| `lg` | 16 | 底部 sheet 上緣、大按鈕 |
| `pill` | 999 | chip、搜尋列、徽章 |

### 3.4 陰影（**theme.ts 尚未定義，提案 `Shadow`**）

| 名稱 | iOS | Android | 用途 |
|---|---|---|---|
| `card` | 色 `#153E35`、opacity 0.08、radius 8、offset (0,2) | elevation 2 | 卡片 |
| `raised` | 色 `#153E35`、opacity 0.16、radius 16、offset (0,6) | elevation 8 | 底部 sheet、浮動按鈕、選取中的縣市 |

- 暗色模式不用陰影（看不見），改用 1pt `border` 框線區分層次。
- RN 0.88 可用 `boxShadow` 樣式，優先使用；清單內大量卡片只用 `card`。

### 3.5 圖示尺寸

16pt（caption 旁）、20pt（內文旁、徽章 md）、24pt（分頁、按鈕）；線寬 2（Lucide 預設）。

---

## 4. 圖示

只用 **Lucide**（`lucide-react-native` 1.84）。顏色只取 §2 token。純圖示按鈕必須有中文 `accessibilityLabel`。代表「意義」的圖示一定配文字（關閉 X、返回、搜尋框內的放大鏡除外）。

**匯入方式**：畫面一律 `import { X } from '@/components/common/icons'`。新增圖示時在 `src/components/common/icons.ts` 加一行，從 `lucide-react-native/icons/<檔名>` 逐一匯入——Metro 不做 tree-shaking，從套件根目錄匯入會把全部圖示打包、拖慢冷啟動。`Map` 圖示在該檔匯出為 `MapIcon`（避免與 JS 內建 `Map` 撞名）。

### 4.1 對照表

| 概念 | 圖示 | 備註 |
|---|---|---|
| 早市 | Sunrise | |
| 黃昏市場 | Sunset | |
| 夜市 | MoonStar | |
| 假日市集 | Tent | |
| 廟會 | Landmark | |
| 日間市場 | Sun | kinds.ts 有此類型 |
| 商圈 | ShoppingBag | kinds.ts 現值（與公有市場的 Store 區分，見 §9） |
| 公有市場／其他 | Store | |
| 民有市場 | ShoppingBasket | 場地類型（2026-12-10，ADR-0018 補充一）；菜籃，和公有市場的 Store 區分。底色 `#1D4ED8`（白字 6.70:1，暗色圖示 `#93C5FD`）：場地類型裡沒人用過；和可信度「近期確認」同色，但圖示與文字不同（公有市場與「官方確認」同為綠色，也是這樣處理） |
| 活動 | CalendarDays | P3 |
| 租金／攤位費 | Wallet | |
| 水電 | Zap（電）、Droplets（水） | 攤位費方案的有沒有電、水：有＝原圖示＋粗體「有電」；沒有＝ZapOff／DropletOff＋粗體「無電」；不知道＝原圖示＋次要文字色「電：未提供資料」——不可顯示成「無」，也不只靠顏色區分（`FeeUtilities`） |
| 擺攤限制 | Ban | 限制說明（例「不可用明火」）前面，警示文字色；照原文純文字顯示 |
| 押金 | PiggyBank | |
| 抽成 | Percent | |
| 抽籤 | Ticket | |
| 攤位尺寸 | Ruler | |
| 休市（場地頁營業時段卡片最下面的「近期休市」） | CalendarOff | 提醒色底（`warningBg`／`warningText`），一定配文字「近期休市」；今天在休市期間，標題列與時段列的徽章寫「今天休市」（實心琥珀 `#B45309`，與「暫停營業」同色，白字 5.02:1），不另加圖示。每一段的說明都一樣時只在最後寫一次；放不下時日期、原因各自整塊換行，不從中間拆開 |
| 預告調整（攤位費「自 X 起調整」、營業時段「自 X 起」） | CalendarClock | 公開場地頁還沒生效的攤位費方案與營業時段：外框徽章，一定配日期文字。管理模式「找不到這個營業時段／這個時段已經結束」的空狀態也用它 |
| 招募／招商 | Megaphone | |
| 攤位營業項目、我要賣什麼 | ClipboardList | 找攤位標題右邊的「我要賣什麼」按鈕與它的空狀態（2026-12-11，ADR-0020）；不用 Store（已經代表公有市場） |
| 收藏 | Bookmark | 已收藏＝實心填色 |
| 投稿 | PlusCircle | 1.84 正式名 CirclePlus |
| GPS／地點 | MapPin | |
| 回到我的位置 | LocateFixed | |
| 更新 | RefreshCw | |
| 修改這一筆（管理員「更新這筆」「修改這個方案」「修改／結束這個時段」「修改基本資料」） | Pencil | 只在管理模式，一定配文字；與「更新」（重新整理）區分。送出修改的按鈕（「儲存更新」「儲存修改」）用 Check，與「新增」的 CirclePlus 區分 |
| 結束營業時段（管理員「結束這個時段」） | CalendarX | 只在管理模式「這個時段不開了」的送出按鈕，一定配文字；結束不是修改內容，與「儲存修改」的 Check 區分 |
| 發佈／改回草稿（管理員） | Eye／EyeOff | 只在管理模式「公開狀態」卡片：Eye＝所有人都看得到、「發佈這個場地」；EyeOff＝草稿只有管理員看得到、「改回草稿」。一定配文字，不只靠顏色區分；按下去先跳確認對話框 |
| 確認資料仍正確（管理員） | ListChecks | 只在管理模式，一定配文字；內容沒變、只把確認日期改成今天（內容有變用「更新這筆」「修改這個方案」） |
| 完成、都確認過（管理員） | CircleCheck | 管理模式的成功畫面（建好了、確認好了）與待更新清單空的時候（「全部都在期限內確認過」）；一定配文字 |
| 勾選框（已勾選／未勾選） | SquareCheck／Square | 整列可點（勾選框角色，VoiceOver 唸「已勾選」）；已勾選另加深綠外框，不只靠顏色區分 |
| 再試一次、重新載入 | RotateCcw | 一定配文字（「再試一次」「重新檢查」「重新整理，再確認沒成功的」）；與「更新」RefreshCw 區分 |
| 清除快取（「我的 → 本機資料」） | RefreshCw | 清掉手機上的場地資料並重新讀取，所以沿用「更新」的圖示；一定配文字 |
| 清除收藏（「我的 → 本機資料」） | Trash2 | 不能復原：先在列的下方展開確認區，「取消」在前、確認按鈕在後並用紅框紅字（`Button` 的 `danger`：`danger` 字色＋框線、透明底，對比見 contrast 測試的 danger／card）；一定配文字 |
| 在下方展開（清單列） | ChevronDown／ChevronUp | 按了在原地展開內容的列（例：清除前的確認區），收起時向下、展開時向上，螢幕閱讀器念出展開狀態；會換頁的列才用 ChevronRight |
| 照片 | Camera | P1b |
| 官方確認 | ShieldCheck | |
| 近期確認 | BadgeCheck | |
| 待驗證 | CircleHelp | 1.84 正式名 CircleQuestionMark |
| 可能過時 | Clock | 管理首頁的「待更新清單（該重新確認的資料）」按鈕也用它（一定配文字） |
| 合法性 | Scale | |
| 合法性未查證 | ShieldQuestion | 1.84 正式名 ShieldQuestionMark |
| 示意資料 | FlaskConical | 只用在說明頁；徽章本身用文字 |
| 搜尋 | Search | |
| 找攤位（分頁） | ListFilter | |
| 篩選 | SlidersHorizontal | |
| 清單／地圖切換 | List／Map | |
| 導航 | Navigation | |
| 電話 | Phone | 只撥管理或主辦單位的電話：場地頁「地點與聯絡」卡片的「打電話 04-…」（2026-12-04；上面一行寫「管理或主辦單位：…」，2026-12-25，`body`、不放圖示、可以長按複製），撥號前記 `outbound_click`（`contact_phone`），分機寫在按鈕下方；管理表單的電話欄不放圖示 |
| 報名 | ExternalLink | 只開 `https://`；管理模式的「看公開的場地頁」也用它 |
| 官方網站 | Globe | 場地頁位置卡片的按鈕，只開 `https://`，開啟前記 `outbound_click`（`website`） |
| 社群專頁 | Users | 場地頁位置卡片的按鈕（lucide 不收品牌圖示，用「社群」的意思），只開 `https://`，開啟前記 `outbound_click`（`social`）；只放管理或主辦單位的專頁 |
| 回報錯誤 | Flag | |
| 分享 | Share2 | |
| 離線 | WifiOff | |
| 錯誤 | TriangleAlert | 1.84 正式名 TriangleExclamationPoint |
| 說明 | Info | |
| 我的 | CircleUser | |

- 表中 PlusCircle、CircleHelp、ShieldQuestion、TriangleAlert 是 1.84 的別名；`icons.ts` 匯入時檔名要用正式名（例：CircleHelp → `circle-question-mark`、PlusCircle → `circle-plus`），匯出名稱以 `icons.ts` 為準。升級 lucide 主版本時檢查檔名是否仍存在。
- 可擺類別（`goods_categories.icon`）以資料庫存的 Lucide 名稱為準，App 端用對照表轉元件，找不到時用 `Package`。

### 4.2 未來自訂插畫標記規範

| 項目 | 規則 |
|---|---|
| 用在哪 | P2 起的地圖標記、空狀態插圖、品牌插畫。**資訊型 UI（徽章、按鈕、chip）仍用 Lucide。** |
| 原稿 | SVG，24×24 網格（與 Lucide 對齊），線寬 2、圓角端點；最多 2 色（主色＋米黃填色）；不用漸層、陰影、內嵌文字。 |
| 色彩 | 只取 §2 品牌色；亮／暗各一套。 |
| 地圖標記 | 輸出 PNG `@2x/@3x`，給 react-native-maps `Marker` 的 `image`（**不用 React view 當標記**）；一般 28pt、選取 36pt；外圈 2pt 描邊（亮：白；暗：`#0F1F1B`）確保任何底圖都看得到；單檔 < 10 KB。 |
| 命名與位置 | `assets/markers/marker-<session_type>[-dark]@2x.png`；插圖放 `assets/illustrations/`。 |
| 意義 | 插畫不可單獨承載意義：標記點開後的卡片、清單一定有文字類型名。 |
| 風格 | 台灣市集元素（棚架、燈籠、攤車、紅白塑膠椅）；線條粗細一致；人物不畫臉部細節（避免肖像爭議）。 |
| 授權 | 自繪或取得書面授權；來源與授權記錄在 `assets/LICENSES.md`（待建立）。 |

---

## 5. 元件規範

### 5.1 底部分頁

- 五個分頁：**地圖**（Map）、**找攤位**（ListFilter；不用 Search，避免和搜尋列混淆）、**投稿**（PlusCircle）、**收藏**（Bookmark）、**我的**（CircleUser）。路由與元件見 [APP_SPEC.md](./APP_SPEC.md)；`Tabs` 從 `expo-router/js-tabs` 匯入。
- 底色 `surface`；選取：`tint` 色＋標籤字重 600；未選：`tab.inactive`。
- 標籤文字永遠顯示（不做純圖示分頁）。每個分頁觸控區 ≥ 44pt。
- `accessibilityState={{ selected }}`。

### 5.2 搜尋列

- 位置：地圖分頁**下方、分頁列正上方**（拇指區）。高 48pt、`pill` 圓角、底色 `surface.muted`、左側 Search 20pt。
- 提示文字：「搜尋縣市、鄉鎮或市場（台／臺都可以）」。
- 點擊 → 開啟搜尋 modal（`search.tsx`），輸入框自動聚焦，`returnKeyType="search"`。
- 輸入停止 350ms 才查詢（[ADR-0006](./adr/0006-offline-cache-and-request-control.md)）；空字串不送出。
- 結果分組：縣市／鄉鎮市區／場地，每列有類型圖示與副標（例：「臺中市・北區」）。
- 清除鈕（X）觸控區 44pt。P1 不保存搜尋紀錄。

### 5.3 篩選 chip（找攤位分頁）

- 位置：清單下方固定的「操作列」（分頁列正上方），橫向捲動；右端是「清單｜地圖」切換。
- chip 項目（依 [APP_SPEC.md](./APP_SPEC.md)）：

| chip | 選項 | 備註 |
|---|---|---|
| 星期 | 今天、週一…週日 | |
| 距離 | 5、15、30、50 公里 | 拒絕定位時**隱藏** |
| 攤位費上限 | 每營業日 NT$500、1,000、2,000 | 無法估算者會被排除，需說明 |
| 可擺類別 | 多選 | 沒有任何場地登記類別時不列（APP_SPEC §4.5） |
| 只看招商中 | 開／關 | |
| 只看合法性已查證 | 開／關 | 預設關：未查證的也列出，卡片上有灰色徽章（ADR-0021 補充八） |
| 更多 | 時段類型 | 開底部 sheet |

- 外觀：視覺高 36pt（`hitSlop` 補到 44pt）、`pill`。未選：`surface.muted`＋`text.primary`；已選：`action.secondary` 底＋Check 圖示＋**顯示所選值**（例「≤ NT$1,000／日」）——不能只靠顏色表示已選。
- 多選項 chip 點開為底部 sheet，選項列高 48pt。任何 chip 有值時，最前面出現「清除」。
- 無障礙：`accessibilityRole="button"`、`accessibilityState={{ selected }}`，標籤例「距離，30 公里內，已選取」。

### 5.4 場地卡片

內容順序（上到下）：
1. 場地名（`heading`，不截斷：字放大時換行，卡片跟著長高；§3.1）＋「示意」徽章（若 `is_demo`）＋右上收藏鈕（44pt）。
2. 「臺中市・北區・2.3 公里」（`caption`、`text.secondary`）。
3. 場次 chip（圖示＋文字，最多 3 個，其餘顯示「+2」）＋營業時間（例「週二、五 17:00–翌日 01:00」）。
4. 攤位費摘要（`bodyStrong`、`text.accent`、tabular-nums；文字由 `src/lib/fee.ts` `cardFeeDisplay` 產生）：
   - 每營業日估算（`find_venues`）：「約 NT$600–800／營業日」。
   - 原始租金（`v_venue_cards`，不是估算）：單位放前面當名稱，「月租 NT$6,000–9,000」。兩種格式刻意不同，不可改成同一種寫法。
   - 原始租金的單位無法換算每營業日（按檔、按度、按燈、一次性）：金額後面加單位「按檔 NT$1,500／檔」，下一行「無法換算每營業日」（`caption`、`text.secondary`；[ADR-0010](./adr/0010-fee-estimate-rule.md)）。
   - 都沒有：一個方案都沒有寫「尚無攤位費資料」；有方案、只是沒有數字可以寫在卡片上（或舊快取不知道有沒有）寫「攤位費見詳情」（都是 `body`、`text.secondary`；[APP_SPEC §4.0](./APP_SPEC.md)）。有抽成加「另有抽成」（`caption`；只有估算來源有這個資訊）。
   - 有金額、但方案全部限定品項：同一排加「只適用部分品項」（`caption`、`text.secondary`；放不下時整段換行）。首頁的縣市摘要卡每個場地只寫一行，寫成「約 NT$350／營業日・只適用部分品項」。
5. 徽章列：招商狀態 → 合法性 → 可信度（附「11/02 確認」）。
   - 招商中的徽章右邊寫哪天截止「12/28（一）截止」（`captionStrong`、`text`、tabular-nums；`CardRecruitmentBadge`，地圖的場地摘要卡也用同一個）。兩個包在一起：放不下時整組往下一行，不會讓截止日單獨掉到下一行。

- 底色 `surface`、圓角 `md`、內距 `lg`、卡片間距 `md`、陰影 `card`。
- 整張卡片可點（進詳情），按壓動畫見 §7。收藏鈕是獨立的無障礙元素。
- 卡片 `accessibilityLabel` 串成一句：「北區某某市場，夜市，週二、五營業，每營業日約 600 到 800 元（估算），招商中，官方確認」（原始租金唸「月租 6000 到 9000 元」）。
- 清單用 FlashList；卡片高度隨字級變化，不寫死。每個清單都要關掉 `maintainVisibleContentPosition`（`src/constants/list.ts` `KEEP_SCROLL_OFFSET`；忘了寫，Jest `list.test.ts` 會擋）：預設值會在換條件、換分類後把畫面捲到清單中段。
- 首頁清單的分組標題：縣市 `heading`，右邊「118 個場地」（`caption`、`text.secondary`、tabular-nums，基線對齊，放不下時換到下一行）；鄉鎮市區 `captionStrong`、`text.secondary`。「縣市」篩選 chip 放在清單／地圖切換鈕的左邊，說明文字在下面一整行。

### 5.5 攤位費表格模組（詳情頁）

手機上**不用寬表格**，改用「兩欄列表」（項目｜金額＋單位，金額靠右）。

結構：
1. 區塊標題「攤位費」＋可信度徽章＋確認日期＋來源（可點開來源連結）。
2. 每個**方案**一張子卡（`surface.muted`、圓角 `md`）：
   - 標題：`plan_label`（例「一般攤位」）
   - 副標：位置等級・商品範圍・尺寸（「3 × 3 公尺」）・期間（「2026/01/01 起適用」；沒有人確認過的匯入資料寫「2026/12/26 登錄」，規則在 APP_SPEC §4.4）
3. **組成**列表，固定順序：租金 → 管理費 → 清潔費 → 電費 → 水費 → 自治會費 → 報名費 → 抽籤費。每列：「租金｜NT$12,000–16,000／月」，下面整行寬寫「可退還」與項目備註（`caption`）；名稱與金額一行放不下時金額整段換到下一行靠右（`FeeComponentRow`，新增與修改成功的畫面也用它）。
4. 分隔線後「**另計（不計入估算）**」：押金（標「可退」或「不可退」）、抽成（「營業額 10%」）。
5. **每營業日估算框**：
   - 「每營業日約 NT$600–800」（`bodyStrong`、`text.accent`）
   - 下方一定附假設（`caption`）：「月租 ÷ 每月約 20 個營業日（依營業時段：週一至週五）；不含押金、抽成；電費按度計未含」。
   - 無法換算時（[ADR-0010](./adr/0010-fee-estimate-rule.md)）：租金按檔等無法換算 → 大字「無法換算每營業日」＋原始租金「租金：按檔 NT$1,500／檔」＋說明「租金按檔計價，無法換算每營業日，請以租金原始金額評估成本。」；營業日推算不出 → 「無法估算」＋「營業日不固定或營業時段尚未建檔，無法換算每營業日成本。」
6. **方案備註**（`FeePlanNote`，2026-12-25）：估算框之後、可信度徽章之前，`Info` 圖示＋`body` 字級「備註：…」（`text.primary`），可換行、不截斷。申請資格、「可能已經租出去」都寫在這裡，所以不用 `caption`。全部方案的備註一字不差時，卡片裡不寫，移到最後一張子卡下面寫一次「備註（以上 N 個方案都適用）：…」。
7. **固定免責**（`warning` 樣式，不可關閉）：「資訊僅供參考，擺攤前請向主管機關或管理單位確認。本平台不經手報名與金流，請勿先匯款。」

- P1 只顯示目前有效的方案；歷史價格保留在資料庫，顯示方式 P2 再定。
- 無障礙：每列 `accessibilityLabel` 用完整句子，例「租金，每月 12,000 到 16,000 元」（不要讓 VoiceOver 唸「N T 錢字號」）。
- 換算邏輯在 `src/lib/fee.ts`；資料結構見 [DATABASE.md](./DATABASE.md)。

### 5.6 可信度徽章

- 實心 `pill`：底色＋白字＋圖示（§2.4），`captionStrong`。尺寸：sm（卡片，圖示 14–16pt）、md（詳情，圖示 20pt）。
- 徽章旁一律加確認日期（`caption`、`text.secondary`）：「11/02 確認」；不是今年（台灣日期）的寫年份「2025/12/01 確認」（只寫月日會被當成今年，看起來比實際新）；從未確認顯示「尚未確認」，徽章是「待驗證」（不是「資料可能過時」：沒有確認過就談不上過時）；時效為 aging 時在徽章下一行加小字「有一段時間未確認」（過時已經換成「資料可能過時」徽章，不再加）。
- 卡片顯示場地層級的徽章；詳情頁每個模組（營業時段、攤位費、招商）各自一個。
- 詳情頁可點 → 底部 sheet 說明：等級意義（kinds.ts `description`）、來源、確認日期、此類資料多久算過時。
- 無障礙標籤：「可信度：官方確認，2026 年 11 月 2 日確認」。
- **實作（2026-12-04；`src/components/venue/CredibilityBadge.tsx`、`CredibilityInfoSheet.tsx`，文字規則 `src/lib/credibilityInfo.ts`）**：
  - 場地頁標頭：「可信度」小標＋徽章＋日期＋問號（`CircleHelp` 18pt、`text.secondary`）整列是一個按鈕，與上一行的合法性按鈕同一種排法（高 ≥ 44pt、寬度只到問號、按下底色 `surfaceMuted`）；營業時段、攤位費方案、招商的徽章同樣點得開，不加小標。標頭下方原本那句等級說明（「主辦或管理單位已確認此資訊。（近期確認）」）移到說明裡。
  - 說明（共用 `BottomSheet`）：標題「可信度：官方確認」→ 同一個徽章 → 等級意義（`body`）→ 四行（`captionStrong` 標籤＋`body` 內容，每行 VoiceOver 一次念完）：誰確認的（依驗證等級；過時的資料看得出當初是誰確認的）、確認日期「2026/11/02（9 天前）」、來源（這段資料自己的來源標題；沒有記錄不列）、多久算過時（依 `freshness_policies`：「攤位費確認後滿 30 天，會加上「有一段時間未確認」；滿 90 天改成「資料可能過時」。」）→ `DISCLAIMER_SHORT`（`caption`）→「知道了」。中間可以捲動（字級放大時超過畫面），「知道了」固定在下面。
  - VoiceOver 只停一次：徽章（或按鈕）念完整名稱，旁邊的日期與小字設成不念；按鈕提示「顯示這段資料是誰、什麼時候確認的，以及多久算過時」。清單卡片整張是一個按鈕，卡片的名稱裡也是完整的「可信度：…確認」。
  - 清單卡片、地圖摘要卡、管理員的招商預覽只顯示、不能點（卡片裡再放按鈕會變成巢狀按鈕，VoiceOver 點不到）。

### 5.7 合法性徽章

- 外框 `pill`（§2.6）：Scale 圖示＋類型文字。
- `unknown`：灰色＋ShieldQuestion＋「合法性未查證」；詳情頁徽章下方加一行：「此地點的合法性尚未查證，擺攤前請先向主管機關確認。」
- 「找攤位」也列出 `unknown`，卡片上照常顯示灰色徽章；打開「只看合法性已查證」才排除（ADR-0021 補充八，2026-12-24；以前預設排除）。
- **場地頁可點開說明**（APP_SPEC §4.4，2026-12-04；`src/components/venue/LegalBadgeButton.tsx`）：「合法性」小標＋徽章＋問號圖示（`CircleHelp` 18pt、`text.secondary`）整列是一個按鈕，高 ≥ 44pt、寬度只到問號（全寬的話捲動時容易誤觸），按下時底色 `surfaceMuted`。點了開底部 sheet（與篩選選項共用 `BottomSheet`：遮罩點一下關閉、減少動態效果時淡入）：標題（已查證「合法性：公有市場」，未查證「合法性未查證」）→ 同一個徽章 → 類別意義（kinds.ts `description`，`body`）→ 固定提醒（APP_SPEC §6.3，`caption`、`text.secondary`）→「知道了」。按鈕的無障礙名稱＝徽章念的，提示「顯示這個合法性類別的說明」。清單卡片、地圖摘要卡、說明裡的徽章只顯示、不能點。

### 5.8 示意資料徽章

- 實心 `pill`，`demo` token，文字「示意」（`captionStrong`）。
- 出現在：卡片名稱旁、詳情頁標題旁、地圖底部卡片。示意資料名稱已有「【示意】」前綴（seed 03），**徽章仍要顯示**（地圖資訊卡的名稱最多兩行，可能被截斷；§3.1）。
- 畫面中有任何示意資料時，清單頂端顯示一次 `DEMO_NOTICE`（`src/constants/attribution.ts`）。
- **示意資料模式橫幅**（2026-12-04，APP_SPEC §3.4；`src/components/common/DemoModeBanner.tsx`）：沒有設定 Supabase 時（網頁預覽、本機開發），每一頁最上方常駐一條「目前顯示示意資料，並非真實場地資訊」。
  - 全寬、`demo` token 底色與字色、`captionStrong`、上下 4pt；320 寬一行放得下（文字不要加長）。不是 live region（每頁都在、內容不變）。
  - 位置：`Screen` 最上方（分頁貼著畫面頂端，堆疊頁在導覽列下面），在網路橫幅（§5.10）**上面**：一直都在的放上面，忽隱忽現的網路橫幅出現時這條不會跟著跳。找攤位沒有用 `Screen`，自己放。
  - 一頁只說一次：示意模式時不再另外顯示上面的 `DEMO_NOTICE`，也拿掉首頁與找攤位標題旁的「示意資料」徽章；`DEMO_NOTICE` 只在正式資料裡混到示意場地時出現（正常不會發生，健康檢查要求正式資料庫示意資料 0 筆）。個別場地的「示意」徽章照舊。
  - 正式資料不顯示（iPhone 的 Expo Go 連正式資料庫）；e2e 一律用示意資料打包，看不到這條代表打包設定錯了。

### 5.9 空狀態

版型：Lucide 圖示 48pt（`text.secondary`）或插圖 → 標題（`heading`）→ 說明（`body`、`text.secondary`，≤ 3 行）→ 主要按鈕（`action.primary`，放在下方）。

| 情境 | 標題 | 說明／按鈕 |
|---|---|---|
| 還沒有資料的縣市 | 「{縣市}資料建置中」 | 「目前還沒有收錄{縣市}的場地，歡迎投稿。每筆市場、夜市、招商資訊都要先確認來源，才會陸續補上。」／按鈕「回到地圖」＋「我要投稿」（若已做 `county_interest`，加「希望優先開放」；2026-12-10 前的「看臺中試點」拿掉，ADR-0019） |
| 區內無場地 | 「這一區還沒有收錄場地」 | 「資料建置中，歡迎投稿。只收錄有管理單位或合法招商的地點。」／按鈕「我要投稿」 |
| 區內選了分類、0 筆 | 「這一區還沒有「夜市」的資料」 | 有場地還不知道是哪一類時：「可能就在還不知道是哪一類的 4 個場地裡。」／按鈕「看全部場地」；沒有時同上一列 |
| 搜尋無結果 | 「找不到「{關鍵字}」」 | 「試試縣市或區名，台／臺都可以。」 |
| 篩選無結果 | 「沒有符合條件的場地」 | 「放寬一個條件再找找看。有些縣市的資料還在建置中。」／按鈕「放寬條件」（清除最後一個篩選，包含縣市） |
| 收藏為空 | 「還沒有收藏」 | 「在場地頁按收藏，資料只存在這支手機。」 |
| 我要賣什麼（還沒輸入） | 「想賣什麼？」 | 「輸入你要賣的東西，看各場地的攤位清冊上有沒有人賣、有幾攤。資料來自政府公開的攤位清冊，目前只有部分場地有。」（圖示 ClipboardList；APP_SPEC §4.11） |
| 定位被拒 | 「未開啟定位」 | 「距離篩選需要定位；仍可依縣市與區瀏覽。」／按鈕「前往設定」 |

縣市件數 < 10 時不顯示數字（避免「0 筆」）。

### 5.10 錯誤／離線 banner

- 位置：標題列正下方，全寬，不遮內容、不擋下方操作區。`warning` token＋圖示＋文字＋「重試」鈕（44pt）。

| 情境 | 圖示 | 文字 |
|---|---|---|
| 離線 | WifiOff | 「目前離線，顯示上次儲存的資料（更新於 {時間}）」 |
| 伺服器暫停／錯誤 | TriangleAlert | 「資料暫時無法更新，顯示上次儲存的資料」 |
| 請求過於頻繁（`PT429`／429） | Clock | 「操作太頻繁，請稍後再試」（不自動重試） |

- 離線 banner 持續顯示到恢復連線；恢復後自動重抓並收起。
- 沒有任何快取時才用全頁錯誤（圖示＋訊息＋重試）。
- 出現時用 `AccessibilityInfo.announceForAccessibility` 唸出。
- 目前實作（2026-12-04，[ADR-0016](./adr/0016-offline-banner.md)；元件 `src/components/common/NetworkBanner.tsx`，文字與判斷在 `src/lib/networkBanner.ts`）：
  - **每個 `Screen` 一條**，畫面把這一頁的查詢傳進 `networkQueries`；找攤位分頁自己放。底色 `warningBg`、字與圖示 `warningText`（20pt）、下緣 hairline；內容最寬 `MaxContentWidth` 置中。
  - **時間**：「更新於 今天 14:20」取畫面上最舊的一份資料；跨午夜由共用時鐘換成「昨天」。畫面上沒有資料時（還沒載入過，或「我的」這類不用網路的頁）改說「目前離線，連上網路後會自動更新」。
  - **重試**（至少 44×64pt）：先重查連線再重新整理這一頁；還是離線時多一行「還是沒有連上網路」（`captionStrong`），不然按了像沒反應。限流不放重試。
  - **全頁離線狀態不放按鈕**（與上面「圖示＋訊息＋重試」不同）：完全沒有資料又確定離線時顯示 WifiOff＋「目前離線／這裡還沒有存過資料，連上網路後會自動載入。」；離線時按重新載入只會立刻失敗，要重試用橫幅的。有網路卻連不上時照舊有「重新載入」。
  - **唸出**：iOS 由全 App 一處唸「目前離線」／「已恢復連線」（不是每頁的橫幅各唸一次）；網頁與 Android 靠橫幅外層一直存在的 live region（`polite`）。

### 5.11 Skeleton（載入骨架）

- 形狀模仿卡片：標題條（寬 60%）＋兩行短條；一次 3–5 張。色 `skeleton`、圓角同卡片。
- 載入超過 150ms 才顯示（避免閃一下）；超過 10 秒改顯示錯誤狀態。
- 動畫見 §7；容器 `accessibilityLabel="載入中"`，子元素對讀屏隱藏。
- 也用來佔住「上面還會多出東西」的位置：下面可以點的先不畫，等上面的資料回來再一起出現（[APP_SPEC.md §3.4](./APP_SPEC.md)「出現以後不再移動」）。

### 5.12 詳情頁行動列

- 固定在詳情頁底部：**導航**（Navigation，開 Apple 地圖網址）、**電話**（Phone，只撥組織電話）、**報名／官網**（ExternalLink，只開 `https://`）、**收藏**。
- 這些點擊就是北極星指標「可行動點擊」，見 [ROADMAP.md](./ROADMAP.md)。
- 目前實作（2026-12-04，`src/components/venue/VenueActionBar.tsx`；放哪些按鈕由 `src/lib/venueActions.ts` 決定，jest 測邊界）：
  - **版面**：`Screen` 的 `footer`，放在捲動區下面、不疊在內容上（最後一張卡片捲得到，不必量行動列高度）；背景 `card`、上緣 hairline `border`；按鈕列最寬 `MaxContentWidth` 置中、左右 8pt；底部安全區（Home 指示條）算在行動列裡。
  - **按鈕**：等寬並排，圖示 22pt 在上、`captionStrong` 字在下，每格 56pt 高、至少 44pt 寬（iPhone SE 四格約 73pt 寬）；按下底色 `surfaceMuted`。字級上限 `maxFontSizeMultiplier` 1.5（同一個動作在頁面內容裡都有跟著系統字級放大的完整按鈕）。
  - **收藏**：只在行動列；已收藏整格 `secondary` 底＋`onSecondary` 字、BookmarkCheck 圖示＋「已收藏」（不只靠顏色）；彈跳動畫照 §7 第 4 項。
  - **順序與取捨**：導航｜電話｜報名或官網或社群｜收藏，沒有資料的不放（不放灰掉的按鈕）。導航 iOS 開 Apple 地圖、其他平台開 Google 地圖；「報名」只在目前能報名時出現，否則依序換成「官網」「社群」；暫停營業不放「報名」，已歇業不放「導航」與「報名」。圖示與頁面裡同一個動作相同（報名 ExternalLink、官網 Globe、社群 Users）。
  - **提示**：按鈕列上方整條寬度——撥號的分機提示（15 秒後消失）、不能撥號的說明（含完整號碼、可長按複製）、收藏讀取失敗＋「重試」、收藏沒存成功；用 `role="alert"`／live region 念出，不用 `Alert.alert`（網頁版沒有作用）。
  - **無障礙**：按鈕列 `accessibilityRole="toolbar"`、名稱「常用操作」；按鈕名稱以畫面上的字開頭（電話念「電話 04-2222-3333，接通後轉分機 123」），和頁面裡的「打電話 04-…」「官方網站」「前往報名頁面」不同名。
  - 導航（Apple／Google 地圖）、打電話、官方網站、社群專頁仍在「地點與聯絡」卡片裡，報名仍在招商模組（行動列只是捷徑）。
  - **沒有電話的場地**（2026-12-25，`AskFirstContact`）：「地點與聯絡」卡片在打電話的位置改列可以先問的機關——一句說明（`body`）、outline 按鈕（圖示 Phone，第一行「打給」＋機關全名、第二行號碼，號碼不接在名稱後面，免得從「04-」折斷）、出處與查詢日期（`caption`、`text.secondary`），間距 8pt。這一支不進行動列。
  - 按鈕（`Button`）的圖示包一層 View：字要換行時圖示維持 20pt（網頁版的 svg 會被長文字擠小，2026-12-25 截圖發現）；上下留白 8pt，一行字的高度不變（48pt），兩行時字不貼著框線。

### 5.13 攤位怎麼申請（詳情頁「招商」）

2026-12-26，`src/components/venue/StallApplicationGuide.tsx`（公有市場、攤販集中區、合法夜市三種，內容規則見 APP_SPEC §4.4）：

- 位置：招商卡片裡，各筆招商（或「尚無招商資訊。」）後面、免責之前；上緣 hairline `border`、留白 12pt，標題 `bodyStrong`。
- 每一行＝左欄名（`caption`、`text.secondary`、寬 64pt、四個字以內）＋右內容（`body`），和招商的「報名期間」「應備文件」同一個元件（`LabeledLine`）。申請方式有好幾種時一種一行，不擠成一段。
- 「看申請步驟」用 `ListRow` 的展開列（箭頭朝下／朝上、念「已收合／已展開」），展開的內容排在這一列上面。沒有其他步驟時不放這一列，不留一個點了沒東西的展開列。
- 按鈕 outline、圖示 ExternalLink，最多兩個；最後一行依據用 `caption`、`text.secondary`。

---

## 6. 地圖視覺

### 6.1 SVG 選區（L1 全台、L2 縣市、L3 鄉鎮市區）

技術與資料來源見 [ADR-0001](./adr/0001-map-stack.md)。畫布 `viewBox="0 0 1000 1300"`（`assets/maps/taiwan.json`），左右留 16pt。

**地圖 token（theme.ts）**

| token | 亮 | 暗 | 用途 |
|---|---|---|---|
| `mapHasData` | `#153E35` | `#86C5AE` | 已有資料的縣市填色（2026-12-10 前叫 `mapPilot`，只給試點臺中市；ADR-0019） |
| `mapLand` | `#E4D3AC` | `#2B4A41` | 有資料的區 |
| `mapLandDim` | `#EDE1C6` | `#1E3B33` | 無資料的區、還沒有資料的縣市頁地圖（淡化） |
| `mapActive` | `#2F6B5A` | `#4F9A82` | 按壓／選取填色 |
| `mapHighlight` | `#D97706` | `#F59E0B` | 選取描邊 |
| `mapStroke` | `#FFFBF2` | `#0F1F1B` | 縣市／區界線；已有資料／選取底色上的標籤文字 |
| `mapShadow` | `#D9C9A3` | `#0A1512` | 全島外框位移陰影（剪紙插畫感） |
| `mapLabel`／`mapLabelHalo` | `#153E35`／`#FFFBF2` | `#F5E6C8`／`#0F1F1B` | 標籤文字／外光暈 |
| `mapInsetFrame` | `#B8A67E` | `#3D5F55` | 插圖框線 |

**狀態**

| 狀態 | 外觀 |
|---|---|
| 已有資料的縣市（件數 > 0） | `mapHasData` 填色 |
| 還沒有資料、或件數還沒取得的縣市 | `mapLand` 填色；確定沒有資料的點進去是「資料建置中」空狀態（件數還沒取得時圖例不顯示，ADR-0016） |
| 按壓／選取 | `mapActive` 填色＋`mapHighlight` 描邊 3pt＋放大 1.04＋`raised` 陰影；底部卡片顯示縣市名與「查看場地」 |
| L2 有資料的區 | `mapLand`；無資料的區 `mapLandDim` |
| L3 區頁頁首 | 縣市小圖（高約 160pt），只高亮該區 |

- 全島外框（`outline`）往下位移 6 單位、用 `mapShadow` 畫在最底層，營造插畫感，成本只有一條 path。
- **插圖框**：依 `taiwan.json` 的 `insets`（連江縣（馬祖）、金門縣、烏坵）畫 1pt `mapInsetFrame` 框、圓角 `sm`；框標題放框內左上（`caption`）。**整個框都是該縣市的點擊區**。
- **代表點（`labelPoint`）**：名稱、小縣市放大點擊區以它為中心，縣市標記的尾巴指向它。由 `scripts/map/build-map-assets.mjs` 算「離邊界最遠的內部點」（pole of inaccessibility，精度 0.5 單位），保證落在自己的範圍裡（2026-12-04 起；以前用重心，新北市的落在臺北市、嘉義縣的名稱整個蓋住嘉義市、臺中市大甲區的落在大安區）。jest `mapAssets.test.ts` 檢查每個縣市與鄉鎮市區的代表點只落在自己身上。
- **點擊範圍分層**（2026-12-04，APP_SPEC §4.1；`src/lib/mapHitAreas.ts`、`src/lib/taiwanMapGeometry.ts`）：由下到上——
  1. 縣市／區的形狀本身。
  2. **小縣市放大點擊區**：本島的 `SMALL_COUNTY_CODES`（嘉義市、新竹市、基隆市、澎湖縣；金門、連江用插圖框）在代表點加一個換算後螢幕半徑 ≥ 22pt（直徑 44pt）的透明圓；和別的縣市重疊時，**離誰的代表點近就算誰**（圓只留下自己的 Voronoi 區），所以不會吃掉旁邊縣市的名稱中心。寬度還沒量到時不畫。
  3. **名稱點擊範圍**：畫出來的名稱整個字的範圍（字數 × 字級、以代表點為中心；L2 高度 1.1 倍字級）都進那個名稱的縣市／區——名稱常超出自己的範圍（窄長的區、海岸線旁的縣市），只靠字底下的色塊會進隔壁。名稱避讓用同一個框，所以名稱點擊範圍彼此不重疊。
  4. 插圖框（整個框）。
  5. 地圖標記（最上層）。全台圖上，有標記的縣市名稱寫在泡泡裡、地圖上不再另外畫；沒有標記的縣市，名稱被別人標記的觸控範圍蓋到時**不畫、也不給點擊範圍**（字被蓋一半像錯字，點下去又會點到標記），仍可點它的形狀或 chip。
- **縣市標記**（2026-12-25；`src/lib/countyMarkerLayout.ts`）：泡泡寫「短名＋件數」（「台中 119」；不到 10 個只寫名稱），12pt 粗體、高 22pt、外圈 2pt，尾巴指回代表點。
  - 為什麼：示意資料只有臺中市有標記，正式資料 22 個縣市都有。以前每個標記都照自己的代表點放、只寫件數，390pt 寬有 10 組互相蓋住（基隆市蓋掉臺北市的三分之一），縣市名稱只看得到 5 個，看不出哪個數字是哪個縣市。
  - **不重疊**：泡泡先放在代表點正上方，互相蓋到的推開到至少隔 2pt，只移動需要的距離；320～720pt 寬、件數全部三位數、字級 1.2 倍都不重疊、不超出地圖、不蓋到插圖框（Jest `countyMarkerLayout.test.ts` 用真的地圖資產檢查）。
  - **觸控範圍**：盡量 44pt；旁邊有別的標記時在兩個泡泡中間切開，點到哪個泡泡就開哪個縣市。北部密的地方會小於 44pt（390pt 寬最小高 24pt），地圖下方的 chip 是等價的路徑。
  - 金門、馬祖在插圖框裡：框上已經有名稱，只放件數或圓點。選取中的標記疊在最上面、外圈加粗。
- **chip 備援**：地圖下方一定有「北部／中部／南部／東部／離島 → 縣市 chip」清單（22 縣市全列、依區域分組），每個 chip ≥ 44pt。驗收：iPhone SE 寬度下連江、金門、嘉義市、新竹市可一次點中（地圖或 chip）。chip 的 VoiceOver 標籤：「臺中市，N 個場地」（件數 < 10 念「臺中市，已有資料」）／「臺北市，資料建置中」／件數還沒取得時只念名稱。有資料的 chip 用填色強調但**不是「已選取」**（VoiceOver 不會唸「已選取」）；確定沒有資料的 chip 名稱後面小字「建置中」（2026-12-04，`Chip` 的 `emphasized`／`note`；2026-12-10 起看件數，不再寫死試點，ADR-0019）。
- **標籤規則**：
  - 標籤色依底色切換：在 `mapLand`／`mapLandDim` 上用 `mapLabel`；在 `mapHasData`／`mapActive` 上用 `mapStroke`（組合已在 contrast 測試）。**不可在已有資料的縣市上用 `mapLabel`**（暗色只有 1.61）。
  - **名稱先畫一圈對比色、再畫字**（線寬＝字級的 0.22 倍，`MAP_LABEL_HALO_RATIO`；首頁全台圖與縣市圖都要）：字用 `mapLabel` 時描 `mapLabelHalo`，字用 `mapStroke` 時描 `mapLabel`（`mapLabelColors`）。名稱會超出自己的範圍（海岸線旁的縣市、澎湖的島比字小），少了這一圈，字落在別的底色上就看不見。首頁到 2026-12-26 才補上：以前選「夜市」時，澎湖縣有場地、沒有標記，白字有一半落在米色的海上（深色模式也一樣）。
  - 本島上的小縣市（嘉義市、新竹市、基隆市）範圍放不下名稱，任何寬度都不畫標籤，改由放大點擊區與 chip 呈現（判斷依縣市外框與字級，`buildTaiwanGeometry`）。
  - 插圖框內縣市不重複畫標籤（框標題即是）。
  - L2 只顯示「有資料的區＋選取中的區」標籤；放不下就隱藏，不縮小字級。
  - P1 不做 SVG 縮放手勢（避免與捲動衝突）。
- 件數：縣市件數 < 10 不顯示數字；≥ 10 的寫在縣市標記裡（上面「縣市標記」）。
- **出處標示**：地圖下方（畫布外、靠右）`MAP_ATTRIBUTION_SHORT`（「行政區界：內政部國土測繪中心（政府資料開放授權條款第1版）」），11pt、`text.secondary`，可換兩行（iPhone SE 寬度會換行）；首頁全台圖與縣市圖都要有（元件 `src/components/map/MapAttribution.tsx`）；完整標示在「關於」頁（`MAP_ATTRIBUTION_FULL`）。放畫布外是因為畫布左下角在 320pt 寬時會壓到澎湖與插圖框（2026-12-04 修正：以前首頁完全沒有出處）。

### 6.2 Apple 地圖（L4 場地點位）

- react-native-maps 只出現在 `*.native.tsx`：鄉鎮市區地圖模式 `VenueMap`、場地頁小地圖 `VenueMiniMap`、管理用的選點 `LocationPicker` 與匯入預覽 `ImportPreviewMap`；iOS 不指定 provider（＝Apple 地圖）。web 版 `VenueMap.web.tsx` 是清單＋外部地圖連結，`VenueMiniMap.web.tsx` 不畫。
- `userInterfaceStyle` 跟隨主題；關閉地圖 POI 與傾斜（減少干擾）。
- **標記**：
  - 靜態圖片標記（`Marker` 的 `image`），一律 `tracksViewChanges={false}`。
  - 一般 28pt 圓形：場地主要時段的 `solid` 底色＋白色 Lucide 圖形＋2pt 外圈（亮：白；暗：`#0F1F1B`）。
  - 選取 36pt，是**唯一**可以有動畫的標記。
  - `accessibilityLabel`＝場地名。示意資料的標記外觀相同，底部卡片顯示「示意」。
- **上限 150**：畫面上最多 150 個標記。超過時只畫離中心最近的 150 個，並顯示 chip「此範圍有 N 個場地，放大地圖或改看清單」。P2 起用 supercluster 叢集：深綠圓底＋白色件數，直徑 32／40／48pt 依件數分級。
- 「回到我的位置」：右下、LocateFixed、44pt；取得前景定位權限後才 `showsUserLocation`。
- 點標記 → 底部滑出精簡版場地卡片。用 `mapPadding`／`legalLabelInsets` 讓出卡片高度，**不得遮住 Apple 地圖的「法律聲明」與標誌**。
- 出處：Apple 地圖自帶標示，不需另加；若在 Apple 地圖上疊加內政部行政區界線，需加 §6.1 的出處標示。
- **場地頁小地圖**（`VenueMiniMap`，APP_SPEC §4.4 位置，2026-12-04）：「地點與聯絡」卡片最上面，高 160pt、圓角 `Radius.lg`、細框（`border`）；以場地為中心約 600 公尺見方、一個標記（`primary`）。不接手勢（不能拖、縮放、旋轉、傾斜），整塊是按鈕，按下時透明度 0.8，點了開地圖 App；VoiceOver 不讀（同一件事有「Apple 地圖」「Google 地圖」按鈕）。不顯示 POI；法律聲明與標誌照常顯示、不遮住（這裡點不到，開到 Apple 地圖 App 看得到）。

---

## 7. 動畫

P1 **只做以下 5 種**，全部用 Reanimated 4、在 UI thread 執行。

| # | 動畫 | 觸發 | 時長／曲線 | 開啟「減少動態效果」時 |
|---|---|---|---|---|
| 1 | 縣市按壓高亮＋縮放 | 按下／放開縣市 | 按下 120ms：scale 1→1.04＋填色轉 `mapActive`，`Easing.out(Easing.cubic)`；放開 180ms 回復；觸覺 `selection` | 只變色，不縮放 |
| 2 | 地圖淡入 | SVG 或真實地圖首次顯示、切換縣市 | opacity 0→1，240ms，`Easing.out(Easing.cubic)` | 直接顯示 |
| 3 | 清單 skeleton | 載入 > 150ms | opacity 1↔0.55，單程 900ms，`Easing.inOut(Easing.quad)`，循環 | 靜止不閃 |
| 4 | 收藏彈跳 | 加入收藏 | scale 1→1.25（120ms）再 spring 回 1（damping 12、stiffness 220，總長約 300ms）；觸覺 `success` | 只換實心圖示＋觸覺 |
| 5 | 卡片按壓 | 按下／放開卡片 | 按下 100ms：scale 0.98＋opacity 0.92；放開 150ms | 只變 opacity |

**動態 token（theme.ts 尚未定義，提案 `Motion`）**：`fast` 120ms、`base` 200–240ms、`slow` 300ms；進場曲線 `Easing.out(Easing.cubic)`、循環 `Easing.inOut(Easing.quad)`。

**減少動態效果**：用 Reanimated 的 `useReducedMotion()` 決定要不要跑；動畫設定加 `reduceMotion: ReduceMotion.System`。觸覺回饋不能是唯一的回饋。

**禁止**：
- 大量標記動畫（自訂 React view 標記、`tracksViewChanges` 常開、全部標記彈跳）——只有選取中的那一個可以動。
- 一次對所有縣市或 368 個區做顏色／形狀動畫、SVG path 變形。
- 鏡頭自動飛行循環、視差、大面積模糊。
- FlashList 項目的 layout animation。
- Lottie 等大型動畫函式庫（未安裝、增加體積）。
- 除 skeleton 以外的無限循環裝飾動畫。

---

## 8. 無障礙檢查清單

每個新畫面合併前逐項打勾。

**視覺**
- [ ] 文字對比 ≥ 4.5:1、圖示與圖形 ≥ 3:1（§2.8）；新色票已加入 contrast 測試。
- [ ] 狀態（可信度、合法性、招商、已選 chip、選取縣市）都有**圖示＋文字**，不只靠顏色。
- [ ] 亮色、暗色兩種模式都檢查過；地圖標籤依底色切換顏色（§6.1）。
- [ ] 沒有小於 13pt 的文字（分頁標籤、地圖出處除外）、沒有細體。

**操作**
- [ ] 所有可點元素 ≥ 44×44pt（含 `hitSlop`）。
- [ ] 主要操作在螢幕下半部；單手可完成「找場地 → 看攤位費 → 導航／撥號」。
- [ ] 每一層地圖都有等價的清單／chip 路徑（不會用地圖也能完成任務）。
- [ ] 小縣市（連江、金門、嘉義市、新竹市）在 iPhone SE 寬度一次點中。

**讀屏（VoiceOver）**
- [ ] 純圖示按鈕有中文 `accessibilityLabel`；有 `accessibilityRole`（button、link、header…）。網頁版由 e2e `a11y-names.spec.ts` 自動檢查：12 個主要頁面（`e2e/support/routes.ts`，2026-12-11 加入我要賣什麼）加上可信度與合法性說明、找攤位的星期選項、首頁地圖資訊卡、搜尋結果、清除快取的確認列，畫面上每個按鈕、連結、分頁、選項、開關、輸入框都有名稱；新畫面要把路徑加進去。VoiceOver 實際念法仍要在 iPhone 聽一次。
- [ ] chip、分頁、收藏有 `accessibilityState`（selected／checked）。
- [ ] 卡片唸成一句完整摘要；金額唸「600 到 800 元」而非符號。
- [ ] SVG 地圖若無法逐縣市穩定取得焦點，整張圖設 `accessibilityElementsHidden`／`importantForAccessibility="no-hide-descendants"`，並確保下方縣市 chip 完整可用。
- [ ] 錯誤、離線、送出結果用 `announceForAccessibility` 唸出。
- [ ] 換頁後焦點落在頁面標題。

**動態與字級**
- [ ] 開啟「減少動態效果」時，§7 的縮放、彈跳、閃爍全部停用。
- [ ] 最大字級下不截斷金額、可信度、場地名（可換行）；沒有寫死文字容器高度；沒有關閉 `allowFontScaling`。網頁版由 e2e `large-text.spec.ts` 自動檢查（把字放大成最大一般字級 ×1.353 與 AX5 ×3.571，找被截成「…」的字與左右溢出），jest `fontScaling.test.ts` 擋字級屬性與行數限制（§3.1）；iPhone 仍要實際拉到最大看一次（網頁版拿不到系統字級，分頁列加高、長按分頁的大型內容檢視器只有 iPhone 看得到）。

**在 iPhone 上自己測（不需要電腦）**（照順序一次走完的步驟與「應該看到」見 [IPHONE_ACCEPTANCE.md](./IPHONE_ACCEPTANCE.md) A12–A15）
- 字級：設定 → 輔助使用 → 顯示與文字大小 → 更大的文字（拉到最大）。
- 減少動態：設定 → 輔助使用 → 動作 → 減少動態效果。
- 讀屏：設定 → 輔助使用 → VoiceOver（三指點兩下可暫時關閉語音）。
- 暗色：設定 → 螢幕顯示與亮度 → 深色。
- 戶外：中午在戶外把亮度調到一半，確認卡片與攤位費看得清楚。

---

## 9. 與程式碼的差異（待辦）

以下是本規範與現行程式碼的差異。**畫面先照程式現值做**，修改由 App 工程負責，改完標 ✅（確認後可刪列）。

| # | 位置 | 現況（2026-11-30） | 建議／處理 |
|---|---|---|---|
| 1 | kinds.ts 黃昏市場、商圈的亮色 accent | ✅ 已改 `#B45309`（米黃底 4.07、卡片 4.86） | — |
| 2 | theme.ts `Typography.display` | ✅ 已改 28／40（行高 1.43） | — |
| 3 | theme.ts | ✅ 已有 `Shadow`、`Motion` token | — |
| 4 | theme.ts | ✅ 已有 `danger`：亮 `#B91C1C`、暗 `#FCA5A5` | — |
| 5 | theme.ts／kinds.ts | ✅ 已有合法性 token（`legal`、`legalUnknown`）；區域色依 §2.7 到 P2 才加 | — |
| 6 | kinds.ts 商圈圖示 | ShoppingBag（原始規格寫 Store） | 維持 ShoppingBag（與公有市場 Store 區分）；本文件已採用 |
| 7 | `src/lib/__tests__/contrast.test.ts` | ✅ 已補 `accentText / surfaceMuted`、`mapLabel / mapLandDim` 與亮色圖示 ≥ 3:1 檢查 | — |
| 8 | 地圖標籤元件 | ✅ `TaiwanMap`／`CountyMap` 依底色切換標籤色（`src/lib/mapColors.ts`） | — |
| 9 | app.json | ◐ 部分完成：名稱「攤販人生」、slug `vendor-life`、scheme `vendorlife`、Android 圖示底 `#153E35` 已改。**啟動畫面底色仍是 `#153E35`（暗色 `#0F1F1B`）**：目前的啟動圖是範本的白色圖示，放在米黃 `#F5E6C8` 上看不見 | 換成品牌啟動圖（深色圖案）後，亮色底再改 `#F5E6C8` |
