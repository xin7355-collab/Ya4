# ADR-0001：地圖分層架構（SVG 選區＋Apple 地圖點位）

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md) B5、[DESIGN.md](../DESIGN.md) §6、[ADR-0006](./0006-offline-cache-and-request-control.md)、[CLAUDE.md](../../CLAUDE.md) §2

## 背景

- 創辦人只用 **iPhone＋Expo Go** 測試。P1 不打算先付 Apple Developer（US$99／年）做 development build。
- Expo Go 相容性：**react-native-maps 內建於 Expo Go**（iOS 用 Apple 地圖、免 key）；`@maplibre/maplibre-react-native`、`expo-maps` 需要 development build，Expo Go 打不開。
- 全台真實地圖放進手機直向畫面：連江縣、金門縣、嘉義市、新竹市的點擊範圍遠小於 44pt；原生地圖做不了「外島插圖框」；Reanimated 驅動不了原生 Polygon 的填色。368 個鄉鎮多邊形交給原生地圖會卡頓。
- Android 的 react-native-maps 走 Google Maps SDK，**key 一定會打包進 App**，與「key 不進前端」原則衝突，必須明文例外。
- 條款：OSM 官方圖磚（tile.openstreetmap.org）禁止 App 大量使用；Google Geocoding 結果不得存入自有資料庫、不得顯示在非 Google 地圖上。
- 行政區界來源是內政部國土測繪中心，採政府資料開放授權條款第 1 版（OGDL v1），**必須標示出處**。

## 決策

### 1. 分層

| 層級 | 畫面 | 技術 | 資料 |
|---|---|---|---|
| L1 全台 22 縣市 | 首頁地圖 | react-native-svg 畫預先算好的 SVG path | `assets/maps/taiwan.json`（約 59 KB，隨 App 打包、啟動即載入） |
| L2 縣市 → 鄉鎮市區 | 縣市頁 | 同上，每縣市一檔，**用到才載入** | `assets/maps/counties/<縣市代碼>.json`（22 檔合計約 400 KB，共 368 區） |
| L3 鄉鎮市區 | 區頁：頁首縣市小圖高亮該區＋時段分類磚＋場地清單 | 同上＋FlashList | RPC／視圖（[DATABASE.md](../DATABASE.md)） |
| L4 場地點位 | 「地圖模式」、找攤位的清單／地圖切換、詳情小地圖、管理員拖 pin | **react-native-maps**（iOS＝Apple 地圖） | `venues_in_bbox`、`find_venues` |
| P2 場地內部攤位圖 | 夜市內部平面圖 | react-native-svg 平面圖，本地公尺座標（SRID 0），**不存每攤 GPS** | `venue_maps`、`stall_slots`（P2 才建表） |

層級名稱以本表為準；其他文件若把「鄉鎮→場地」寫成同一層，等同本表 L3＋L4。

```mermaid
flowchart LR
  L1["L1 全台（SVG）"] --> L2["L2 縣市（SVG，延遲載入）"]
  L2 --> L3["L3 鄉鎮市區（SVG 頁首＋清單）"]
  L3 --> L4["L4 場地點位（Apple 地圖）"]
  L4 --> D["場地詳情"]
  D -.-> P2["P2 內部攤位圖（SVG 平面圖）"]
  C["縣市 chip／清單"] --> L2
  S["搜尋／找攤位"] --> D
```

每一層地圖都必須有等價的**清單／chip 路徑**（也是無障礙需求）。

### 2. 只用 Expo Go 內建模組

P1 地圖相關只用 react-native-svg、react-native-maps、Reanimated、gesture-handler、expo-location——全部在 Expo Go 內。要加需要 development build 的套件，先寫新 ADR 並徵求同意（[CLAUDE.md](../../CLAUDE.md) §2）。

### 3. 真實地圖包在介面後面

