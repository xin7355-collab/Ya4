# ADR-0007：讀取擴充（靜態快照）與照片儲存

- 狀態：已採用
- 日期：2026-11-30
- 相關：[ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md)（讀取流量、照片額度列）、[ADR-0002](./0002-backend-supabase.md)、[ADR-0006](./0006-offline-cache-and-request-control.md)、[DATABASE.md](../DATABASE.md)、[ROADMAP.md](../ROADMAP.md)

## 背景

**讀取**
- anon／publishable key 是公開的；Supabase 只能對 POST／PUT／PATCH／DELETE 做資料庫層限流，**GET 擋不了**。一支爬蟲就可能燒光免費方案每月 5 GB 流量，超額後全體使用者受影響。
- 場地資料「低頻變動、高頻讀取」，最適合做成靜態檔放 CDN。
- 但 P1 只有臺中試點、資料量小，現在就做快照管線是過度設計。

**照片**
- 免費方案 Storage 1 GB、流量 5 GB，而且**沒有伺服器端縮圖**；Edge Function CPU 上限 2 秒，也不適合縮圖。
- iPhone 原圖 3–5 MB（估算），約 250–300 張就把 1 GB 用完。
- iPhone 照片 EXIF 可能帶拍攝 GPS（洩漏投稿者住處）；攤位照片常拍到人臉（肖像權）；主辦單位海報有著作權。

## 決策

### 1. P1：直連 Supabase，但先把防線做好

- App 透過 RPC／視圖直接讀 Supabase（[ADR-0002](./0002-backend-supabase.md)）。
- 防線：
  - 每個 RPC 都有筆數上限（`find_venues` 每頁 20、上限 50；`venues_in_bbox` 上限 300；`search_places` 50）與輸入上限（搜尋字 ≤ 100 字、陣列 ≤ 50 個值）；PostgREST `max_rows` ≤ 1000。
  - 計數由 DB 視圖彙總（`v_county_venue_counts`、`v_district_venue_totals`），不把場地列拉回前端數。
  - 查詢明列欄位，禁止 `select('*')`；行政區邊界不在公開表。
  - 本機快取＋請求佇列＋debounce（[ADR-0006](./0006-offline-cache-and-request-control.md)）。
- 監看：每週看一次 Supabase 用量頁（流量、資料庫大小、Storage）。

### 2. 觸發條件到了 → 改「靜態快照」

**觸發（任一）**
- 當月流量 ≥ 免費額度 50%；
- 已發佈場地 > 5,000 筆；
- 出現爬蟲或異常流量。

**做法**

```mermaid
flowchart LR
  A["排程每 6 小時／管理員按「發佈」"] --> B["GitHub Actions：publish-snapshot"]
  B -->|"keyset 分頁讀取已發佈資料"| C["Supabase"]
  B --> D["data/v1/manifest.json＋counties/縣市代碼.json"]
  D --> E["Cloudflare Pages（CDN）"]
  E --> F["App：先抓 manifest，只下載有變動、正在看的縣市"]
```

- 排程：GitHub Actions `publish-snapshot.yml` 每 6 小時；管理員也可在 App 內按「發佈」，經 Edge Function `publish-trigger` 觸發（GitHub token 放 Edge secrets）。
- 讀取：以 keyset 分頁（`where id > $last order by id limit 1000`）逐批讀，不一次載入全表。
- 輸出：
  - `data/v1/manifest.json`：每縣市的 `hash`、`venue_count`、`updated_at`（幾 KB）。
  - `data/v1/counties/<縣市代碼>.json`：卡片與篩選需要的欄位（與 `v_venue_cards` 同欄位），**只含已發佈、未刪除、非示意資料**，不含任何私有欄位、稽核、投稿。
- 部署：Cloudflare Pages（可從私有 repo 發布；免費方案靜態流量條款以官網為準）。
- App：
  - 新增第三個實作 `SnapshotVenueRepository`；篩選邏輯沿用 `MockVenueRepository`（本來就要和 DB `find_venues` 保持一致並有測試）。距離篩選跨縣市時，下載半徑涵蓋的相鄰縣市檔。
  - 啟動／回前景時抓 manifest，比對 hash，只下載有變動且正在瀏覽的縣市檔（帶 `If-None-Match`）。
- 仍走 Supabase 的：寫入（投稿、收藏同步）、登入、管理、單筆詳情的即時資料（量小）。若流量仍高，再把詳情也做成靜態檔。

### 3. 照片：P1–P3 只有管理員上傳，存 Supabase Storage

