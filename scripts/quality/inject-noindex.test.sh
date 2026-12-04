#!/usr/bin/env bash
# inject-noindex.mjs 的離線自我測試：網頁預覽的每一頁都要有 noindex（CLAUDE.md §0.2），
# 包含 public/ 複製進輸出的子資料夾靜態頁（隱私權政策 privacy/index.html）；做不到就不能發佈。
# 執行：bash scripts/quality/inject-noindex.test.sh（CI 的 app job 也會跑）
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

run() { # run <資料夾> [參數...] → 結束碼存在 $code
  node "$here/inject-noindex.mjs" "$@" >"$tmp/out" 2>"$tmp/err"
  code=$?
}
has_noindex() { grep -q '<meta name="robots" content="noindex, nofollow" />' "$1"; }
count_noindex() { grep -o 'name="robots"' "$1" | wc -l | tr -d ' '; }
err_has() { grep -qF -- "$1" "$tmp/err"; }

PAGE='<!doctype html><html><head><title>x</title></head><body>x</body></html>'
HAS='<!doctype html><html><head><meta name="robots" content="noindex, nofollow" /><title>p</title></head><body>p</body></html>'

# 1. 最上層與子資料夾的頁面都補上 noindex；已經有的不重複加；--spa-404 的 404.html 也有
site="$tmp/site"
mkdir -p "$site/privacy" "$site/a/b"
printf '%s' "$PAGE" >"$site/index.html"
printf '%s' "$PAGE" >"$site/a/b/deep.HTML"
printf '%s' "$HAS" >"$site/privacy/index.html"
printf 'console.log(1)' >"$site/a/app.js"
run "$site" --spa-404
check "正常輸出：結束碼 0" [ "$code" -eq 0 ]
check "最上層 index.html 補上 noindex" has_noindex "$site/index.html"
check "子資料夾的頁面（副檔名大寫）也補上" has_noindex "$site/a/b/deep.HTML"
check "已經有 noindex 的頁面不重複加" [ "$(count_noindex "$site/privacy/index.html")" -eq 1 ]
check "404.html 也有 noindex" has_noindex "$site/404.html"
check "不是 .html 的檔案不動" [ "$(cat "$site/a/app.js")" = 'console.log(1)' ]
check "輸出列出子資料夾的頁面" grep -qF 'privacy/index.html 已含 noindex' "$tmp/out"

# 2. 再跑一次結果相同（可重複執行）
cp "$site/a/b/deep.HTML" "$tmp/before.html"
run "$site"
check "重複執行：結束碼 0" [ "$code" -eq 0 ]
check "重複執行：內容不變" cmp -s "$tmp/before.html" "$site/a/b/deep.HTML"

# 3. 子資料夾有一頁沒有 <head>：拒絕（不交出一個沒有 noindex 的頁面）
bad="$tmp/bad"
mkdir -p "$bad/privacy"
printf '%s' "$PAGE" >"$bad/index.html"
printf '<p>沒有 head 的頁面</p>' >"$bad/privacy/index.html"
run "$bad"
check "子資料夾的頁面沒有 <head>：結束碼 1" [ "$code" -eq 1 ]
check "子資料夾的頁面沒有 <head>：說出是哪一頁" err_has 'privacy/index.html 沒有 <head>'

# 4. 沒有 index.html：拒絕發佈
empty="$tmp/empty"
mkdir -p "$empty"
run "$empty"
check "沒有 index.html：結束碼 1" [ "$code" -eq 1 ]

# 5. 參數錯誤
run "$tmp/不存在"
check "資料夾不存在：結束碼 2" [ "$code" -eq 2 ]

echo "inject-noindex：通過 $passed 項、失敗 $failed 項"
[ "$failed" -eq 0 ]
