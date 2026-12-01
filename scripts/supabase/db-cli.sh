#!/usr/bin/env bash
# 用 pooler-db-url.sh 準備好的連線執行 Supabase CLI 資料庫指令（部署與備份共用）。
# 失敗時把常見錯誤翻成「下一步該做什麼」，不讓創辦人對著英文錯誤猜；結束碼與 CLI 相同。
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

reset_url='https://supabase.com/dashboard/project/_/database/settings'
connect_url='https://supabase.com/dashboard/project/_?showConnect=true&method=session'
if grep -qE '28P01|password authentication failed' "$log"; then
  echo "::error title=資料庫密碼不對::Supabase 拒絕了 SUPABASE_DB_PASSWORD。請打開 $reset_url 重設資料庫密碼，複製新密碼更新到 GitHub Secrets（不要多貼空白），等 1～2 分鐘再重跑。"
elif grep -qi 'tenant or user not found' "$log"; then
  echo "::error title=連線字串對不到專案::連線池找不到這個專案。請打開 $connect_url 重新複製 Session pooler 連線字串；專案如果剛建立，等 5～10 分鐘再試。"
elif grep -qi 'migration versions not found' "$log"; then
  echo "::error title=遠端資料庫和 repo 對不起來::遠端有 repo 裡沒有的 migration 紀錄，可能連到別的專案，或有人直接改過資料庫。先不要套用，把這次的紀錄給 Claude 看。"
elif grep -qiE 'timeout|timed out|connection refused|connection reset|no such host|network is unreachable' "$log"; then
  echo "::error title=連不上資料庫::可能是網路暫時不通，或密碼錯太多次被 Supabase 暫時封鎖。請過 30 分鐘再重跑；連續失敗就把紀錄給 Claude 看。"
else
  echo "::error title=Supabase CLI 執行失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼）。"
fi
exit "$code"
