# 架構決策紀錄（ADR）索引

ADR（Architecture Decision Record）記錄「為什麼這樣做」。每份只講一個決策：背景、決定、放棄了哪些方案、代價，以及何時該重新檢討。
為什麼要改原企劃，見 [ARCHITECTURE_REVIEW.md](../ARCHITECTURE_REVIEW.md)；規則摘要見 [CLAUDE.md](../../CLAUDE.md)。

## 目前的決策

| 編號 | 主題 | 狀態 | 一句話 |
|---|---|---|---|
| [0001](./0001-map-stack.md) | 地圖分層 | 已採用 | 全台／縣市／鄉鎮用 SVG 選區，場地點位用 Apple 地圖（react-native-maps），全部 Expo Go 可測、iOS 零 key |
| [0002](./0002-backend-supabase.md) | 後端 Supabase | 已採用 | Postgres＋PostGIS＋Auth＋Storage（東京區）；空間查詢只走 RPC；自建加密備份與外部保活 |
| [0003](./0003-admin-in-app.md) | 管理後台 | 已採用 | P1＝App 內管理模式＋Supabase Dashboard（MFA）；不放 GitHub Pages；CSV 每批 200 列 |
| [0004](./0004-auth-and-roles.md) | 帳號與角色 | 已採用 | P1 一般使用者免帳號；角色在 private schema、所有工作人員（admin 與 moderator）都要 MFA；P1b 加 Sign in with Apple 與刪帳號 |
| [0005](./0005-data-model-core.md) | 核心資料模型 | 已採用 | 官方行政區代碼、場地與時段分開、攤位費方案＋組成、新鮮度由視圖算、投稿 patch＋版本 |
| [0006](./0006-offline-cache-and-request-control.md) | 本機快取與請求控制 | 已採用 | expo-sqlite（WAL）持久化白名單查詢；請求併發 2；debounce；座標四捨五入 |
| [0007](./0007-read-scaling-and-photos.md) | 讀取擴充與照片 | 已採用 | P1 直連 Supabase，達門檻改靜態快照；照片 P1 管理員上傳 Supabase，P4 改 R2 |

## 決策之間的關係

- 地圖（0001）的 L4 點位查詢用 0002 的 RPC，請求節流在 0006。
- 權限（0004）是 0003 管理模式與 0005 投稿流程的基礎。
- 快取（0006）與讀取擴充（0007）共同處理免費方案流量限制（0002）。

## 狀態說明

| 狀態 | 意思 |
|---|---|
| 提議中 | 還在討論，不能照做 |
| 已採用 | 現行規則，程式必須遵守 |
| 已取代 | 被新的 ADR 取代（標明是哪一份） |
| 已棄用 | 不再適用，也沒有替代 |

## 怎麼新增或修改

1. 已採用的 ADR **不改決策內容**，只能更新「狀態」。要改決策就新增一份，並在舊的那份把狀態改成「已取代（由 ADR-00XX 取代）」。
   - 例外：**事實更正**（過時的現況描述、與已上線程式不符的細節、錯字、連結）可以直接改，但要在該 ADR 文末「修訂紀錄」寫日期與改了什麼；不得藉此改變決策方向。
2. 檔名：`NNNN-英文短名.md`（四位數流水號）。
3. 內容用以下範本，繁體中文、精簡：

```markdown
# ADR-NNNN：標題

- 狀態：提議中
- 日期：YYYY-MM-DD
- 相關：（連結）

## 背景
## 決策
## 替代方案與取捨
## 後果
## 何時重新評估
```

4. 需要新增 ADR 的情況（[CLAUDE.md](../../CLAUDE.md) §2、§9）：換技術棧、加入需要 development build 的套件、改資料庫結構原則、改權限模型、改變免費方案的因應策略。
5. 新增後更新本索引，並檢查 [ROADMAP.md](../ROADMAP.md) 是否需要調整。
6. 數字或外部條款沒查證過的，一律標「待確認」。
