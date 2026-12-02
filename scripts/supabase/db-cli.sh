#!/usr/bin/env bash
# 用 pooler-db-url.sh 準備好的連線執行 Supabase CLI 資料庫指令（部署與備份共用）。
# 失敗時把常見錯誤翻成「下一步該做什麼」（explain-cli-error.sh），不讓創辦人對著英文錯誤猜；結束碼與 CLI 相同。
#
# 用法：bash scripts/supabase/db-cli.sh <連線檔> <supabase 子指令與參數…>
#   例：bash scripts/supabase/db-cli.sh "$RUNNER_TEMP/db-url" db push --include-seed --dry-run
# 為什麼用檔案傳連線字串：裡面有密碼，不放進 GitHub 的步驟輸出或環境變數清單。
# 自我測試：bash scripts/supabase/deploy-scripts.test.sh
set -uo pipefail

url_file="${1:?用法：db-cli.sh <連線檔> <supabase 子指令與參數…>}"
shift
if [ ! -s "$url_file" ]; then
  echo "::error title=沒有資料庫連線::找不到連線設定，請確認前面「準備資料庫連線」那一步有成功。"
  exit 1
fi

log="$(mktemp)"
trap 'rm -f "$log"' EXIT

supabase "$@" --remote="$(cat "$url_file")" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
[ "$code" -eq 0 ] && exit 0

bash "$(dirname "$0")/explain-cli-error.sh" "$log"
exit "$code"
