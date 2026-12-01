#!/usr/bin/env bash
# 部署後健康檢查（唯讀）：核對正式資料庫的種子資料、權限設定，並跑 Supabase 的安全檢查。
#
# 為什麼：migration 是在本機 PostGIS（模擬 Supabase）測過的，正式環境的預設權限、擴充套件位置可能不同。
# ROADMAP「連接 Supabase 專案」的驗收（縣市 22、鄉鎮市區 368、RLS、private schema、Security Advisor）
# 要在正式資料庫上實際確認，不靠創辦人在手機上逐頁翻 Dashboard。
# 只用唯讀指令（db query --read-only、db advisors），不會改到資料庫。
#
# 用法：bash scripts/supabase/verify-remote.sh <連線檔>（連線檔由 pooler-db-url.sh 產生）
# 結束碼：0＝全部通過，或資料庫還沒部署（安靜略過）；1＝有項目不符（印 ::error 寫明下一步）。
# 自我測試：bash scripts/supabase/deploy-scripts.test.sh
set -uo pipefail

url_file="${1:?用法：verify-remote.sh <連線檔>}"
if [ ! -s "$url_file" ]; then
  echo "::error title=沒有資料庫連線::找不到連線設定，請確認前面「準備資料庫連線」那一步有成功。"
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
url="$(cat "$url_file")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
ask_claude="請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼）。"

# --agent no、--output-format json：固定輸出成純 JSON（不加給 AI 看的包裝），標準錯誤另外存
query() { # query <輸出檔> <db query 的參數…>
  local out="$1"
  shift
  if ! supabase db query --remote="$url" --read-only --agent no --output-format json "$@" >"$out" 2>"$tmp/err"; then
    cat "$tmp/err"
    echo "::error title=健康檢查查詢失敗::唯讀查詢沒有成功，資料庫沒有被改動。$ask_claude"
    exit 1
  fi
}

query "$tmp/deployed.json" "select to_regclass('public.counties') is not null as deployed"
if [ "$(jq -r '.[0].deployed' "$tmp/deployed.json")" != "true" ]; then
  echo "::notice title=還沒部署，略過健康檢查::正式資料庫還沒有資料表；正式套用（apply）後會自動檢查。"
  exit 0
fi

query "$tmp/rows.json" -f "$here/verify-remote.sql"
v() { jq -r ".[0].$1 | if type == \"string\" then tonumber else . end" "$tmp/rows.json"; }
problems=0
bad() { # bad <標題> <說明>
  echo "::error title=$1::$2"
  problems=$((problems + 1))
}

counties="$(v counties)" districts="$(v districts)" taichung="$(v taichung)" boundaries="$(v boundaries)"
if [ "$counties" = 22 ] && [ "$districts" = 368 ] && [ "$taichung" = 29 ] && [ "$boundaries" = $((counties + districts)) ]; then
  echo "✓ 行政區：縣市 $counties、鄉鎮市區 $districts（臺中市 $taichung 區）、行政區界 $boundaries 筆"
else
  bad "行政區數量不對" "縣市 $counties（應為 22）、鄉鎮市區 $districts（應為 368）、臺中市 $taichung（應為 29）、行政區界 $boundaries（應為縣市＋鄉鎮）。種子 01 可能沒有完整載入。$ask_claude"
fi

fresh="$(v freshness_policies)" goods="$(v goods_categories)" fields="$(v field_whitelist)"
if [ "$fresh" -gt 0 ] && [ "$goods" -gt 0 ] && [ "$fields" -gt 0 ]; then
  echo "✓ 參考資料：新鮮度規則 $fresh、商品分類 $goods、投稿欄位白名單 $fields"
else
  bad "參考資料是空的" "新鮮度規則 $fresh、商品分類 $goods、投稿欄位白名單 $fields，種子 02 可能沒有載入。$ask_claude"
fi

demo="$(v demo_venues)"
if [ "$demo" = 0 ]; then
  echo "✓ 沒有示意資料"
else
  bad "正式資料庫有示意資料" "找到 $demo 筆示意場地（is_demo）。示意資料不得出現在正式環境：先不要對外分享 App，$ask_claude"
fi

no_rls="$(v tables_without_rls)"
if [ "$no_rls" = 0 ]; then
  echo "✓ public 的資料表全部開啟列層級權限（RLS）"
else
  bad "有資料表沒開 RLS" "public 有 $no_rls 張表沒開 RLS，等於整張表公開。$ask_claude"
fi

if [ "$(v anon_private)" = false ] && [ "$(v authenticated_private)" = false ]; then
  echo "✓ 匿名與一般登入者都讀不到 private schema"
else
  bad "private schema 對外開放了" "anon 或 authenticated 對 private schema 有使用權限。$ask_claude"
fi

# Supabase 安全檢查：與 Dashboard 的 Security Advisor 同一套規則（CLI 直接用 SQL 檢查，不需要存取權杖）。
# ROADMAP 驗收要求 RLS 未開、security definer view（兩者是 ERROR）、search_path 可變（WARN）都是 0，
# 所以這三類與任何 ERROR 會讓檢查失敗；其他 WARN 只提醒，不擋。
if ! supabase db advisors --remote="$url" --type security --level warn --agent no --output-format json >"$tmp/adv.json" 2>"$tmp/err"; then
  cat "$tmp/err"
  echo "::error title=安全檢查沒有跑完::Supabase 安全檢查執行失敗，資料庫沒有被改動。$ask_claude"
  exit 1
fi
blocking="$(jq -r '.results[] | select(.level == "ERROR" or .name == "function_search_path_mutable") | "\(.level) \(.name)：\(.detail)"' "$tmp/adv.json")"
# 用 jq 合併（paste -d 會把多位元組的「、」拆壞）
others="$(jq -r '[.results[] | select(.level != "ERROR" and .name != "function_search_path_mutable") | .name] | group_by(.) | map("\(.[0]) × \(length)") | join("、")' "$tmp/adv.json")"
if [ -n "$blocking" ]; then
  printf '%s\n' "$blocking"
  bad "Supabase 安全檢查有要處理的問題" "共 $(printf '%s\n' "$blocking" | wc -l) 項（明細見上方紀錄）。$ask_claude"
else
  echo "✓ Supabase 安全檢查：RLS、security definer view、search_path 都沒有問題"
fi
if [ -n "$others" ]; then
  echo "::warning title=Supabase 安全檢查的提醒::$others（不擋部署，Claude 之後會逐項確認）"
fi

if [ "$problems" -gt 0 ]; then
  echo "健康檢查：$problems 項不符"
  exit 1
fi
echo "健康檢查：全部通過"
