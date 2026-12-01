// ESLint 設定（flat config）。
// 照 Expo SDK 58 `expo lint` 的做法：直接沿用官方 eslint-config-expo（範本在
// node_modules/expo/node_modules/@expo/cli/static/template/eslint.config.js），不自己挑規則。
//
// 為什麼要自己列 ignores：`npm run lint` 檢查整個專案（`expo lint .`），不只 expo lint 預設的 src/、app/、components/，
// 這樣 e2e/、scripts/ 與根目錄設定檔也會被檢查。下面這些不是我們手寫的程式，檢查它們只會產生雜訊、拖慢 CI：
//   - 打包輸出（dist、dist-ci、dist-e2e…）與 Playwright 產物（報告、失敗截圖、trace）
//   - assets/maps/：`npm run map:build` 產生的地圖資產（CLAUDE.md：禁止手改，所以也不該為了 lint 去改）
//   - .claude/skills/：從 skl 技能庫安裝的第三方腳本（更新時整包覆蓋）
//   - supabase/：SQL；日後的 Edge Function 跑在 Deno，不適用這份 React Native 規則
//   - expo-env.d.ts：Expo 自動產生、已 gitignore；CI 的乾淨 checkout 不一定有，留著會讓「檢查檔案數」在本機與 CI 不同
//
// 不在這裡關閉任何規則：要讓 lint 變綠請修程式。真的要例外，只能在那一行上方加單行停用指令並寫理由，
// scripts/quality/floor-guard.mjs 會把它計入壓制註解預算（CONSTRAINTS.md 的 suppressions.max，只准變少）；
// 在這個檔新增把規則設成 off／warn 的設定，floor-guard 也會擋（floor.no-lint-off）。
const { defineConfig, globalIgnores } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  globalIgnores([
    'dist/',
    'dist-*/',
    'web-build/',
    'playwright-report/',
    'test-results/',
    'blob-report/',
    'coverage/',
    'assets/maps/',
    '.claude/skills/',
    'supabase/',
    '.expo/',
    'ios/',
    'android/',
    'expo-env.d.ts',
  ]),
  expoConfig,
]);
