# API 實存性稽核（strict-api）

- 日期：2026-11-30（台灣時間）
- 範圍：`src/**` 中所有從 `expo*`、`expo-router*`、`react-native*`、`@shopify/flash-list`、`lucide-react-native*`、`@tanstack/*`、`zustand*`、`@supabase/supabase-js` 匯入的名稱，以及這些名稱上被呼叫的方法與屬性。
- 依據：`.claude/skills/strict-api/SKILL.md`（每個匯入、方法、屬性都要能證明「在已安裝的版本裡存在」，不憑記憶）。
- 本次只稽核、不改程式碼。

## 結論

| 項目 | 結果 |
|---|---|
| 匯入的模組 | 22 個（含 55 個 lucide 圖示深層路徑，合併算 1 個） |
| 匯入的名稱 | 278 個，分布在 58 個檔案（其中 2 個是測試檔） |
| 無法解析的匯入 | **0** |
| 型別錯誤（strict，等於「呼叫的方法／屬性不存在或簽名不符」） | **0**（116 個 `src` 檔案） |
| 使用到已標 `@deprecated` 的 API | **1**（只在測試檔，見問題 1） |
| 需要注意但未棄用 | 2（見問題 2、3） |
| Supabase 字串契約（欄位、RPC 名稱與參數，型別系統檢查不到） | 12 個資料表／視圖、4 支 RPC，**全部與實際資料庫相符** |

**判定：可以交付。** 沒有虛構的 API。唯一棄用項目在測試檔，建議順手改掉。

## 方法（可重現）

1. **符號解析**：用專案內的 TypeScript 6.0.3 建立 Language Service（讀 `tsconfig.json`，與 `npm run typecheck` 同一份設定）。對每個 import／re-export 的名稱呼叫 `checker.getSymbolAtLocation()`，再用 `getAliasedSymbol()` 追到宣告，記下宣告所在的 `.d.ts`。追不到宣告的就判為「不存在」。
2. **方法與屬性**：對所有 `src` 檔案取 `getSemanticDiagnostics()`（strict 模式）。0 錯誤代表每個呼叫的方法、傳入的 props、選項物件的鍵，都存在於已安裝套件的型別裡。
3. **棄用**：對所有 `src` 檔案取 `getSuggestionDiagnostics()`，篩出 `reportsDeprecated`（宣告上有 `@deprecated` 的用法）。
4. **型別逃生口**：搜尋 `as any`、`: any`、`@ts-*`、`as unknown as`。非測試程式只有 2 處 `as unknown as`（問題 3），沒有 `any`，也沒有 `@ts-ignore`。
5. **型別檢查不到的字串契約**：`SupabaseClient` 沒有帶產生的 `Database` 型別，所以 `.from('表名').select('欄位字串')` 與 `.rpc('函式名', 參數)` 只有在執行時才知道對不對。做法：在獨立的本機 PostgreSQL 16＋PostGIS 叢集套用全部 migration 與 seed（`scripts/db/test-local.sh` 全綠），然後
   - 以 **`anon` 角色**實際執行 `supabaseMappers.ts` 裡每一組欄位字串：`v_venue_cards`（詳細頁欄位）、`venue_sessions`、`stall_fee_plans`、`data_sources`、`stall_fee_components`、`recruitments`、`venue_goods`、`goods_categories`、`v_stall_fee_plan_summary`、`v_county_venue_counts`、`v_district_venue_totals`、`v_district_venue_counts`。全部可讀（欄位層級權限沒有擋到任何一個）。
   - 從 `pg_proc.proargnames` 比對 RPC 參數名稱：`find_venues`（13 個參數：`p_lng … p_offset`）、`search_places(q, p_county_code, p_limit)`、`venues_in_bbox(min_lng, min_lat, max_lng, max_lat, p_session_types, p_limit)`、`venues_nearby(p_lng, p_lat, p_radius_m, p_limit)`。與 `supabase.ts`／`supabaseMappers.ts` 送出的鍵完全一致。

## 已安裝版本（`node_modules/*/package.json`）

