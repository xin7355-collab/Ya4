#!/usr/bin/env bash
# switch.sh 的離線自我測試：什麼時候會公開正式資料，只有這支腳本決定，所以每一種組合都要試。
# 執行：bash scripts/app/web-live/switch.test.sh（CI 的 app job 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0
check() {
  local name="$1"
  shift
  if "$@"; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    echo "✗ $name"
    sed 's/^/    | out: /' "$tmp/out"
    sed 's/^/    | err: /' "$tmp/err"
  fi
}

URL='https://example-user.github.io/Ya4/app/'
TRIAL='試做正式資料版（不公開）'
printf "/** 說明 */\nexport const WEB_LIVE_URL: string | null = null;\n" >"$tmp/off.ts"
printf "export const WEB_LIVE_URL: string | null = '%s';\n" "$URL" >"$tmp/on.ts"
printf "export const WEB_LIVE_URL: string | null = '%s';\n" "${URL%/}" >"$tmp/no-slash.ts"
printf "export const WEB_LIVE_URL: string | null = 'https://other.github.io/Ya4/app/';\n" >"$tmp/other.ts"
printf "export const WEB_LIVE = null;\n" >"$tmp/unreadable.ts"
printf '<!-- 「待補」的兩項已經補上 -->\n<p>營運者：攤販人生</p>\n' >"$tmp/policy-ok.html"
echo '<p>營運者：<span class="todo">待補</span></p>' >"$tmp/policy-todo.html"

# run <開關檔> <觸發方式> [選項] [政策頁] → 結束碼 $code
run() {
  EVENT="$2" MODE="${3-}" WEB_LIVE_FILE="$tmp/$1" POLICY_PAGES="${4-$tmp/policy-ok.html $tmp/policy-ok.html}" \
    GITHUB_REPOSITORY="${REPO-Example-User/Ya4}" bash "$here/switch.sh" >"$tmp/out" 2>"$tmp/err"
  code=$?
}
out_is() { [ "$(cat "$tmp/out")" = "$(printf 'build=%s\nlive=%s\npublish=%s\nlive_url=%s' "$1" "$2" "$3" "$URL")" ]; }
no_out() { [ ! -s "$tmp/out" ]; }
err_has() { grep -qF -- "$1" "$tmp/err"; }

# ---- 開關關著：正式版只有「試做」會做，而且一定不發佈 ----
run off.ts push
check "關著、推 commit：只發佈示意版" out_is true false true
run off.ts workflow_dispatch 發佈
check "關著、手動發佈：只發佈示意版" out_is true false true
run off.ts schedule
check "關著、每天的排程：什麼都不做" out_is false false false
check "關著、每天的排程：說明為什麼沒做事" err_has '開關關著，今天沒有事要做'
run off.ts workflow_dispatch "$TRIAL"
check "關著、試做：做正式版、不發佈" out_is true true false
check "關著、試做：說明不發佈" err_has '不發佈'
run off.ts workflow_dispatch "$TRIAL" "$tmp/policy-todo.html"
check "關著、試做：政策頁還沒補也可以試" out_is true true false
run off.ts push '' "$tmp/policy-todo.html"
check "關著：政策頁還沒補不影響示意版" out_is true false true

# ---- 開關打開 ----
run on.ts push
check "打開、推 commit：一起發佈" out_is true true true
run on.ts workflow_dispatch 發佈
check "打開、手動發佈：一起發佈" out_is true true true
run on.ts schedule
check "打開、每天的排程：重新整理再發佈" out_is true true true
run on.ts workflow_dispatch "$TRIAL"
check "打開、試做：還是不發佈" out_is true true false

# ---- 打開了但還沒準備好：不發佈 ----
blocked() { # blocked <說明> <預期訊息>
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：不輸出任何東西（後面的 job 就不會跑）" no_out
  check "$1：說明原因" err_has "$2"
}
run on.ts push '' "$tmp/policy-ok.html $tmp/policy-todo.html"
blocked "政策頁還有待補" '還有「待補」'
run on.ts schedule '' "$tmp/policy-todo.html"
blocked "每天的排程遇到政策頁有待補" '還有「待補」'
run on.ts push '' "$tmp/not-here.html"
blocked "找不到政策頁" '找不到'
run no-slash.ts push
blocked "網址結尾沒有斜線" "應該是 '$URL'"
run other.ts push
blocked "網址是別的網站" "應該是 '$URL'"

# ---- 讀不懂就停，不猜 ----
unreadable() {
  check "$1：結束碼 2" [ "$code" -eq 2 ]
  check "$1：不輸出任何東西" no_out
}
run unreadable.ts push
unreadable "開關換了寫法"
run missing.ts push
unreadable "開關檔不見"
run off.ts workflow_dispatch '發布'
unreadable "手動觸發的選項不對"
run off.ts pull_request
unreadable "不認得的觸發方式"
REPO='' run off.ts push
unreadable "沒有 repo 名稱"
REPO='a b/c' run off.ts push
unreadable "repo 名稱格式不對"

# ---- 專案裡現在的設定讀得懂；工作流的選項和腳本用的是同一句話 ----
EVENT=push GITHUB_REPOSITORY=example/Ya4 bash "$here/switch.sh" >"$tmp/out" 2>"$tmp/err"
code=$?
check "專案現在的開關讀得懂" [ "$code" -ne 2 ]
check "pages.yml 有「試做」這個選項" grep -qF -- "- $TRIAL" "$here/../../../.github/workflows/pages.yml"

echo "switch：通過 $passed 項、失敗 $failed 項"
[ "$failed" -eq 0 ]
