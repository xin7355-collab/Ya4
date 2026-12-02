#!/usr/bin/env bash
# 指定第一位管理員：把 Supabase 後台唯一的那個帳號設成管理員（整個專案只需要做一次）。
#
# 為什麼要這支：角色只能用 SQL 寫進 private.user_roles（ADR-0004，App 裡沒有提權入口）。創辦人沒有電腦，
# 也不該在手機上手打 SQL，所以做成 Supabase Deploy 的一個模式，按一次就好。
# 安全設計：
# - 不輸入、不印 Email 或使用者 ID（公開 repo 的 Actions 輸入與紀錄人人看得到）。改用「資料庫裡剛好一個、
#   Email 已驗證的帳號，而且還沒有管理員」來認人；判斷與寫入在同一個交易，並先取 advisory lock
#   （grant-first-admin.sql）。
# - 先確認 Supabase 已關閉公開註冊：開著的話任何人都能自己註冊，「剛好一個帳號」就不可靠。
#   用 Auth 的公開設定端點（/auth/v1/settings）檢查，只需要公開金鑰；金鑰放 HTTP 標頭、經標準輸入交給 curl，
#   不出現在網址或指令參數。讀不到設定時只提醒（主要防線是「剛好一個帳號」），確定開著才擋。
# - 成功後只印帳號的建立時間（台灣時間），讓創辦人核對是不是自己剛建立的那個。
#
# 用法：[SUPABASE_PUBLIC_KEY=<Publishable key>] bash scripts/supabase/grant-first-admin.sh <連線檔>
#   連線檔由 pooler-db-url.sh 產生
# 結束碼：0＝已指定，或本來就有管理員（不重複指定）；1＝條件不符或失敗（::error 寫明下一步）
# 自我測試：bash scripts/supabase/deploy-scripts.test.sh（流程與訊息）、npm run db:test（SQL 條件）
set -uo pipefail

url_file="${1:?用法：grant-first-admin.sh <連線檔>}"
if [ ! -s "$url_file" ]; then
  echo "::error title=沒有資料庫連線::找不到連線設定，請確認前面「準備資料庫連線」那一步有成功。"
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
url="$(cat "$url_file")"
key="${SUPABASE_PUBLIC_KEY:-}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
users_page='https://supabase.com/dashboard/project/_/auth/users'
signup_page='https://supabase.com/dashboard/project/_/auth/providers'
ask_claude='請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼與帳號資料）。'

# ---- 1. 公開註冊必須是關閉的 ----
ref="$(printf '%s' "$url" | sed -nE 's#^postgresql://postgres\.([a-z]{20}):.*#\1#p')"
manual_check="請自己打開 $signup_page，確認「Allow new users to sign up」是關閉的。"
signup_off=unknown
if [ -z "$key" ]; then
  echo "::warning title=沒辦法自動確認公開註冊已關閉::還沒設定 GitHub Secret EXPO_PUBLIC_SUPABASE_ANON_KEY（Publishable key）。$manual_check"
elif [ -z "$ref" ] || [[ ! "$key" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "::warning title=沒辦法自動確認公開註冊已關閉::專案代碼或公開金鑰的格式看不懂。$manual_check"
else
  if printf 'header = "apikey: %s"\n' "$key" |
    curl -fsS --max-time 15 --retry 3 --retry-delay 2 -K - "https://$ref.supabase.co/auth/v1/settings" \
      >"$tmp/settings.json" 2>"$tmp/curl.err"; then
    signup_off="$(jq -r 'if type == "object" and (.disable_signup | type) == "boolean" then .disable_signup else "unknown" end' \
      "$tmp/settings.json" 2>/dev/null || echo unknown)"
  fi
  case "$signup_off" in
    true) echo "✓ Supabase 已關閉公開註冊（只有後台能建立帳號）" ;;
    false)
      echo "::error title=還開著公開註冊::任何人都能自己註冊帳號，「剛好一個帳號」就不能用來認人，這次沒有改動資料庫。請打開 $signup_page，把「Allow new users to sign up」關掉並按 Save，再重跑一次。"
      exit 1
      ;;
    *) echo "::warning title=沒辦法自動確認公開註冊已關閉::讀不到 Supabase 的登入設定（可能是網路暫時不通，或公開金鑰不對）。$manual_check" ;;
  esac
