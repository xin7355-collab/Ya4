#!/usr/bin/env bash
# 把 Supabase CLI 的常見連線錯誤翻成「下一步該做什麼」（db-cli.sh 與 grant-first-admin.sh 共用），
# 不讓創辦人對著英文錯誤猜。
#
# 用法：bash scripts/supabase/explain-cli-error.sh <CLI 輸出的紀錄檔>
#   只印一行 ::error（標題＋下一步），結束碼一律 0；呼叫端自己決定要用哪個結束碼離開。
# 自我測試：bash scripts/supabase/deploy-scripts.test.sh
set -uo pipefail

log="${1:?用法：explain-cli-error.sh <紀錄檔>}"
reset_url='https://supabase.com/dashboard/project/_/database/settings'
connect_url='https://supabase.com/dashboard/project/_?showConnect=true&method=session'

if grep -qE '28P01|password authentication failed' "$log"; then
  echo "::error title=資料庫密碼不對::Supabase 拒絕了 SUPABASE_DB_PASSWORD。請打開 $reset_url 重設資料庫密碼，複製新密碼更新到 GitHub Secrets（不要多貼空白），等 1～2 分鐘再重跑。"
elif grep -qi 'tenant or user not found' "$log"; then
  echo "::error title=連線字串對不到專案::連線池找不到這個專案。請打開 $connect_url 重新複製 Session pooler 連線字串；專案如果剛建立，等 5～10 分鐘再試。"
elif grep -qi 'migration versions not found' "$log"; then
  echo "::error title=遠端資料庫和 repo 對不起來::遠端有 repo 裡沒有的 migration 紀錄，可能連到別的專案，或有人直接改過資料庫。先不要套用，把這次的紀錄給 Claude 看。"
# CLI 3.x 改用 Node.js，連線錯誤印的是 ECONNREFUSED 這類代碼（本機實測），舊版印英文句子；兩種都要認得
elif grep -qiE 'timeout|timed out|connection refused|connection reset|no such host|network is unreachable|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN' "$log"; then
  echo "::error title=連不上資料庫::可能是網路暫時不通，或密碼錯太多次被 Supabase 暫時封鎖。請過 30 分鐘再重跑；連續失敗就把紀錄給 Claude 看。"
else
  echo "::error title=Supabase CLI 執行失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼）。"
fi