- `src/components/map/VenueMap.native.tsx`：react-native-maps 實作。
- `src/components/map/VenueMap.web.tsx`：**清單＋外部地圖連結**（Apple／Google 地圖網址，只開連結、不嵌入任何地圖 SDK、不取資料）。
- 對外只暴露：初始範圍、標記陣列（呼叫端保證 ≤ 150）、選取中的 id、「範圍變更完成」回呼（回傳 bbox）、標記點擊回呼、是否顯示使用者位置。
- 畫面與 hooks **不得直接 import react-native-maps**；它只能出現在 `*.native.tsx`。`npm run web:export` 驗證它沒被打包進 web。
- 管理員拖 pin 用同規則的 `LocationPicker.native.tsx`（web 不提供）。
- iOS 不指定 provider（預設 Apple 地圖）；**禁止 iOS 使用 `PROVIDER_GOOGLE`**（需要另一把 key）。

### 4. Android Google Maps key（唯一允許的客戶端 key）

| 項目 | 規則 |
|---|---|
| 為什麼允許 | Google Maps SDK 的 key 設計上就是嵌在 App 內，無法經後端代理 |
| 限制 | Google Cloud 主控台：應用程式限制＝Android（package name＋簽章 SHA-1）；API 限制＝只開 Maps SDK for Android；設每日配額 |
| 注入 | EAS 環境變數 `GOOGLE_MAPS_ANDROID_API_KEY` → `app.config.ts` 注入 `android.config.googleMaps.apiKey`；未設定時不注入 |
| 不可放 | repo、`app.json`、`.env.example`、任何 `EXPO_PUBLIC_` 變數 |
| 限制與成本 | Expo Go 開發測試不需自備 key；正式 Android 版才需要。Google Cloud 須綁帳單帳戶，免費用量以 Google 官方為準（待確認）。Android 地圖外觀與 iOS 不同 |
| 時程 | **P1 以 iOS 為主**。Android 上架另需 Play 開發者帳號（US$25 一次）；新個人帳號需 12 名測試者連續 14 天封閉測試 |

### 5. 禁止事項

- 禁止直接使用 `tile.openstreetmap.org`（違反 OSM Tile Usage Policy）。
- 禁止把 Google Geocoding 結果寫入資料庫；禁止用 Google Places 或爬蟲灌資料。
- 地址轉座標：P1 以**管理員在 Apple 地圖上拖 pin**為主（`location_method = 'pin'`）。匯入的座標保留原始座標系統，在伺服器端 `ST_Transform` 轉 WGS84（[ADR-0003](./0003-admin-in-app.md)、[ADR-0005](./0005-data-model-core.md)）。

### 6. 資料來源與更新流程

- **來源**：npm 套件 `taiwan-atlas@2021.9.20`（只在開發機用，不進 App）；其資料為內政部國土測繪中心「鄉鎮市區界線（TWD97 經緯度）」，OGDL v1。
- **產生器**：`scripts/map/build-map-assets.mjs`（`npm run map:build`），輸出 `assets/maps/taiwan.json`、`assets/maps/counties/*.json`、`assets/maps/index.ts`、`supabase/seed/01_admin_areas.sql`。產物**禁止手改**。
- **投影與簡化**：build time 用 d3-geo Mercator 投影、topojson-simplify 簡化，直接存 SVG path 字串；**App 執行時不載入 d3／topojson**。精度為示意級，不可作地籍或法律用途。
- **外島**：連江縣、金門縣（烏坵另設小框）放左上插圖框；極小島嶼依面積門檻濾除（已檢查：高雄市 bbox 不含東沙、南沙）。
- **資料庫邊界**：同一份來源另產生簡化邊界給 PostGIS 自動判定行政區；依 [ADR-0005](./0005-data-model-core.md) 存放在不公開的 `private` schema（產生器配合修改中）。

