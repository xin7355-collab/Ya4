# AGENTS.md

本專案的 AI 開發規則統一寫在 [CLAUDE.md](./CLAUDE.md)，所有 AI 代理（Claude Code、其他工具）都必須先閱讀並遵守。

重點摘要：
- Expo SDK 58、路由在 `src/app/`；Expo API 以 `node_modules` 型別或官方對應版本文件為準，不要相信記憶。
- 新增套件用 `npx expo install`；不得手動建立 `ios/`、`android/`。
- 完成工作前必須通過 `npm run typecheck`、`npm test`；動到 `supabase/` 需通過 `npm run db:test`。
- 任何 secret（service_role、sb_secret_、資料庫密碼）不得進入程式碼或 repo。
