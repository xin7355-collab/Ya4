#!/usr/bin/env bash
# 部署腳本（pooler-db-url.sh、db-cli.sh、explain-cli-error.sh、verify-remote.sh、grant-first-admin.sh）的離線自我測試：
# 不連網路、不需要 Supabase、不需要真的 CLI（用假的 supabase／curl 指令餵各種結果）。
# 執行：bash scripts/supabase/deploy-scripts.test.sh（CI 的 app job 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0

check() { # check <說明> <條件成立時為 0 的指令…>
  local name="$1"
  shift
  if "$@"; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    echo "✗ $name"
    sed 's/^/    | /' "$tmp/stdout" 2>/dev/null
  fi
}
has() { grep -qF -- "$1" "$tmp/stdout"; }
lacks() { ! grep -qF -- "$1" "$tmp/stdout"; }
file_is() { [ "$(cat "$tmp/url" 2>/dev/null)" = "$1" ]; }

REF=abcdefghijklmnopqrst
HOST=aws-1-ap-northeast-1.pooler.supabase.com
SIMPLE=abc123

# url <SUPABASE_DB_URL> <SUPABASE_DB_PASSWORD> [SUPABASE_PROJECT_REF] → 結束碼存在 $code
url() {
  rm -f "$tmp/url"
  SUPABASE_DB_URL="$1" SUPABASE_DB_PASSWORD="$2" SUPABASE_PROJECT_REF="${3:-}" \
    bash "$here/pooler-db-url.sh" "$tmp/url" >"$tmp/stdout" 2>&1
  code=$?
}

# ---- pooler-db-url.sh：成功的情況 ----
url "postgresql://postgres.$REF:[YOUR-PASSWORD]@$HOST:5432/postgres" "$SIMPLE"
check "佔位字串：成功" [ "$code" -eq 0 ]
check "佔位字串：密碼換成 Secret" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"
check "佔位字串：印出機房" has "機房：東京"
check "佔位字串：密碼沒特殊字元就不必另外遮蔽" lacks "::add-mask::"
check "連線檔權限 600" [ "$(stat -c %a "$tmp/url")" = "600" ]

NASTY='P@ss:w/rd#?% 中'
NASTY_ENC='P%40ss%3Aw%2Frd%23%3F%25%20%E4%B8%AD'
url "postgresql://postgres.$REF:[YOUR-PASSWORD]@$HOST:5432/postgres" "$NASTY"
check "特殊字元密碼：成功" [ "$code" -eq 0 ]
check "特殊字元密碼：百分比編碼" file_is "postgresql://postgres.$REF:$NASTY_ENC@$HOST:5432/postgres"
check "特殊字元密碼：編碼後的值登記遮蔽" has "::add-mask::$NASTY_ENC"
check "特殊字元密碼：原文不出現在畫面" lacks "$NASTY"

url "postgresql://postgres.$REF:old@pw@$HOST:5432/postgres" "$SIMPLE"
check "字串內含舊密碼（含 @）：改用 Secret" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"

url "postgresql://postgres.$REF:[YOUR-PASSWORD]@$HOST:6543/postgres" "$SIMPLE"
check "Transaction pooler：成功" [ "$code" -eq 0 ]
check "Transaction pooler：改成 5432" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"
check "Transaction pooler：有提示" has "已改用 Session 模式"

url "postgres://postgres.$REF@$HOST/postgres?sslmode=disable&pgbouncer=true" "$SIMPLE"
check "postgres://、沒寫埠號、帶查詢參數：成功" [ "$code" -eq 0 ]
check "postgres://、沒寫埠號、帶查詢參數：正規化且丟掉參數" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"

url "postgresql://postgres.$REF:x@$HOST:5432?sslmode=disable" "$SIMPLE"
check "沒有資料庫路徑、直接接查詢參數：成功" [ "$code" -eq 0 ]
check "沒有資料庫路徑、直接接查詢參數：丟掉參數" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"

url "postgresql://postgres.$REF:x@$HOST?sslmode=disable" "$SIMPLE"
check "沒有埠號也沒有路徑、只有查詢參數：丟掉參數" file_is "postgresql://postgres.$REF:$SIMPLE@$HOST:5432/postgres"

