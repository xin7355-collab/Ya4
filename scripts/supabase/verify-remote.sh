#!/usr/bin/env bash
# 部署後健康檢查（唯讀）：核對正式資料庫的種子資料、權限設定、工作人員的兩步驟驗證，並跑 Supabase 的安全檢查。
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

# 只報數字、不算對錯（0 個場地是資料還沒建，不是壞掉）。草稿只有管理模式看得到，公開的 App 不顯示
pub="$(v published_venues)" draft="$(v draft_venues)" closed="$(v closed_venues)"
echo "・正式場地（不含示意資料與已刪除）：公開 $pub 個、草稿 $draft 個、暫停營業或已歇業 $closed 個"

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

# 工作人員帳號（verify-remote-staff.sql，只回傳人數）：ADR-0004 規定管理員與審核員都要完成兩步驟驗證。
# 沒完成的人沒有任何管理權限（不是安全漏洞），所以只亮黃燈、不算「不符」；讀不到時也只提醒，
# 因為 auth schema 的權限由 Supabase 平台管理，不該讓它拖垮整個健康檢查。
admins='' moderators='' staff='' with_totp=''
if supabase db query --remote="$url" --read-only --agent no --output-format json -f "$here/verify-remote-staff.sql" \
  >"$tmp/staff.json" 2>"$tmp/err"; then
  sv() { jq -r ".[0].$1 | if type == \"string\" then tonumber else . end" "$tmp/staff.json" 2>/dev/null; }
  admins="$(sv admins)" moderators="$(sv moderators)" staff="$(sv staff)" with_totp="$(sv staff_with_totp)"
else
  cat "$tmp/err"
fi
is_count() { [[ "$1" =~ ^[0-9]+$ ]]; }
if ! { is_count "$admins" && is_count "$moderators" && is_count "$staff" && is_count "$with_totp"; }; then
  echo "::warning title=沒辦法讀取工作人員帳號狀態::這一段的唯讀查詢沒有拿到預期的結果，其他檢查不受影響。$ask_claude"
elif [ "$staff" -eq 0 ]; then
  echo "::notice title=還沒有工作人員帳號::正式資料庫還沒有管理員，照 docs/DEVELOPMENT.md §9.2 指定第一位管理員。"
elif [ "$with_totp" -ge "$staff" ]; then
  echo "✓ 工作人員：管理員 $admins 位、審核員 $moderators 位，全部完成兩步驟驗證"
else
  echo "::warning title=有工作人員還沒完成兩步驟驗證::$((staff - with_totp)) 位（共 $staff 位）還沒完成，完成前沒有任何管理權限。請用該帳號在 iPhone 的 App 點「我的」→「管理員登入」，照畫面設定。"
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
