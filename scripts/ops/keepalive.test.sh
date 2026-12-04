#!/usr/bin/env bash
# keepalive.sh 的離線自我測試：用假的 curl 與 sleep，不連網、不等待。
# 涵蓋：還沒設定時安靜跳過、設定錯誤擋下、金鑰只在標頭檔（權限 600）、不在指令參數與輸出、
# 網路錯誤／5xx／429 指數退避重試（30、60、120 秒）、4xx 不重試、回應格式與縣市數檢查、公開 log 不洩漏網址。
# 執行：bash scripts/ops/keepalive.test.sh（CI 的 app job 也會跑）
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
    sed 's/^/    | /' "$tmp/out" 2>/dev/null | head -20
  fi
}

REF=abcdefghijklmnopqrst
KEY='sb_publishable_AbCdEf123_xyz'

# ---- 假的 curl：依計畫檔逐次回應，記下參數、標頭檔內容與權限 ----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -u
n=$(( $(cat "$FAKE_DIR/n" 2>/dev/null || echo 0) + 1 ))
echo "$n" >"$FAKE_DIR/n"
printf '%s\n' "$@" >"$FAKE_DIR/args.$n"
out=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -H)
      case "$2" in
        @*) f="${2#@}"; cp "$f" "$FAKE_DIR/headers.$n"; stat -c '%a' "$f" >"$FAKE_DIR/mode.$n" ;;
      esac
      shift 2 ;;
    -w | -X | --data | --connect-timeout | --max-time) shift 2 ;;
    https://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
echo "$url" >"$FAKE_DIR/url.$n"
# 計畫檔第 n 行：<curl 結束碼> <HTTP 狀態碼> <回應內容（可省略）>
line="$(sed -n "${n}p" "$FAKE_PLAN")"
[ -n "$line" ] || line="$(tail -n 1 "$FAKE_PLAN")"
rc="${line%% *}"; rest="${line#* }"
code="${rest%% *}"; body=''
[ "$rest" != "$code" ] && body="${rest#* }"
if [ "$rc" != 0 ]; then
  # 真的 curl 會把網址印在錯誤訊息裡；keepalive.sh 不能把它轉印到公開 log
  echo "curl: ($rc) Could not resolve host: ${url#https://}" >&2
  printf '000'
  exit "$rc"
fi
printf '%s' "$body" >"$out"
printf '%s' "$code"
EOF
cat >"$tmp/bin/sleep" <<'EOF'
#!/usr/bin/env bash
echo "$1" >>"$FAKE_DIR/sleeps"
EOF
chmod +x "$tmp/bin/curl" "$tmp/bin/sleep"

# run <計畫（每行一次回應）> [key] [ref] → 結束碼存在 $code，輸出在 $tmp/out
run() {
  rm -rf "$tmp/fake" "$tmp/tmpdir"
  mkdir -p "$tmp/fake" "$tmp/tmpdir"
  printf '%s\n' "$1" >"$tmp/fake/plan"
  : >"$tmp/fake/summary"
  FAKE_DIR="$tmp/fake" FAKE_PLAN="$tmp/fake/plan" PATH="$tmp/bin:$PATH" TMPDIR="$tmp/tmpdir" \
    SUPABASE_PUBLIC_KEY="${2-$KEY}" SUPABASE_PROJECT_REF="${3-$REF}" GITHUB_STEP_SUMMARY="$tmp/fake/summary" \
    bash "$here/keepalive.sh" >"$tmp/out" 2>&1
  code=$?
  calls=$(cat "$tmp/fake/n" 2>/dev/null || echo 0)
}
has() { grep -qF -- "$1" "$tmp/out"; }
lacks() { ! grep -qF -- "$1" "$tmp/out"; }
sleeps_are() { [ "$(tr '\n' ' ' <"$tmp/fake/sleeps" 2>/dev/null)" = "$1" ]; }
no_sleep() { [ ! -s "$tmp/fake/sleeps" ]; }
OK='0 200 {"now":"2026-12-04T03:43:12.123456+00:00","counties":22}'

# ---- 還沒設定：安靜跳過 ----
run "$OK" ''
check "沒有公開金鑰：結束碼 0" [ "$code" -eq 0 ]
check "沒有公開金鑰：印 notice" has '::notice title=保活還沒設定::'
check "沒有公開金鑰：不呼叫 curl" [ "$calls" -eq 0 ]
run "$OK" "$KEY" ''
check "沒有專案代碼：結束碼 0" [ "$code" -eq 0 ]
check "沒有專案代碼：印 notice" has '::notice title=保活還沒設定::'

# ---- 設定錯誤：擋下、不呼叫 ----
run "$OK" "$KEY" 'https://abcdefghijklmnopqrst.supabase.co'
check "專案代碼貼成網址：失敗" [ "$code" -eq 1 ]
check "專案代碼貼成網址：說明格式" has '::error title=專案代碼格式不對::'
check "專案代碼貼成網址：不呼叫 curl" [ "$calls" -eq 0 ]
run "$OK" "$KEY"$'\n'
check "金鑰有換行：失敗" [ "$code" -eq 1 ]
check "金鑰有換行：說明" has '公開金鑰裡有空白或換行'
# 假的 secret key 在執行時才拼起來：原文寫進檔案會被 CI 的金鑰掃描（sb_secret_ 後接 10 字以上）當成真的金鑰擋下
run "$OK" "sb_""secret_SHOULDNOTBEHERE"
check "Secret key：失敗" [ "$code" -eq 1 ]
check "Secret key：說明要放 Publishable key" has 'Publishable key'
check "Secret key：不呼叫 curl" [ "$calls" -eq 0 ]
check "Secret key：不印出金鑰" lacks 'SHOULDNOTBEHERE'

