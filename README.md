# Ya4

Expo（React Native）＋ Supabase 專案。說明文件在 [`docs/`](docs/)，開發規則在 [`CLAUDE.md`](CLAUDE.md)。

## 開發
```bash
npm install
cp .env.example .env   # 留空＝使用內建示意資料
npm start              # iPhone 用 Expo Go 掃 QR code
npm run check          # 型別檢查＋單元測試
npm run db:test        # 資料庫測試（需本機 PostgreSQL＋PostGIS）
```

## 資料來源與授權
- 行政區界：內政部國土測繪中心「鄉鎮市區界線(TWD97經緯度)」，[政府資料開放授權條款第1版](https://data.gov.tw/license)；經 [taiwan-atlas](https://github.com/dkaoster/taiwan-atlas)（MIT）轉製。
- App 內場地與費用資料目前皆為示意資料（非真實）。

## 安全
不得提交 `.env`、任何 secret／service_role key 或資料庫密碼；CI 會擋下疑似金鑰。