**更新流程（行政區調整，例如升格、改名時）**
- [ ] 確認內政部已公告新界線；更新 `taiwan-atlas` 版本，或改用國土測繪中心原始檔（需修改產生器）。
- [ ] `npm run map:build`，檢查 git diff：資產檔案大小、22／368、臺中 29 區的斷言。
- [ ] 代碼有變動時，**另寫 migration** 搬移 `venues.district_code` 等外鍵（不改已合併的 migration）。
- [ ] `npm run db:test`、`npm test` 全綠。
- [ ] 更新出處文字中的資料版本。

### 7. 資產大小與載入

| 檔案 | 大小 | 載入時機 |
|---|---|---|
| `taiwan.json` | 60,598 bytes（約 59 KB） | 啟動時 |
| `counties/*.json`（22 檔） | 合計 413,535 bytes（約 400 KB） | `loadCountyMap(code)` 呼叫時才解析 |

同一畫面最多畫一個縣市的鄉鎮（最多 38 個，高雄市）。不從 Supabase 下載行政區 polygon。

### 8. 標記

- P1 資料量 < 200，不做叢集；畫面上限 **150** 個標記。
- 單一標記用靜態圖片、`tracksViewChanges={false}`；只有被選中的標記可以有動畫（[DESIGN.md](../DESIGN.md) §6.2、§7）。
- P2 起用 supercluster（純 JS，Expo Go 可用）。

### 9. 出處標示

「行政區界：內政部國土測繪中心（政府資料開放授權條款第1版）」顯示在「關於」頁與 SVG 縣市地圖角落（`src/constants/attribution.ts`）。Apple 地圖自帶的「法律聲明」標示不得被遮住。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| 全部用 react-native-maps（含縣市、鄉鎮 Polygon） | 單一技術 | 小縣市點不到、沒有插圖框、368 個原生 Polygon 卡頓、不能做 Reanimated 動畫 | 不採用 |
| MapLibre RN＋向量圖磚 | 可做插畫風底圖、原生叢集、離線圖磚 | 需 development build（Apple 年費＋EAS 額度），Expo Go 打不開 | 延後 |
| expo-maps | Expo 官方維護 | 需 development build；iOS 版本限制（待確認） | 不採用 |
| WebView＋Leaflet | web／native 共用 | 效能差、手勢衝突、仍要找合法圖磚來源 | 不採用 |
| **SVG 選區＋react-native-maps（本決策）** | Expo Go 可測、零 key（iOS）、零費用、離線、可做插圖框與動畫 | 兩套地圖技術；SVG 不是真實比例；Android 需 key；web 沒有真實地圖 | **採用** |

## 後果

**好處**
- 創辦人用 Expo Go 就能完整測試所有地圖層。
- 首頁地圖離線可用、不吃 Supabase 流量、Supabase 暫停時仍能顯示。
- 小縣市、外島有插圖框＋放大點擊區＋chip 三重保障。

**代價**
- 維護兩套地圖：SVG（產生器）與 react-native-maps（介面隔離）。
- 行政區調整時要重跑產生器並寫 migration。
- Android 上架前要處理 Google key 與帳單；web 版只有清單。

**必須遵守**
- react-native-maps 只在 `*.native.tsx`；`assets/maps/` 不手改；OSM 官方圖磚與 Google Geocoding 入庫一律禁止；出處標示不可移除。

## 何時重新評估

符合任一項時，評估改用 **MapLibre RN**（只換 `VenueMap.*` 與 `LocationPicker.*`，SVG 層不變）：

1. 因其他需求已經改用 development build（例如 P3b 遠端推播）。
2. 需要**離線向量圖磚**或自訂插畫風底圖。
3. 單一畫面需要的標記達**數千**（例如全台宮廟圖層），supercluster＋圖片標記仍掉幀。
4. Android 正式上架但不想綁 Google 帳單。
5. Expo Go 對 react-native-maps 的支援或 Apple 地圖條款改變。

改用時的底圖：OpenFreeMap 或自架 PMTiles（放 Cloudflare R2），須標示「© OpenStreetMap contributors」與 OpenMapTiles；仍禁止 tile.openstreetmap.org。