url "postgresql://postgres.$REF:x@AWS-0-EU-CENTRAL-1.POOLER.SUPABASE.COM:5432/?sslmode=require" "$SIMPLE"
check "大寫主機、沒寫資料庫：成功" [ "$code" -eq 0 ]
check "大寫主機、沒寫資料庫：轉小寫、預設 postgres" file_is "postgresql://postgres.$REF:$SIMPLE@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"
check "不在對照表的機房：印原始代碼" has "機房：eu-central-1"

url "postgresql://postgres.$REF:[YOUR-PASSWORD]@$HOST:5432/postgres" "$SIMPLE" "$REF"
check "專案代碼一致：成功" [ "$code" -eq 0 ]

# ---- pooler-db-url.sh：要擋下來的情況（每個都要有 ::error、不留連線檔、不印密碼） ----
SECRET_PW='S3cret!pw'
reject() { # reject <說明> <預期錯誤標題> <SUPABASE_DB_URL> [SUPABASE_DB_PASSWORD] [SUPABASE_PROJECT_REF]
  url "$3" "${4-$SECRET_PW}" "${5:-}"
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：錯誤標題「$2」" has "::error title=$2::"
  check "$1：不產生連線檔" [ ! -e "$tmp/url" ]
  check "$1：不印密碼" lacks "$SECRET_PW"
}
reject "空字串" "缺少連線字串" ""
reject "沒有密碼" "缺少資料庫密碼" "postgresql://postgres.$REF@$HOST:5432/postgres" ""
reject "直連位址" "選到直連位址了" "postgresql://postgres:[YOUR-PASSWORD]@db.$REF.supabase.co:5432/postgres"
reject "貼成專案網址" "連線字串格式不對" "https://$REF.supabase.co"
reject "沒有 @" "連線字串格式不對" "postgresql://$HOST:5432/postgres"
reject "不是 Supabase 連線池" "連線池主機不對" "postgresql://postgres.$REF:x@example.com:5432/postgres"
reject "奇怪的埠號" "連接埠不對" "postgresql://postgres.$REF:x@$HOST:1234/postgres"
reject "帳號少了專案代碼" "帳號格式不對" "postgresql://postgres:x@$HOST:5432/postgres"
reject "專案代碼不一致" "連線字串是另一個專案的" "postgresql://postgres.$REF:x@$HOST:5432/postgres" "$SECRET_PW" "zyxwvutsrqponmlkjihg"
reject "資料庫名稱怪異" "資料庫名稱不對" "postgresql://postgres.$REF:x@$HOST:5432/post-gres"

# ---- db-cli.sh：用假的 supabase 指令測錯誤翻譯 ----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/supabase" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$FAKE_ARGS"
printf '%s\n' "$FAKE_OUT"
exit "$FAKE_CODE"
EOF
chmod +x "$tmp/bin/supabase"
printf 'postgresql://postgres.%s:%s@%s:5432/postgres' "$REF" "$SIMPLE" "$HOST" >"$tmp/conn"

cli() { # cli <假輸出> <假結束碼> [連線檔] → 結束碼存在 $code
  PATH="$tmp/bin:$PATH" FAKE_ARGS="$tmp/args" FAKE_OUT="$1" FAKE_CODE="$2" \
    bash "$here/db-cli.sh" "${3:-$tmp/conn}" db push --include-seed --dry-run >"$tmp/stdout" 2>&1
  code=$?
}

cli "Would push these migrations:" 0
check "CLI 成功：結束碼 0" [ "$code" -eq 0 ]
check "CLI 成功：輸出照樣顯示" has "Would push these migrations:"
check "CLI 成功：沒有錯誤訊息" lacks "::error"
# CLI 3.4.0 起 --db-url 已標示淘汰（會印警告、v4 移除），改用 --remote=<連線字串>（本機實測 db push、migration list 皆可）
check "CLI 成功：參數與連線字串原樣傳給 CLI（--remote=<連線字串>）" \
  [ "$(tr '\n' ' ' <"$tmp/args")" = "db push --include-seed --dry-run --remote=$(cat "$tmp/conn") " ]