# ---- 成功 ----
run "$OK"
check "成功：結束碼 0" [ "$code" -eq 0 ]
check "成功：印資料庫時間與縣市" has '保活成功：資料庫時間 2026-12-04T03:43:12.123456+00:00、縣市 22（第 1 次嘗試）'
check "成功：只呼叫一次" [ "$calls" -eq 1 ]
check "成功：不等待" no_sleep
check "成功：呼叫 healthcheck 的網址" [ "$(cat "$tmp/fake/url.1")" = "https://$REF.supabase.co/rest/v1/rpc/healthcheck" ]
check "成功：用 POST" grep -qxF POST "$tmp/fake/args.1"
check "成功：金鑰在 apikey 標頭" grep -qxF "apikey: $KEY" "$tmp/fake/headers.1"
check "成功：標頭檔只有自己能讀（600）" [ "$(cat "$tmp/fake/mode.1")" = 600 ]
check "成功：金鑰不在指令參數" bash -c '! grep -qF -- "$1" "$2"' _ "$KEY" "$tmp/fake/args.1"
check "成功：輸出不含金鑰" lacks "$KEY"
check "成功：輸出不含專案代碼" lacks "$REF"
check "成功：寫進執行摘要" grep -qF '保活成功' "$tmp/fake/summary"
check "成功：暫存檔（含金鑰標頭）已刪除" [ -z "$(ls -A "$tmp/tmpdir")" ]

# ---- 可重試的錯誤：指數退避 ----
run "0 503 <html>busy</html>
$OK"
check "503 後成功：結束碼 0" [ "$code" -eq 0 ]
check "503 後成功：第 2 次嘗試" has '（第 2 次嘗試）'
check "503 後成功：說明第 1 次沒成功" has '第 1 次沒有成功（HTTP 503），30 秒後再試'
check "503 後成功：等 30 秒" sleeps_are '30 '
run "0 429 {}
$OK"
check "429 後成功：結束碼 0" [ "$code" -eq 0 ]
check "429 後成功：呼叫 2 次" [ "$calls" -eq 2 ]
run "6 000"
check "一直找不到主機：失敗" [ "$code" -eq 1 ]
check "一直找不到主機：試 4 次" [ "$calls" -eq 4 ]
check "一直找不到主機：等 30、60、120 秒" sleeps_are '30 60 120 '
check "一直找不到主機：說明可能被暫停" has '::error title=連不上 Supabase（試了 4 次，最後一次：找不到主機'
check "一直找不到主機：告訴他按 Restore" has 'Restore'
check "一直找不到主機：不轉印 curl 原始錯誤（有網址）" lacks "$REF"
check "一直找不到主機：不印金鑰" lacks "$KEY"
check "一直找不到主機：暫存檔已刪除" [ -z "$(ls -A "$tmp/tmpdir")" ]
run "28 000
7 000
0 540 {}
0 540 {}"
check "逾時、連不上、540：失敗" [ "$code" -eq 1 ]
check "逾時、連不上、540：試 4 次" [ "$calls" -eq 4 ]
check "逾時、連不上、540：說明逾時" has '第 1 次沒有成功（逾時）'
check "逾時、連不上、540：說明連不上" has '第 2 次沒有成功（連不上主機）'
check "逾時、連不上、540：最後一次的狀態碼" has '最後一次：HTTP 540'

# ---- 不重試的錯誤 ----
run '0 401 {"message":"Invalid API key"}'
check "401：失敗" [ "$code" -eq 1 ]
check "401：不重試" [ "$calls" -eq 1 ]
check "401：不等待" no_sleep
check "401：說明更新金鑰" has '::error title=公開金鑰被拒絕（HTTP 401）::'
check "401：不印回應原文" lacks 'Invalid API key'
run '0 404 {"code":"PGRST202"}'
check "404：失敗" [ "$code" -eq 1 ]
check "404：不重試" [ "$calls" -eq 1 ]
check "404：說明找不到 healthcheck" has '::error title=找不到 healthcheck（HTTP 404）::'
run '0 400 {}'
check "400：失敗" [ "$code" -eq 1 ]
check "400：不重試" [ "$calls" -eq 1 ]
check "400：說明回應錯誤" has '::error title=Supabase 回應錯誤（HTTP 400）::'

# ---- 回應內容 ----
run '0 200 {"now":"2026-12-04T03:43:12+00:00","counties":21}'
check "縣市 21：失敗" [ "$code" -eq 1 ]
check "縣市 21：說明" has '::error title=縣市數不對（21）::'
run '0 200 <html>not json</html>'
check "不是 JSON：失敗" [ "$code" -eq 1 ]
check "不是 JSON：說明格式" has '::error title=回應格式不對::'
run '0 200 {"now":"2026-12-04T03:43:12+00:00","counties":"22"}'
check "縣市是字串：格式不對" has '::error title=回應格式不對::'
run '0 200 {"now":"2026-12-04T03:43:12+00:00","counties":true}'
check "縣市是 true：格式不對" has '::error title=回應格式不對::'
run '0 200 {"counties":22}'
check "沒有時間：格式不對" has '::error title=回應格式不對::'
run '0 200 [22]'
check "回應是陣列：格式不對" has '::error title=回應格式不對::'

echo "keepalive 自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