| 項目 | 規則 |
|---|---|
| 誰能上傳 | 只有管理員（UI 可在 P1b 才做；schema 在 P1 先建） |
| 壓縮（客戶端） | `expo-image-manipulator`（Expo Go 內建）產兩個版本：**full 長邊 1280px、JPEG 0.7**；**thumb 長邊 400px、JPEG 0.6**。HEIC 一律轉 JPEG |
| 去除 EXIF | 以重新編碼去除中繼資料；**用 exiftool 抽查上傳後檔案沒有 GPS 標籤**（兩平台是否全部清除待實測） |
| 上傳 | 經請求佇列**一次一張**，失敗指數退避 |
| Bucket | `photos-public`（public bucket、只有管理員寫；經 API 列出／讀取時必須對應一筆符合公開條件的照片列）；`photos-pending`（私有，P1b 一般使用者用，每人最多 50 個檔案）。單檔 ≤ 2 MB、只收 `image/jpeg`、`image/webp`。⚠ `/object/public` 網址**不經 RLS**：下架時必須經 Storage API 刪除或搬走檔案；P4 開放使用者照片時建議改非公開 bucket＋signed URL |
| 路徑與檔名 | 唯一佈局：`photos-pending/<uid>/<檔名>`、`photos-public/<venue_id>/<檔名>`，副檔名 jpg／jpeg／webp；`<檔名>` 限 `[A-Za-z0-9_-]{1,64}`（DB CHECK 與 Storage 政策共用）。公開檔用內容雜湊或隨機字串命名、不沿用原檔名，`Cache-Control` 設一年。注意 sha256 hex 已是 64 字，full／thumb 兩版要縮短前綴（例：前 32 碼＋`-f`／`-t`） |
| 資料表 | `photos`：尺寸、位元組數、`sha256`（由 Edge Function 在伺服器端計算；**只在同一上傳者內唯一**，避免成為「別人是否上傳過」的探測器）、`exif_stripped`、`rights`、`contains_identifiable_person`、`person_consent`、審核狀態；上傳者、雜湊等欄位不公開（欄位層級授權） |
| 公開條件 | 已核准 且 `rights <> 'unknown'` 且（無可識別人物 或 已取得同意） |
| 顯示 | 清單、地圖卡片只載 thumb；詳情頁才載 full；`expo-image` 用磁碟快取 |
| 不轉存 | 主辦單位海報、FB／IG 圖片：只存連結（`data_sources.may_rehost_media = false`） |

**額度估算（估算值，待實測）**：full 約 200 KB＋thumb 約 30 KB → 1 GB 約可放 4,000 組。詳情頁放 6 張 full 約 1.2 MB → 5 GB 流量約每月 4,000 次詳情瀏覽。因此 P1 每個場地照片以 1–3 張為原則。

### 4. P4 開放使用者照片 → 改存 Cloudflare R2

```mermaid
flowchart TD
  A["App 壓縮（1280／400、去 EXIF）"] --> B["Edge Function photo-upload-url：驗 JWT、限流、簽發上傳網址"]
  B --> C["App 直接 PUT 到 R2 pending/{uid}/{uuid}.jpg"]
  C --> D["寫入 photos（待審）"]
  D --> E{"管理員審核"}
  E -->|"核准"| F["檢查檔頭格式 → 複製到 public/{sha256}.jpg"]
  E -->|"退回"| G["刪除暫存檔"]
```

- 理由：R2 流量（egress）不收費、免費儲存額度較大（數字以 Cloudflare 官網為準）。
- 簽發的上傳網址：有效 5 分鐘、限 `image/jpeg`、大小上限（約 600 KB）、路徑 `pending/{uid}/{uuid}.jpg`。R2 金鑰只放 Edge secrets。
- 公開讀取綁**自訂網域**（`r2.dev` 網址有速率限制，官方不建議正式使用）；`Cache-Control: public, max-age=31536000, immutable`。
- 上線前必備：檢舉、肖像同意、著作權通知取下流程（律師確認）、R2 照片的另一份同步備份。

## 替代方案與取捨

| 方案 | 優點 | 缺點 | 結論 |
|---|---|---|---|
| P1 就做靜態快照 | 一開始就防爬蟲 | P1 資料量小，管線與同步是過度設計 | 延到觸發條件 |
| 所有讀取包 Edge Function | 可加邏輯 | 每月 50 萬次額度、延遲加倍、GET 一樣擋不了 | 不採用 |
| 照片從 P1 就放 R2 | 流量免費 | P1 只有管理員少量上傳，多一套簽名服務不划算 | 延到 P4 |
| 伺服器端縮圖 | 客戶端簡單 | 免費方案沒有；Edge Function 2 秒 CPU 不夠 | 不採用 |
| **P1 直連＋門檻後快照；照片 P1 存 Supabase、P4 改 R2（本決策）** | 先簡單、留好升級路線 | 之後要做一次搬遷 | **採用** |

## 後果

**好處**：P1 開發量最小；觸發條件明確，不靠感覺升級；照片在壓縮、隱私、授權上一開始就合規。

**代價**：
- 改快照時要寫 `publish-snapshot` workflow、`SnapshotVenueRepository`、manifest 比對。
- 快照資料最多延遲 6 小時（管理員可手動發佈）。
- P4 要把既有 Supabase Storage 照片搬到 R2（照片量小，可接受）。

## 何時重新評估

- 觸發條件任一達成 → 啟動快照實作。
- 已升級 Supabase Pro 且流量充足時，可評估延後快照。
- P4 開放使用者照片前 → 啟動 R2 方案。
- Cloudflare 或 Supabase 的免費條款改變時。

## 修訂紀錄

- 2026-11-30：事實更正（不改決策）——補上輸入上限與計數視圖；照片路徑佈局、`sha256` 唯一範圍、photos-public 讀取條件與 `/object/public` 不經 RLS 的注意事項。