explain() { # explain <說明> <假輸出> <假結束碼> <預期錯誤標題>
  cli "$2" "$3"
  check "$1：結束碼照 CLI（$3）" [ "$code" -eq "$3" ]
  check "$1：翻成「$4」" has "::error title=$4::"
}
explain "密碼錯" 'failed to connect: FATAL: password authentication failed for user "postgres" (SQLSTATE 28P01)' 1 "資料庫密碼不對"
explain "連線池找不到專案" "FATAL: Tenant or user not found (SQLSTATE XX000)" 1 "連線字串對不到專案"
explain "遠端多了 migration" "Remote migration versions not found in local migrations directory." 1 "遠端資料庫和 repo 對不起來"
explain "網路逾時" "dial tcp 1.2.3.4:5432: i/o timeout" 1 "連不上資料庫"
explain "網路不通（CLI 3.x 的 Node 錯誤代碼）" "failed to connect to postgres: dial error (connect ECONNREFUSED 1.2.3.4:5432)" 1 "連不上資料庫"
explain "其他錯誤" "something unexpected" 3 "Supabase CLI 執行失敗"

cli "x" 0 "$tmp/no-such-file"
check "沒有連線檔：結束碼 1" [ "$code" -eq 1 ]
check "沒有連線檔：說明要先準備連線" has "::error title=沒有資料庫連線::"

# ---- verify-remote.sh：用假的 supabase 指令餵各種查詢結果 ----
mkdir -p "$tmp/vbin"
cat >"$tmp/vbin/supabase" <<'EOF'
#!/usr/bin/env bash
# 健康檢查只能用唯讀查詢：任何 db query 少了 --read-only 就失敗，「全部通過」的測試就會抓到
case " $* " in *" query "*) [[ " $* " == *" --read-only "* ]] || { echo "NOT READ-ONLY: $*"; exit 9; } ;; esac
case " $* " in
  *" advisors "*) printf '%s\n' "$FAKE_ADV"; exit "${FAKE_ADV_CODE:-0}" ;;
  *"verify-remote-staff.sql"*) printf '%s\n' "$FAKE_STAFF"; exit "${FAKE_STAFF_CODE:-0}" ;;
  *" -f "*) printf '%s\n' "$FAKE_ROWS"; exit "${FAKE_QUERY_CODE:-0}" ;;
  *) printf '%s\n' "$FAKE_DEPLOYED"; exit "${FAKE_QUERY_CODE:-0}" ;;
esac
EOF
chmod +x "$tmp/vbin/supabase"

