# 攤販人生 Vendor Life Taiwan

> 找攤位、比攤費、追招商——給台灣攤販的擺攤情報 App。
> 目前階段：**Phase 0 完成（架構審查＋規格＋專案骨架）**，尚未連接正式資料庫，App 內為「示意資料」。

## 先讀這三份
1. [docs/ARCHITECTURE_REVIEW.md](docs/ARCHITECTURE_REVIEW.md)：原始企劃的 CTO 審查（哪裡有問題、改成什麼）
2. [docs/APP_SPEC.md](docs/APP_SPEC.md)：產品規格（逐頁功能與驗收條件）
3. [docs/ROADMAP.md](docs/ROADMAP.md)：開發階段與待辦清單

其他：[資料庫](docs/DATABASE.md)｜[設計系統](docs/DESIGN.md)｜[開發規範](docs/DEVELOPMENT.md)｜[架構決策 ADR](docs/adr/README.md)｜[給 Claude Code 的規則](CLAUDE.md)

## 技術一覽
| 層 | 技術 |
|---|---|
| App | Expo SDK 58、React Native 0.88、TypeScript、Expo Router（路由在 `src/app/`） |
| 地圖 | 全台／縣市／鄉鎮：react-native-svg 插畫風選區（內政部圖資預先轉檔，離線、免 API key）；場地點位：react-native-maps（iOS Apple 地圖，免 key） |
| 資料 | Supabase（Postgres + PostGIS + Auth + Storage）、TanStack Query、Zustand |
| 品質 | GitHub Actions CI：型別檢查、Jest、PostGIS 上跑全部 migration＋RLS 測試、金鑰外洩檢查 |

## 只有 iPhone 也能看成果
| 方式 | 需要 | 說明 |
|---|---|---|
| Web 預覽（推薦先用） | Cloudflare 帳號（免費） | Cloudflare Pages 連接本 repo，Build command `npx expo export --platform web`、輸出資料夾 `dist`；完成後用 iPhone Safari 開網址。沒有 404.html 時 Cloudflare 會自動當成單頁應用處理路由。 |
| Expo Go | 一台能跑 `npm start` 的電腦 | iPhone 安裝 App Store 的 Expo Go，掃描終端機 QR code。注意：Expo Go 只支援最新 SDK。 |
| TestFlight | Apple Developer（US$99／年）＋ EAS Build | 正式給攤販試用時再申請。 |

## 開發者快速開始
```bash
npm install
cp .env.example .env        # 留空＝使用示意資料；填入 Supabase URL 與 anon key＝連正式資料
npm start                   # Expo Go 掃 QR code
npm run typecheck && npm test
npm run db:test             # 需要本機 PostgreSQL 16 + PostGIS（CI 會自動跑）
```

## 資料來源與授權
- 行政區界：內政部國土測繪中心「直轄市、縣市界線」「鄉鎮市區界線(TWD97經緯度)」，[政府資料開放授權條款第1版](https://data.gov.tw/license)；經 [taiwan-atlas](https://github.com/dkaoster/taiwan-atlas)（MIT）轉製。
- App 內場地、攤位費等資料目前皆為**示意資料（非真實）**，請勿引用。

## 安全提醒
- 本 repo 目前是**公開**的：絕對不要提交 `.env`、service_role / secret key、資料庫密碼。CI 會擋下疑似金鑰。
- 建議改為私有 repo（GitHub 私有 repo 免費），理由見架構審查第七節。
