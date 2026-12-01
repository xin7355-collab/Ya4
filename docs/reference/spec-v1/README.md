# 創辦人規格書 V1.0 原文（2026-11-30）

> **僅供追溯，已被 `docs/` 現行文件與 ADR 取代，不得依此實作；差異見 [../../SPEC_V1_RECONCILIATION.md](../../SPEC_V1_RECONCILIATION.md)。**
>
> 要實作任何功能，請讀現行文件：[APP_SPEC](../../APP_SPEC.md)、[DATABASE](../../DATABASE.md)、[DESIGN](../../DESIGN.md)、[DEVELOPMENT](../../DEVELOPMENT.md)、[ROADMAP](../../ROADMAP.md)、[adr/](../../adr/README.md)。兩邊寫法不同時，以現行文件與 ADR 為準（[CLAUDE.md](../../../CLAUDE.md) 開頭）。

## 這個資料夾放什麼

創辦人在 2026-11-30 提供的 V1.0 規格書壓縮檔裡有 6 個檔案，下面是原封不動的複本（內容逐位元相同，用 SHA-256 核對過）。創辦人在訊息中另外補充的內容（30 頁路由清單、欄位清單、工具清單、Phase 0／1 檢查表、10 階段計畫）不在檔案裡，整理在 [SPEC_V1_RECONCILIATION.md](../../SPEC_V1_RECONCILIATION.md)。

| 本資料夾檔名 | 原始檔名 | SHA-256（前 16 碼） |
|---|---|---|
| [APP_SPEC.md](./APP_SPEC.md) | `APP_SPEC.md` | `345852af4722a831` |
| [CLAUDE.v1.md](./CLAUDE.v1.md) | `CLAUDE.md` | `9df543f14461901c` |
| [DATABASE.md](./DATABASE.md) | `DATABASE.md` | `eb74f520c1f8cdb8` |
| [DESIGN.md](./DESIGN.md) | `DESIGN.md` | `aeee8efbd0d9185e` |
| [DEVELOPMENT.md](./DEVELOPMENT.md) | `DEVELOPMENT.md` | `4bae2a54f0360bc3` |
| [ROADMAP.md](./ROADMAP.md) | `ROADMAP.md` | `70c712551ecce621` |

**為什麼 `CLAUDE.md` 改名成 `CLAUDE.v1.md`**：Claude Code 進到子資料夾工作時，會把該資料夾裡名叫 `CLAUDE.md` 的檔案當成專案規則自動載入。V1.0 的守則已被根目錄 [CLAUDE.md](../../../CLAUDE.md) 取代，留原檔名會讓舊規則混進來，所以只改檔名，內容一字未動。

## 規則

- **不要修改**這裡的檔案：它們是歷史原文。要改規格，改 `docs/` 的現行文件或新增 ADR。
- 這裡的檔案內部連結（例：`docs/APP_SPEC.md`）指的是 V1.0 當時的檔案，不是現行文件。
- 新版規格書進來時，另開 `docs/reference/spec-v2/`，不要覆蓋本資料夾。