GOOD_ROWS='[{"counties":22,"districts":368,"taichung":29,"boundaries":390,"freshness_policies":4,"goods_categories":24,"field_whitelist":44,"demo_venues":0,"published_venues":0,"draft_venues":0,"closed_venues":0,"tables_without_rls":0,"anon_private":false,"authenticated_private":false}]'
NO_ADV='{"message":"db advisors","results":[],"target":{}}'
GOOD_STAFF='[{"admins":1,"moderators":0,"staff":1,"staff_with_totp":1}]'
staff_json=$GOOD_STAFF staff_code=0
adv() { # adv <level> <name>…（成對）→ advisors 的 JSON
  local items=""
  while [ $# -gt 0 ]; do
    items="$items${items:+,}{\"level\":\"$1\",\"name\":\"$2\",\"detail\":\"$2 detail\"}"
    shift 2
  done
  printf '{"message":"db advisors","results":[%s]}' "$items"
}
rows_with() { # rows_with <jq 更新式> → 從 GOOD_ROWS 改一個欄位
  printf '%s' "$GOOD_ROWS" | jq -c ".[0] |= ($1)"
}
verify() { # verify <rows> <advisors> [deployed] [查詢結束碼] [advisors 結束碼] [連線檔] → 結束碼存在 $code
  PATH="$tmp/vbin:$PATH" FAKE_ROWS="$1" FAKE_ADV="$2" FAKE_DEPLOYED="[{\"deployed\":${3:-true}}]" \
    FAKE_QUERY_CODE="${4:-0}" FAKE_ADV_CODE="${5:-0}" FAKE_STAFF="$staff_json" FAKE_STAFF_CODE="$staff_code" \
    bash "$here/verify-remote.sh" "${6:-$tmp/conn}" >"$tmp/stdout" 2>&1
  code=$?
}
verify_staff() { # verify_staff <工作人員查詢的 JSON> [查詢結束碼]：其他檢查都正常，只換工作人員那一段
  staff_json="$1" staff_code="${2:-0}"
  verify "$GOOD_ROWS" "$NO_ADV"
  staff_json=$GOOD_STAFF staff_code=0
}
staff_warn() { # staff_warn <說明>：讀不到工作人員狀態時只亮黃燈，其他檢查照常、結束碼 0
  check "$1：結束碼 0" [ "$code" -eq 0 ]
  check "$1：黃燈" has "::warning title=沒辦法讀取工作人員帳號狀態::"
  check "$1：其他檢查照常" has "健康檢查：全部通過"
}
expect_fail() { # expect_fail <說明> <預期錯誤標題> <verify 參數…>
  local name="$1" title="$2"
  shift 2
  verify "$@"
  check "$name：結束碼 1" [ "$code" -eq 1 ]
  check "$name：錯誤標題「$title」" has "::error title=$title::"
}

verify "$GOOD_ROWS" "$NO_ADV"
check "健康檢查全過：結束碼 0" [ "$code" -eq 0 ]
check "健康檢查全過：印出行政區數量" has "✓ 行政區：縣市 22、鄉鎮市區 368（臺中市 29 區）、行政區界 390 筆"
check "健康檢查全過：結論" has "健康檢查：全部通過"
check "健康檢查全過：工作人員全部完成兩步驟驗證" has "✓ 工作人員：管理員 1 位、審核員 0 位，全部完成兩步驟驗證"
check "健康檢查全過：沒有錯誤也沒有提醒" lacks "::"

verify "$GOOD_ROWS" "$NO_ADV" false
check "還沒部署：結束碼 0" [ "$code" -eq 0 ]
check "還沒部署：安靜略過" has "::notice title=還沒部署，略過健康檢查::"
check "還沒部署：不做後續檢查" lacks "✓"

verify "$(rows_with '.counties = "22" | .districts = "368" | .taichung = "29" | .boundaries = "390"')" "$NO_ADV"
check "數字以字串回傳也能判斷" [ "$code" -eq 0 ]

check "還沒有正式場地：照樣列出 0，不算錯" has "・正式場地（不含示意資料與已刪除）：公開 0 個、草稿 0 個、暫停營業或已歇業 0 個"
verify "$(rows_with '.published_venues = "12" | .draft_venues = 54 | .closed_venues = 1')" "$NO_ADV"
check "有正式場地：列出公開、草稿、暫停或歇業的數量" has "・正式場地（不含示意資料與已刪除）：公開 12 個、草稿 54 個、暫停營業或已歇業 1 個"
check "有正式場地：只報數字，結束碼 0" [ "$code" -eq 0 ]
check "有正式場地：不亮燈" lacks "::"

expect_fail "縣市少一個" "行政區數量不對" "$(rows_with '.counties = 21')" "$NO_ADV"
expect_fail "行政區界少了" "行政區數量不對" "$(rows_with '.boundaries = 389')" "$NO_ADV"
expect_fail "種子 02 沒載入" "參考資料是空的" "$(rows_with '.goods_categories = 0')" "$NO_ADV"
expect_fail "混進示意資料" "正式資料庫有示意資料" "$(rows_with '.demo_venues = 3')" "$NO_ADV"
expect_fail "有表沒開 RLS" "有資料表沒開 RLS" "$(rows_with '.tables_without_rls = 2')" "$NO_ADV"
expect_fail "anon 能用 private" "private schema 對外開放了" "$(rows_with '.anon_private = true')" "$NO_ADV"
expect_fail "安全檢查 ERROR" "Supabase 安全檢查有要處理的問題" "$GOOD_ROWS" "$(adv ERROR rls_disabled_in_public)"
expect_fail "search_path 可變" "Supabase 安全檢查有要處理的問題" "$GOOD_ROWS" "$(adv WARN function_search_path_mutable)"
expect_fail "查詢失敗" "健康檢查查詢失敗" "$GOOD_ROWS" "$NO_ADV" true 1
expect_fail "安全檢查執行失敗" "安全檢查沒有跑完" "$GOOD_ROWS" "$NO_ADV" true 0 1
expect_fail "沒有連線檔" "沒有資料庫連線" "$GOOD_ROWS" "$NO_ADV" true 0 0 "$tmp/no-such-file"

verify "$GOOD_ROWS" "$(adv WARN extension_in_public WARN extension_in_public WARN auth_users_exposed)"
check "其他 WARN：不擋（結束碼 0）" [ "$code" -eq 0 ]
check "其他 WARN：黃燈列出名稱與次數" has "::warning title=Supabase 安全檢查的提醒::auth_users_exposed × 1、extension_in_public × 2"

verify "$(rows_with '.demo_venues = 1 | .tables_without_rls = 1')" "$NO_ADV"
check "多項不符：全部列出、最後統計" has "健康檢查：2 項不符"

verify_staff '[{"admins":1,"moderators":0,"staff":1,"staff_with_totp":0}]'
check "管理員還沒設兩步驟驗證：不擋（結束碼 0）" [ "$code" -eq 0 ]
check "管理員還沒設兩步驟驗證：黃燈寫明人數" has "::warning title=有工作人員還沒完成兩步驟驗證::1 位（共 1 位）還沒完成"
check "管理員還沒設兩步驟驗證：其他檢查照常" has "健康檢查：全部通過"
check "管理員還沒設兩步驟驗證：不印完成" lacks "✓ 工作人員"

verify_staff '[{"admins":2,"moderators":1,"staff":3,"staff_with_totp":2}]'
check "三位工作人員一位沒設：黃燈寫明人數" has "1 位（共 3 位）還沒完成"

verify_staff '[{"admins":0,"moderators":0,"staff":0,"staff_with_totp":0}]'
check "還沒有工作人員：結束碼 0" [ "$code" -eq 0 ]
check "還沒有工作人員：提示去指定第一位管理員" has "::notice title=還沒有工作人員帳號::"
check "還沒有工作人員：沒有黃燈" lacks "::warning"

verify_staff '[{"admins":"1","moderators":"1","staff":"1","staff_with_totp":"1"}]'
check "工作人員人數以字串回傳也能判斷" has "✓ 工作人員：管理員 1 位、審核員 1 位，全部完成兩步驟驗證"

verify_staff "$GOOD_STAFF" 1
staff_warn "工作人員查詢失敗"
verify_staff '[]'
staff_warn "工作人員查詢沒有回傳任何列"
verify_staff '[{"admins":1,"moderators":0,"staff":null,"staff_with_totp":1}]'
staff_warn "工作人員人數是空值"
verify_staff '[{"admins":1,"moderators":0,"staff":-1,"staff_with_totp":1}]'
staff_warn "工作人員人數是負數"
verify_staff 'Error: permission denied for table mfa_factors'
staff_warn "工作人員查詢回傳看不懂的文字"

# ---- grant-first-admin.sh：用假的 supabase／curl 指令餵各種結果 ----
mkdir -p "$tmp/gbin"
cat >"$tmp/gbin/supabase" <<'EOF'
#!/usr/bin/env bash
# 一次呼叫記一行（查詢文字裡的換行換成空白，才能數呼叫次數）
printf '%s\n' "$(printf '%s' "$*" | tr '\n' ' ')" >>"$FAKE_CALLS"
case " $* " in
  *" --read-only "*) printf '%s\n' "$FAKE_SUMMARY"; exit "${FAKE_SUMMARY_CODE:-0}" ;;
  *) printf '%s\n' "$FAKE_GRANT_OUT"; exit "${FAKE_GRANT_CODE:-0}" ;;