| 套件 | 版本 | 套件 | 版本 |
|---|---|---|---|
| expo | 58.1.0 | @tanstack/react-query | 5.108.4 |
| expo-router | 58.0.33 | @tanstack/query-async-storage-persister | 5.108.4 |
| react-native | 0.88.1 | @tanstack/react-query-persist-client | 5.108.4 |
| expo-constants | 58.0.16 | @supabase/supabase-js | 2.120.0 |
| expo-sqlite | 58.0.18 | zustand | 5.1.0 |
| expo-location | 58.0.23 | @shopify/flash-list | 2.3.3 |
| expo-haptics | 58.0.8 | lucide-react-native | 1.84.0 |
| expo-status-bar | 58.0.5 | react-native-reanimated | 4.7.1 |
| react-native-safe-area-context | 5.11.1 | react-native-svg | 15.16.0 |
| react-native-gesture-handler | 3.3.0 | react-native-maps | 1.29.11 |

## 匯入清單（逐模組）

狀態欄的「OK」代表：每個名稱都解析到下列宣告檔，而且使用處沒有型別錯誤與棄用警告。

| 模組 | 匯入的名稱 | 位置（檔案:行） | 宣告來源 | 狀態 |
|---|---|---|---|---|
| `expo-router` | `DarkTheme`、`DefaultTheme`、`Href`、`Stack`、`Theme`、`ThemeProvider`、`useLocalSearchParams`、`useRouter` | `src/app/(tabs)/explore.tsx:12`、`(tabs)/favorites.tsx:4`、`(tabs)/index.tsx:4`、`(tabs)/profile.tsx:5`、`+not-found.tsx:1`、`_layout.tsx:7`、`county/[code].tsx:7`、`district/[code].tsx:6`、`search.tsx:7`、`venue/[id].tsx:6` | `expo-router/build/index.d.ts` | OK |
| `expo-router/js-tabs` | `Tabs` | `src/app/(tabs)/_layout.tsx:5` | `expo-router/build/layouts/Tabs.d.ts`（package `exports["./js-tabs"]`） | OK，符合 CLAUDE.md §2 |
| `expo-constants` | `default`（`Constants.expoConfig`） | `src/app/(tabs)/profile.tsx:4`、`src/services/query/queryClient.ts:14` | `expo-constants/build/Constants.d.ts` | OK |
| `expo-sqlite` | `openDatabaseAsync` | `src/services/storage/kv.ts:10` | `expo-sqlite/build/index.d.ts` | OK（回傳值以結構型別符合 `KvDatabase`：`execAsync`、`getFirstAsync`、`runAsync`） |
| `expo-location` | `* as Location`（`getForegroundPermissionsAsync`、`requestForegroundPermissionsAsync`、`getLastKnownPositionAsync({ maxAge })`、`getCurrentPositionAsync`、`Accuracy.Balanced`、`LocationObject`） | `src/services/location/index.ts:7` | `expo-location/build/index.d.ts`、`Location.d.ts:37`、`Location.types.d.ts:130` | OK |
| `expo-haptics` | `* as Haptics` | `src/components/venue/FavoriteButton.tsx:4` | `expo-haptics/build/Haptics.d.ts` | OK |
| `expo-status-bar` | `StatusBar` | `src/app/_layout.tsx:8` | `expo-status-bar/build/StatusBar.d.ts` | OK |
| `react-native` | `ActivityIndicator`、`Alert`、`AppState`、`DimensionValue`、`Linking`、`Modal`、`NativeSyntheticEvent`、`Platform`、`Pressable`、`ScrollView`、`ScrollViewProps`、`StyleProp`、`StyleSheet`、`TargetedEvent`、`Text`、`TextInput`、`TextProps`、`TextStyle`、`View`、`ViewStyle`、`useColorScheme`、`useWindowDimensions` | 45 處（元件、畫面與 `src/services/supabase/client.ts:15`、`src/constants/theme.ts:10`、`src/hooks/useAppTheme.ts:4`） | `react-native/types_generated/index.d.ts` | OK（沒有使用 RN 本身的 `SafeAreaView`） |
| `react-native-safe-area-context` | `Edge`、`SafeAreaProvider`、`SafeAreaView`、`useSafeAreaInsets` | `src/app/(tabs)/_layout.tsx:14`、`(tabs)/explore.tsx:15`、`_layout.tsx:12`、`src/components/common/Screen.tsx:6`、`src/components/find/FilterSheet.tsx:8` | `lib/typescript/src/index.d.ts` | OK |
| `react-native-gesture-handler` | `GestureHandlerRootView` | `src/app/_layout.tsx:11` | `lib/typescript/index.d.ts` | OK |
| `react-native-reanimated` | `default`、`Easing`、`useAnimatedStyle`、`useReducedMotion`、`useSharedValue`、`withRepeat`、`withSequence`、`withSpring`、`withTiming` | `src/components/common/Skeleton.tsx:6`、`src/components/find/FilterSheet.tsx:7`、`src/components/map/TaiwanMap.tsx:12`、`src/components/venue/FavoriteButton.tsx:10` | `lib/typescript/index.d.ts` | OK |
| `react-native-svg` | `default`（`Svg`）、`Circle`、`G`、`Path`、`Rect`、`Text` | `src/components/map/CountyMap.tsx:10`、`src/components/map/TaiwanMap.tsx:19` | `lib/typescript/index.d.ts` | OK |
| `react-native-maps` | `default`（`MapView`）、`Marker`、`Region` | `src/components/map/VenueMap.native.tsx:8` | `dist/src/index.d.ts` | OK；只出現在 `*.native.tsx`（ADR-0001） |
| `@shopify/flash-list` | `FlashList` | `src/app/(tabs)/explore.tsx:11`、`src/app/district/[code].tsx:5` | `dist/index.d.ts` | OK；沒有傳 v2 已移除的 `estimatedItemSize` |
| `@tanstack/react-query` | `Query`、`QueryClient`、`defaultShouldDehydrateQuery`、`focusManager`、`keepPreviousData`、`useInfiniteQuery`、`useQuery` | `src/app/_layout.tsx:5`、`src/features/venues/hooks.ts:10`、`src/services/query/queryClient.ts:13`、`src/services/query/__tests__/queryClient.test.ts:2` | `build/modern/index.d.ts` | OK（測試檔另有棄用用法，見問題 1） |
| `@tanstack/query-async-storage-persister` | `createAsyncStoragePersister` | `src/services/query/queryClient.ts:12` | `build/modern/index.d.ts` | OK |
| `@tanstack/react-query-persist-client` | `PersistQueryClientProvider` | `src/app/_layout.tsx:6` | `build/modern/index.d.ts` | OK |
| `zustand` | `create` | `src/store/favorites.ts:5`、`src/store/find.ts:5`、`src/store/ui.ts:4` | `zustand/index.d.ts` | OK |
| `zustand/middleware` | `createJSONStorage`、`persist` | `src/store/favorites.ts:6` | `zustand/middleware.d.ts` | OK |
| `@supabase/supabase-js` | `createClient`、`SupabaseClient` | `src/services/supabase/client.ts:14`、`src/services/repositories/supabase.ts:25`、`src/services/repositories/__tests__/supabase.test.ts:2` | `dist/index.d.cts` | OK；`db.retry`（`index.d.mts:179`，實作 `index.mjs:794`）、`auth.flowType`、`persistSession`、`autoRefreshToken`、`detectSessionInUrl`、`auth.startAutoRefresh()`／`stopAutoRefresh()` 都存在 |
| `lucide-react-native` | `LucideIcon`、`LucideProps`（型別） | `src/components/common/icons.ts:8` | `dist/types/lucide-react-native.d.ts` | OK |
| `lucide-react-native/icons/*` | 55 個圖示的 `default`（見下） | `src/components/common/icons.ts` | `dist/types/icons/<名稱>.d.ts` | OK（`triangle-alert` 見問題 2） |

