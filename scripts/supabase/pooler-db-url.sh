#!/usr/bin/env bash
# 把 Supabase「Session pooler」連線字串整理成 Supabase CLI 的 --remote=<連線字串>（部署與備份共用）。
#
# 為什麼需要（決策見 docs/adr/0011-ci-deploy-without-access-token.md）：
# - GitHub runner 只有 IPv4；新專案的直連位址 db.<代碼>.supabase.co 只有 IPv6，一定要走 Session pooler。
# - 創辦人用手機從 Connect 視窗複製，字串會帶 [YOUR-PASSWORD] 之類的佔位字，也可能選成 Transaction pooler（6543）。
#   在手機上手改長字串很容易改壞，所以這裡自動處理，貼上前不必改。
# - 密碼只認 SUPABASE_DB_PASSWORD 一處：換密碼只要改一個 Secret；字串裡原本的密碼（可能是舊的）一律丟掉。
# - 密碼要做百分比編碼，含 @ : / # ? 等字元才連得上。編碼後和 Secret 原文不同，GitHub 不會自動遮蔽，
#   所以先用 ::add-mask:: 登記，免得出錯訊息把它印進公開的 Actions 紀錄。
# - 查詢參數（例如 ?sslmode=disable）一律丟掉，避免有人把加密關掉；加密由呼叫端的 PGSSLMODE=require 控制。
#
# 用法：SUPABASE_DB_URL=… SUPABASE_DB_PASSWORD=… [SUPABASE_PROJECT_REF=…] bash scripts/supabase/pooler-db-url.sh <輸出檔>
#   成功：完整連線字串寫進 <輸出檔>（權限 600），畫面只印連線池主機與機房，結束碼 0。
#   失敗：印出 GitHub ::error（寫明下一步怎麼做），結束碼 1；不印連線字串、不印密碼。
# 自我測試：bash scripts/supabase/deploy-scripts.test.sh
set -euo pipefail

out="${1:?用法：pooler-db-url.sh <輸出檔>}"
raw="${SUPABASE_DB_URL:-}"
db_secret="${SUPABASE_DB_PASSWORD:-}"
want_ref="${SUPABASE_PROJECT_REF:-}"
connect_url='https://supabase.com/dashboard/project/_?showConnect=true&method=session'
recopy="請打開 $connect_url （或專案頁上方的 Connect），選 Session pooler 按複製，整串貼到 GitHub Secrets 的 SUPABASE_DB_URL（[YOUR-PASSWORD] 不用改）。"

fail() {
  echo "::error title=$1::$2"
  exit 1
}

[ -n "$raw" ] || fail "缺少連線字串" "GitHub Secrets 的 SUPABASE_DB_URL 是空的。$recopy"
[ -n "$db_secret" ] || fail "缺少資料庫密碼" "GitHub Secrets 的 SUPABASE_DB_PASSWORD 是空的。"

case "$raw" in
  postgresql://*) rest="${raw#postgresql://}" ;;
  postgres://*) rest="${raw#postgres://}" ;;
  *) fail "連線字串格式不對" "SUPABASE_DB_URL 應該以 postgresql:// 開頭。$recopy" ;;
esac
[[ "$rest" == *@* ]] || fail "連線字串格式不對" "SUPABASE_DB_URL 裡找不到帳號與主機。$recopy"

# 用「最後一個 @」切開：前面是帳號（可能連著密碼），後面是主機。密碼裡有 @ 也不會切錯。
userinfo="${rest%@*}"
hostpart="${rest##*@}"
user="${userinfo%%:*}"
hostport="${hostpart%%/*}"
hostport="${hostport%%\?*}"
host="${hostport%%:*}"
host="${host,,}"
port=5432
if [[ "$hostport" == *:* ]]; then port="${hostport##*:}"; fi
dbname=postgres
if [[ "$hostpart" == */* ]]; then
  dbname="${hostpart#*/}"
  dbname="${dbname%%\?*}"
  dbname="${dbname%%#*}"
  [ -n "$dbname" ] || dbname=postgres
fi

if [[ "$host" =~ ^db\.[a-z]{20}\.supabase\.co$ ]]; then
  fail "選到直連位址了" "SUPABASE_DB_URL 是 Direct connection（只有 IPv6，GitHub 連不上）。$recopy"
fi
[[ "$host" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)*\.pooler\.supabase\.com$ ]] ||
  fail "連線池主機不對" "SUPABASE_DB_URL 的主機應該以 pooler.supabase.com 結尾。$recopy"

case "$port" in
  5432) ;;
  6543)
    # 共用連線池同一台主機：5432 是 Session 模式、6543 是 Transaction 模式；migration 需要 Session 模式
    echo "::notice title=已改用 Session 模式::你複製的是 Transaction pooler（6543），部署已自動改用同一台主機的 Session 模式（5432），不用重貼。"
    port=5432
    ;;
  *) fail "連接埠不對" "SUPABASE_DB_URL 的連接埠應該是 5432（Session pooler）。$recopy" ;;
esac

[[ "$user" =~ ^postgres\.([a-z]{20})$ ]] ||
  fail "帳號格式不對" "SUPABASE_DB_URL 的帳號應該是 postgres.<專案代碼>（Session pooler 的格式）。$recopy"
ref="${BASH_REMATCH[1]}"
if [ -n "$want_ref" ] && [ "$ref" != "$want_ref" ]; then
  fail "連線字串是另一個專案的" "SUPABASE_DB_URL 裡的專案代碼和 SUPABASE_PROJECT_REF 不同，可能複製到舊專案。請在 Connect 視窗確認是新專案再複製；如果連線字串才是對的，就把 SUPABASE_PROJECT_REF 改成新專案的代碼。"
fi
[[ "$dbname" =~ ^[A-Za-z0-9_]+$ ]] || fail "資料庫名稱不對" "SUPABASE_DB_URL 結尾應該是 /postgres。$recopy"

# 從標準輸入讀密碼（不放在命令列參數），以位元組做百分比編碼：非 UTF-8 或中文也不會出錯
enc="$(printf '%s' "$db_secret" | python3 -I -c 'import sys, urllib.parse; sys.stdout.write(urllib.parse.quote_from_bytes(sys.stdin.buffer.read(), safe=""))')"
# 原文本來就是 Secret，GitHub 會自動遮；只有編碼後不同時才需要另外登記
if [ "$enc" != "$db_secret" ]; then echo "::add-mask::$enc"; fi

region=""
if [[ "$host" =~ ^aws-[0-9]+-([a-z0-9-]+)\.pooler\.supabase\.com$ ]]; then region="${BASH_REMATCH[1]}"; fi
case "$region" in
  ap-northeast-1) where="東京" ;;
  ap-northeast-2) where="首爾" ;;
  ap-southeast-1) where="新加坡" ;;
  ap-southeast-2) where="雪梨" ;;
  ap-south-1) where="孟買" ;;
  "") where="無法從主機名稱判斷" ;;
  *) where="$region" ;;
esac

umask 077
printf 'postgresql://%s:%s@%s:%s/%s' "$user" "$enc" "$host" "$port" "$dbname" >"$out"
chmod 600 "$out"
echo "連線池主機：$host（機房：$where）"