esac
EOF
cat >"$tmp/gbin/curl" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >"$FAKE_CURL_ARGS"
cat >"$FAKE_CURL_STDIN"
printf '%s' "$FAKE_SETTINGS"
exit "${FAKE_CURL_CODE:-0}"
EOF
chmod +x "$tmp/gbin/supabase" "$tmp/gbin/curl"

PUBKEY='sb_publishable_TestKey_123'
SIGNUP_OFF='{"external":{"email":true},"disable_signup":true,"mailer_autoconfirm":false}'
ONE_ADMIN='[{"admins":1,"created_tw":"2026-12-02 14:03"}]'
GRANT_OK=$'Target: custom Postgres (aws-1-ap-northeast-1.pooler.supabase.com:5432)\nDO'
vl() { printf 'failed to execute query: error: %s\nTry rerunning the command with --debug to troubleshoot the error.' "$1"; }
# grant <登入設定 JSON> <指定的輸出> <指定的結束碼> [核對結果 JSON] [公開金鑰] [curl 結束碼] [核對結束碼] → 結束碼存在 $code
grant() {
  rm -f "$tmp/calls" "$tmp/curl-args" "$tmp/curl-stdin"
  PATH="$tmp/gbin:$PATH" FAKE_CALLS="$tmp/calls" FAKE_CURL_ARGS="$tmp/curl-args" FAKE_CURL_STDIN="$tmp/curl-stdin" \
    FAKE_SETTINGS="$1" FAKE_GRANT_OUT="$2" FAKE_GRANT_CODE="$3" FAKE_SUMMARY="${4-$ONE_ADMIN}" \
    SUPABASE_PUBLIC_KEY="${5-$PUBKEY}" FAKE_CURL_CODE="${6:-0}" FAKE_SUMMARY_CODE="${7:-0}" \
    bash "$here/grant-first-admin.sh" "$tmp/conn" >"$tmp/stdout" 2>&1
  code=$?
}
calls() { if [ -e "$tmp/calls" ]; then wc -l <"$tmp/calls"; else echo 0; fi; }
no_secrets() { lacks "$SIMPLE" && lacks "$PUBKEY"; }