**lucide 圖示深層路徑**（package `exports["./icons/*"]`）：55 個名稱逐一確認 `dist/types/icons/<名稱>.d.ts`、`dist/esm/icons/<名稱>.mjs`（Metro 的 `react-native` 條件）、`dist/cjs/icons/<名稱>.js`（jest `moduleNameMapper`）三個檔案都存在：
badge-check、ban、bookmark、bookmark-check、building-complex、calendar-clock、calendar-days、check、chevron-down、chevron-right、circle-check、circle-exclamation-point、circle-plus、circle-question-mark、clipboard-list、clock、compass、construction、database、external-link、flag、globe、inbox、info、landmark、list、list-filter、locate-fixed、map、map-pin、map-pin-off、map-pinned、megaphone、moon-star、navigation、rotate-ccw、scale、search、shield-check、shield-exclamation-point、shield-question-mark、shopping-bag、sliders-horizontal、store、sun、sunrise、sunset、tent、trash、tree-palm、triangle-alert、user、wallet、wrench、x。
（每個圖示 d.ts 裡的 `@deprecated` 是標在內部的 `__iconNode` 常數上，不是圖示元件本身，與本專案用法無關。）

**特別確認的棄用 API（沒有被使用）**

- `expo-router` 根路徑的 `Tabs`：`node_modules/expo-router/build/exports.d.ts:53` 標記 `@deprecated Use import { Tabs } from 'expo-router/js-tabs' instead.`。全 repo 只有 `src/app/(tabs)/_layout.tsx:5` 匯入 `Tabs`，用的是 `expo-router/js-tabs`。
- `expo-router/unstable-native-tabs`（整個模組已棄用，改用 `expo-router/native-tabs`）：沒有使用。