fi

# ---- 2. 指定（grant-first-admin.sql 在同一個交易內檢查條件並寫入；條件不符時什麼都不寫） ----
already=''
supabase db query --remote="$url" --yes --agent no -f "$here/grant-first-admin.sql" >"$tmp/grant.log" 2>&1
code=$?
if [ "$code" -ne 0 ]; then
  reason="$(grep -oE 'VL_[A-Z_]+(:[0-9]+)?' "$tmp/grant.log" | head -n 1)"
  case "$reason" in
    VL_ALREADY_HAS_ADMIN) already=1 ;;
    VL_NO_USERS)
      echo "::error title=還沒有任何帳號::請先打開 $users_page，按「Add user」→「Create new user」，填你的 Email 和密碼（密碼存進 iPhone 的「密碼」App），勾選「Auto Confirm User」後建立，再重跑一次。"
      exit 1
      ;;
    VL_TOO_MANY_USERS:*)
      echo "::error title=有 ${reason#*:} 個帳號，無法判斷要指定誰::為了安全，這個流程只在資料庫裡剛好一個帳號時動作，這次沒有改動。請打開 $users_page 看看：有不認得的帳號，就先確認公開註冊已關閉、再刪掉不認得的帳號後重跑；如果都是你的或不確定，$ask_claude"
      exit 1
      ;;
    VL_USER_NOT_CONFIRMED)
      echo "::error title=帳號的 Email 還沒驗證::請到收件匣點 Supabase 寄來的確認信；沒收到的話，到 $users_page 刪掉這個帳號，重新「Add user」並勾選「Auto Confirm User」，再重跑一次。"
      exit 1
      ;;
    VL_NOT_DEPLOYED)
      echo "::error title=資料庫還沒部署::請先用 mode = apply 正式套用一次，再執行這個模式。"
      exit 1
      ;;
    *)
      cat "$tmp/grant.log"
      bash "$here/explain-cli-error.sh" "$tmp/grant.log"
      exit "$code"
      ;;
  esac
fi

# ---- 3. 核對結果（唯讀）：只看管理員人數與帳號建立時間（台灣時間），不讀 Email 或 ID ----
summary_sql="select pg_catalog.count(*) as admins,
  pg_catalog.to_char(pg_catalog.min(u.created_at) at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') as created_tw
from private.user_roles r join auth.users u on u.id = r.user_id where r.role = 'admin'"
admins='' created=''
if supabase db query --remote="$url" --read-only --agent no --output-format json "$summary_sql" \
  >"$tmp/summary.json" 2>"$tmp/summary.err"; then
  admins="$(jq -r '.[0].admins | if type == "string" then tonumber else . end' "$tmp/summary.json" 2>/dev/null)"
  created="$(jq -r '.[0].created_tw // empty' "$tmp/summary.json" 2>/dev/null)"
else
  cat "$tmp/summary.err"
fi

if [ -n "$already" ]; then
  echo "::notice title=已經有管理員了::資料庫裡已經有${admins:+ $admins 位}管理員，這次沒有改動。要新增工作人員請找 Claude。"
  exit 0
fi
if [ "$admins" != 1 ] || [ -z "$created" ]; then
  echo "✓ 已指定第一位管理員"
  echo "::warning title=沒辦法核對結果::指定已完成，但核對用的唯讀查詢沒有拿到預期的結果。$ask_claude"
  exit 0
fi
echo "✓ 已指定第一位管理員（帳號建立於 $created，台灣時間）"
echo "::notice title=已指定第一位管理員::帳號建立於 $created（台灣時間）。如果這不是你剛才在 Supabase 建立帳號的時間，請立刻告訴 Claude。之後用這個帳號登入 App 的管理員模式，第一次會帶你設定兩步驟驗證。"