grant "$SIGNUP_OFF" "$GRANT_OK" 0
check "指定成功：結束碼 0" [ "$code" -eq 0 ]
check "指定成功：確認公開註冊已關閉" has "✓ Supabase 已關閉公開註冊"
check "指定成功：印出帳號建立時間供核對" has "✓ 已指定第一位管理員（帳號建立於 2026-12-02 14:03，台灣時間）"
check "指定成功：摘要提示" has "::notice title=已指定第一位管理員::"
check "指定成功：沒有紅燈" lacks "::error"
check "指定成功：沒有黃燈" lacks "::warning"
check "指定成功：寫入用 --yes 執行 grant-first-admin.sql" \
  [ "$(sed -n 1p "$tmp/calls")" = "db query --remote=$(cat "$tmp/conn") --yes --agent no -f $here/grant-first-admin.sql" ]
check "指定成功：核對結果用唯讀查詢" grep -q -- "--read-only" <(sed -n 2p "$tmp/calls")
check "指定成功：只執行兩次 CLI" [ "$(calls)" -eq 2 ]
check "指定成功：登入設定從專案網址讀" grep -qF "https://$REF.supabase.co/auth/v1/settings" "$tmp/curl-args"
check "指定成功：公開金鑰不在 curl 參數（走標準輸入）" bash -c '! grep -qF "$0" "$1"' "$PUBKEY" "$tmp/curl-args"
check "指定成功：公開金鑰放在 apikey 標頭" grep -qxF "header = \"apikey: $PUBKEY\"" "$tmp/curl-stdin"
check "指定成功：輸出沒有密碼與金鑰" no_secrets

grant '{"disable_signup":false}' "$GRANT_OK" 0
check "還開著公開註冊：結束碼 1" [ "$code" -eq 1 ]
check "還開著公開註冊：錯誤標題" has "::error title=還開著公開註冊::"
check "還開著公開註冊：完全不碰資料庫" [ "$(calls)" -eq 0 ]

grant "$SIGNUP_OFF" "$GRANT_OK" 0 "$ONE_ADMIN" ""
check "沒設公開金鑰：照樣指定（結束碼 0）" [ "$code" -eq 0 ]
check "沒設公開金鑰：黃燈請創辦人自己確認" has "::warning title=沒辦法自動確認公開註冊已關閉::還沒設定 GitHub Secret EXPO_PUBLIC_SUPABASE_ANON_KEY"
check "沒設公開金鑰：不呼叫 curl" [ ! -e "$tmp/curl-args" ]

grant "$SIGNUP_OFF" "$GRANT_OK" 0 "$ONE_ADMIN" 'bad"key'
check "公開金鑰有怪字元：照樣指定" [ "$code" -eq 0 ]
check "公開金鑰有怪字元：不呼叫 curl" [ ! -e "$tmp/curl-args" ]
check "公開金鑰有怪字元：說明格式看不懂" has "格式看不懂"