## 問題與建議

### 問題 1：測試使用已棄用的 `QueryClient.fetchQuery`（棄用，低風險）

- 位置：`src/services/query/__tests__/queryClient.test.ts:128`
- 證據：`node_modules/@tanstack/query-core/build/modern/hydration-DArUEfp7.d.ts:3377`
  `@deprecated Use queryClient.query(options) instead. This method will be removed in the next major version.`
- 影響：目前可以執行。TanStack Query 下一個主版本移除後，這個測試會在升級當天壞掉。
- 建議：改成 `client.query({ queryKey, queryFn, retryDelay: 0 })`（`query` 的宣告在同檔 3367 行）。注意 d.ts 說 `query()`「沒設定 `retry` 時預設不重試」。這個測試要驗證的正是 client 預設的 `retry: shouldRetry` 有沒有套用，所以改完要確認 `attemptsFor()` 的次數斷言仍然成立。如果不成立，改成在測試中掛一個 `QueryObserver`。

### 問題 2：`lucide-react-native/icons/triangle-alert` 是舊名別名（注意）

- 位置：`src/components/common/icons.ts:60`（使用處：`src/components/venue/Disclaimer.tsx:7`）
- 證據：`node_modules/lucide-react-native/dist/types/icons/triangle-alert.d.ts` 的內容只有 `export { default } from './triangle-exclamation-point.js'`，是改名後保留的別名。目前沒有標 `@deprecated`。
- 建議：改成正式名稱 `lucide-react-native/icons/triangle-exclamation-point`，與本檔已採用的 `circle-exclamation-point`、`shield-exclamation-point` 一致，避免下一個主版本移除別名時壞掉。

### 問題 3：兩處 `as unknown as` 型別逃生口（注意，非錯誤）

- `src/components/common/revealOnFocus.ts:17`：把 RN 事件轉成 DOM 事件，以呼叫 `scrollIntoView`。只在 `Platform.OS === 'web'` 執行，而且全部用 `?.` 防護。可以接受。
- `src/app/search.tsx:229`：`{ outlineStyle: 'none' }`。RN 0.88 的型別只允許 `'solid' | 'dotted' | 'dashed'`（`node_modules/react-native/types_generated/Libraries/StyleSheet/StyleSheetTypes.d.ts:756`），`'none'` 是 react-native-web 才接受的 CSS 值，而且只在 web 套用。可以接受。建議在旁邊加一行註解說明理由（目前沒有）。

### 建議 4：產生 Supabase `Database` 型別（預防）

`.from()`／`.rpc()` 的表名、欄位字串、RPC 參數目前**型別系統檢查不到**。這次是用實際資料庫逐一證明的，下次改 migration 時不一定會有人重做。建議：

- 接上 Supabase 專案後，用 Supabase CLI 產生型別（例如 `supabase gen types typescript`，指令與參數以當時安裝的 CLI 說明為準），存成 `src/types/database.generated.ts`，再改成 `createClient<Database>()`。這樣改欄位名稱時，`npm run typecheck` 就會失敗。
- 在那之前，可以把本次「以 anon 執行欄位字串」的檢查寫成 `supabase/tests/` 的 SQL 測試（例如 `select <欄位字串> from public.v_venue_cards limit 0`），由 `npm run db:test` 守住。

### 相關但不屬於本稽核：`db.timeout` 存在但沒有使用

`@supabase/supabase-js` 2.120 有 `db.timeout`（`index.d.mts` 約 160 行，實作是 postgrest-js 的 `withTimeout`），本專案沒有設定。這會造成實際問題，詳見 [ADVERSARIAL_REVIEW.md](./ADVERSARIAL_REVIEW.md) ADV-02。

---

## 處理結果（2026-11-30，資料層修正）

修改範圍：只改 `src/services/**`、`src/lib/**`、`src/store/**` 與它們的測試。