grant "" "$GRANT_OK" 0 "$ONE_ADMIN" "$PUBKEY" 22
check "讀不到登入設定（curl 失敗）：照樣指定" [ "$code" -eq 0 ]
check "讀不到登入設定（curl 失敗）：黃燈" has "::warning title=沒辦法自動確認公開註冊已關閉::讀不到 Supabase 的登入設定"
grant '<html>gateway error</html>' "$GRANT_OK" 0
check "登入設定看不懂（不是 JSON）：照樣指定" [ "$code" -eq 0 ]
check "登入設定看不懂（不是 JSON）：黃燈" has "讀不到 Supabase 的登入設定"
grant '{"external":{}}' "$GRANT_OK" 0
check "登入設定沒有 disable_signup：黃燈" has "讀不到 Supabase 的登入設定"

grant "$SIGNUP_OFF" "$(vl VL_ALREADY_HAS_ADMIN)" 1
check "已經有管理員：結束碼 0（不重複指定不算失敗）" [ "$code" -eq 0 ]
check "已經有管理員：提示人數" has "::notice title=已經有管理員了::資料庫裡已經有 1 位管理員，這次沒有改動。"
check "已經有管理員：沒有紅燈" lacks "::error"

grant_fails() { # grant_fails <說明> <VL 代碼> <預期錯誤標題>
  grant "$SIGNUP_OFF" "$(vl "$2")" 1
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：錯誤標題「$3」" has "::error title=$3::"
  check "$1：不再執行核對查詢" [ "$(calls)" -eq 1 ]
  check "$1：輸出沒有密碼與金鑰" no_secrets
}
grant_fails "沒有帳號" VL_NO_USERS "還沒有任何帳號"
grant_fails "三個帳號" VL_TOO_MANY_USERS:3 "有 3 個帳號，無法判斷要指定誰"
grant_fails "Email 未驗證" VL_USER_NOT_CONFIRMED "帳號的 Email 還沒驗證"
grant_fails "資料庫還沒部署" VL_NOT_DEPLOYED "資料庫還沒部署"

grant "$SIGNUP_OFF" 'failed to connect to postgres: password authentication failed for user "postgres" (SQLSTATE 28P01)' 1
check "密碼錯：結束碼 1" [ "$code" -eq 1 ]
check "密碼錯：翻成「資料庫密碼不對」" has "::error title=資料庫密碼不對::"
grant "$SIGNUP_OFF" "something unexpected" 4
check "其他錯誤：結束碼照 CLI（4）" [ "$code" -eq 4 ]
check "其他錯誤：印出 CLI 輸出給 Claude 看" has "something unexpected"

grant "$SIGNUP_OFF" "$GRANT_OK" 0 "" "$PUBKEY" 0 1
check "核對查詢失敗：指定已完成（結束碼 0）" [ "$code" -eq 0 ]
check "核對查詢失敗：仍說已指定" has "✓ 已指定第一位管理員"
check "核對查詢失敗：黃燈請 Claude 看" has "::warning title=沒辦法核對結果::"
grant "$SIGNUP_OFF" "$GRANT_OK" 0 '[{"admins":"1","created_tw":"2026-12-02 14:03"}]'
check "人數以字串回傳也能判斷" has "帳號建立於 2026-12-02 14:03"
grant "$SIGNUP_OFF" "$GRANT_OK" 0 '[{"admins":2,"created_tw":"2026-12-02 14:03"}]'
check "核對出兩位管理員：黃燈" has "::warning title=沒辦法核對結果::"

rm -f "$tmp/calls"
PATH="$tmp/gbin:$PATH" FAKE_CALLS="$tmp/calls" bash "$here/grant-first-admin.sh" "$tmp/no-such-file" >"$tmp/stdout" 2>&1
code=$?
check "沒有連線檔：結束碼 1" [ "$code" -eq 1 ]
check "沒有連線檔：說明要先準備連線" has "::error title=沒有資料庫連線::"
check "沒有連線檔：不碰資料庫" [ "$(calls)" -eq 0 ]

echo "部署腳本自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