| 項目 | 結果 | 說明與驗證 |
|---|---|---|
| 問題 1：測試用了已棄用的 `fetchQuery` | **已修** | `src/services/query/__tests__/queryClient.test.ts` 改用 `client.query()`（宣告在 `hydration-DArUEfp7.d.ts:3367`）。<br>先讀實作確認語意相同：`query()` 與 `fetchQuery()` 都是先套用 client 預設值（`defaultQueryOptions`），只有選項與預設**都沒有**設定 `retry` 時，才補 `retry: false`（`query-core/build/modern/queryClient.js:411-413` 與 `429-431`）。本專案 client 預設是 `retry: shouldRetry`，所以 `attemptsFor()` 驗的仍是 client 預設值。斷言不改就通過：5xx 與網路錯誤 4 次；PT429、PT404、PT409、22023 各 1 次。 |
| 棄用 API 全面複查 | **0 個** | 用本稽核相同的方法掃描 `src` 全部 121 個檔案：TypeScript LanguageService 的 `getSuggestionDiagnostics()`，篩出 `reportsDeprecated`。結果是 0 個。<br>另做正向對照：暫時放一個呼叫 `fetchQuery` 的探針檔，會被抓到 1 個，確認掃描有效；探針已刪除。<br>這次新寫的 `timeout.test.ts` 一開始也用了 `fetchQuery`，已在同一輪改成 `query()`。 |
| 「相關但不屬於本稽核」：`db.timeout` 沒有使用 | **已修** | `src/services/supabase/client.ts`：`db: { retry: false, timeout: DB_REQUEST_TIMEOUT_MS }`，值為 15 秒。逾時後的錯誤分類也一起修正，詳見 [ADVERSARIAL_REVIEW.md](./ADVERSARIAL_REVIEW.md) 的「處理結果」ADV-02、ADV-02b。 |
| 問題 2：`triangle-alert` 是舊名別名 | **已修（2026-12-01）** | `icons.ts` 改用正式名稱 `triangle-exclamation-point`（匯出名稱 `TriangleAlert` 不變）。新增 `src/components/common/__tests__/icons.test.ts`：每個圖示的 esm／cjs／d.ts 都存在、d.ts 不是 `export { default } from './x.js'` 別名（對照組：`triangle-alert` 會被判成別名）。iOS 原生打包（`expo export --platform ios`）通過。 |
| 問題 3：兩處 `as unknown as` | **已補註解（2026-12-01）** | `src/app/search.tsx` 的 `outlineStyle: 'none'` 旁註明：RN 0.88 型別只有 `'solid' \| 'dotted' \| 'dashed'`（`StyleSheetTypes.d.ts:756`），`'none'` 只有 react-native-web 認得，所以轉型且只在網頁套用。`revealOnFocus.ts` 原本就可以接受，未改。 |
| 建議 4：產生 Supabase `Database` 型別 | 未處理 | 需要連上 Supabase 專案並使用 Supabase CLI，本次環境沒有。 |

### 這次新用到的 API（都已對照已安裝版本的 d.ts）

| API | 宣告位置 | 用在哪裡 |
|---|---|---|
| `SupabaseClientOptions.db.timeout` | `@supabase/supabase-js/dist/index.d.mts:161` | `src/services/supabase/client.ts` |
| `auth.onAuthStateChange(callback)` 回傳 `{ data: { subscription } }` | `@supabase/auth-js/dist/module/GoTrueClient.d.ts:2075` | `src/services/query/queryClient.ts` 的 `bindCacheToAuth`（以結構型別 `AuthLike` 接收，`npx tsc --noEmit` 確認相容） |
| `Persister.removeClient()` | `@tanstack/query-persist-client-core/build/modern/persist.d.ts:21` | 同上，登出時刪除持久化快取 |
| `QueryClient.query(options)` | `@tanstack/query-core/build/modern/hydration-DArUEfp7.d.ts:3367` | 測試 |
| `SQLiteDatabase.getAllAsync(source, params)` | `expo-sqlite/build/SQLiteDatabase.d.ts:293` | `src/services/storage/favoritesCore.ts`（收藏一列一筆） |
| 同名資料庫共用連線（`useNewConnection` 預設 false） | `expo-sqlite/build/NativeDatabase.d.ts:35-39` | `kv.ts` 的快取與收藏開同一個資料庫檔，不會多開一條連線 |

最後驗證：`npx tsc --noEmit` 0 錯誤；`npx jest --ci` 460 個測試全部通過。
