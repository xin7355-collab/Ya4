#!/usr/bin/env bash
# check-pages-live.sh 的離線自我測試：用假的 curl 與 sleep，不連網、不等待。
# 涵蓋：App 的隱私權政策／內容政策網址和部署網址不一致就擋（不連網）、首頁、兩個政策頁與 iPhone 入口頁都要 200＋noindex、標題、
# 繞過快取的參數、404／5xx／連線失敗／內容不對都以 10、20、40、80、160 秒退避重試、重試用完紅燈、參數錯誤；
# 正式資料的網頁版打開時多讀四樣（首頁、整理時間、整份資料、一個場地頁），資料是舊的也要紅燈。
# 執行：bash scripts/quality/check-pages-live.test.sh（CI 的 app job 也會跑）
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

BASE='https://example-user.github.io/Ya4/'
SHA='0123456789abcdef0123456789abcdef01234567'
TOKEN="${SHA:0:12}-777" # 網址後面加的：commit 前 12 碼-執行編號

# 回應內容
mkdir -p "$tmp/bodies"
NOINDEX='<meta name="robots" content="noindex, nofollow" />'
printf '<html><head>%s<title>攤販人生</title></head><body>app</body></html>' "$NOINDEX" >"$tmp/bodies/index"
printf '<html><head>%s<title>隱私權政策｜攤販人生</title></head><body>policy</body></html>' "$NOINDEX" >"$tmp/bodies/policy"
printf '<html><head><title>隱私權政策｜攤販人生</title></head><body>policy</body></html>' >"$tmp/bodies/policy-no-noindex"
printf '<html><head>%s<title>內容政策｜攤販人生</title></head><body>content</body></html>' "$NOINDEX" >"$tmp/bodies/content"
printf '<html><head>%s<title>打開攤販人生</title></head><body>open</body></html>' "$NOINDEX" >"$tmp/bodies/open"
# 單頁應用的 404.html（GitHub Pages 找不到路徑時回這個）：有 noindex，但標題是 App 的
cp "$tmp/bodies/index" "$tmp/bodies/spa404"
# 正式資料的網頁版（ADR-0022）
meta() { # meta <幾小時前整理的>
  printf '{"format":1,"generatedAt":"%s","venues":2,"sample":"abcdef01"}' "$(date -u -d "-$1 hours" +%Y-%m-%dT%H:%M:%S.123Z)"
}
meta 0 >"$tmp/bodies/meta"
meta 25 >"$tmp/bodies/meta-old"
echo '{"format":1}' >"$tmp/bodies/meta-broken"
printf '{"format":1,"venues":[]}' >"$tmp/bodies/data-plain"
gzip -c "$tmp/bodies/data-plain" >"$tmp/bodies/data"
printf '<html><head>%s<title>甲市場｜攤販人生</title><meta property="og:title" content="甲市場" /></head></html>' "$NOINDEX" >"$tmp/bodies/venue"

# App 的網址設定（正常＝和部署網址一致）
CONTENT_OK="export const CONTENT_POLICY_URL = '${BASE}content-policy/';"
PRIVACY_OK="export const PRIVACY_POLICY_URL = '${BASE}privacy/';"
printf '%s\n%s\n' "$PRIVACY_OK" "$CONTENT_OK" >"$tmp/policies-ok.ts"
printf "export const PRIVACY_POLICY_URL = 'https://example.com/privacy/';\n%s\n" "$CONTENT_OK" >"$tmp/policies-other.ts"
printf "export const SORTING_POLICY = [];\n" >"$tmp/policies-missing.ts"
printf "%s\nexport const CONTENT_POLICY_URL = 'https://example.com/content-policy/';\n" "$PRIVACY_OK" >"$tmp/policies-content-other.ts"
printf '%s\n' "$PRIVACY_OK" >"$tmp/policies-content-missing.ts"

# ---- 假的 curl：依計畫檔逐次回應，記下網址 ----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -u
n=$(( $(cat "$FAKE_DIR/n" 2>/dev/null || echo 0) + 1 ))
echo "$n" >"$FAKE_DIR/n"
out=''; url=''
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w | --connect-timeout | --max-time) shift 2 ;;
    https://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
echo "$url" >>"$FAKE_DIR/urls"
# 計畫檔第 n 行：<curl 結束碼> <HTTP 狀態碼> <回應內容的檔名>；超過行數就重複最後一行
line="$(sed -n "${n}p" "$FAKE_PLAN")"
[ -n "$line" ] || line="$(tail -n 1 "$FAKE_PLAN")"
read -r rc code body <<<"$line"
if [ "$rc" != 0 ]; then
  echo "curl: ($rc) Could not resolve host" >&2
  printf '000'
  exit "$rc"
fi
cp "$FAKE_BODIES/$body" "$out"
printf '%s' "$code"
EOF
cat >"$tmp/bin/sleep" <<'EOF'
#!/usr/bin/env bash
echo "$1" >>"$FAKE_DIR/sleeps"
EOF
chmod +x "$tmp/bin/curl" "$tmp/bin/sleep"

# run <計畫（每行一次回應）> [網站網址] [policies 檔] [正式版網址] → 結束碼存在 $code，輸出在 $tmp/out
run() {
  rm -rf "$tmp/fake"
  mkdir -p "$tmp/fake"
  printf '%s\n' "$1" >"$tmp/fake/plan"
  : >"$tmp/fake/summary"
  FAKE_DIR="$tmp/fake" FAKE_PLAN="$tmp/fake/plan" FAKE_BODIES="$tmp/bodies" PATH="$tmp/bin:$PATH" \
    POLICIES_FILE="${3:-$tmp/policies-ok.ts}" GITHUB_SHA="$SHA" GITHUB_RUN_ID=777 GITHUB_STEP_SUMMARY="$tmp/fake/summary" \
    bash "$here/check-pages-live.sh" "${2-$BASE}" "${4-}" >"$tmp/out" 2>&1
  code=$?
  calls=$(cat "$tmp/fake/n" 2>/dev/null || echo 0)
}
has() { grep -qF -- "$1" "$tmp/out"; }
sleeps_are() { [ "$(tr '\n' ' ' <"$tmp/fake/sleeps" 2>/dev/null)" = "$1" ]; }
no_sleep() { [ ! -s "$tmp/fake/sleeps" ]; }
url_n() { sed -n "${1}p" "$tmp/fake/urls"; }
OK_ALL='0 200 index
0 200 policy
0 200 content
0 200 open'

# ---- 成功 ----
run "$OK_ALL"
check "成功：結束碼 0" [ "$code" -eq 0 ]
check "成功：讀四頁" bash -c '[ "$1" -eq 4 ]' _ "$calls"
check "成功：不等待" no_sleep
check "成功：先讀首頁（加繞過快取的參數）" [ "$(url_n 1)" = "${BASE}?deploy=${TOKEN}" ]
check "成功：再讀政策頁" [ "$(url_n 2)" = "${BASE}privacy/?deploy=${TOKEN}" ]
check "成功：說明政策頁標題正確" has "✓ 隱私權政策頁：${BASE}privacy/ 回 200、有 noindex、標題正確（第 1 次嘗試）"
check "成功：寫進執行摘要" grep -qF "✓ 隱私權政策頁：${BASE}privacy/" "$tmp/fake/summary"
check "成功：最後讀內容政策頁" [ "$(url_n 3)" = "${BASE}content-policy/?deploy=${TOKEN}" ]
check "成功：說明內容政策頁標題正確" has "✓ 內容政策頁：${BASE}content-policy/ 回 200、有 noindex、標題正確（第 1 次嘗試）"
check "成功：內容政策頁也寫進執行摘要" grep -qF "✓ 內容政策頁：${BASE}content-policy/" "$tmp/fake/summary"
check "成功：最後讀 iPhone 入口頁" [ "$(url_n 4)" = "${BASE}open/?deploy=${TOKEN}" ]
check "成功：說明入口頁標題正確" has "✓ iPhone 入口頁：${BASE}open/ 回 200、有 noindex、標題正確（第 1 次嘗試）"
check "成功：入口頁也寫進執行摘要" grep -qF "✓ iPhone 入口頁：${BASE}open/" "$tmp/fake/summary"
check "成功：最後一行說兩個政策與入口頁都檢查過" has '部署後檢查通過：App 的隱私權政策與內容政策網址、iPhone 入口頁都開得到正確的頁面'

# ---- 網址沒有結尾斜線也一樣 ----
run "$OK_ALL" 'https://example-user.github.io/Ya4'
check "沒有結尾斜線：結束碼 0" [ "$code" -eq 0 ]
check "沒有結尾斜線：政策頁網址正確" [ "$(url_n 2)" = "${BASE}privacy/?deploy=${TOKEN}" ]
check "沒有結尾斜線：內容政策頁網址正確" [ "$(url_n 3)" = "${BASE}content-policy/?deploy=${TOKEN}" ]
check "沒有結尾斜線：入口頁網址正確" [ "$(url_n 4)" = "${BASE}open/?deploy=${TOKEN}" ]

# ---- App 的網址和部署網址不一致：不連網就擋 ----
run "$OK_ALL" "$BASE" "$tmp/policies-other.ts"
check "網址不一致：失敗" [ "$code" -eq 1 ]
check "網址不一致：說明要改哪裡" has 'src/constants/policies.ts 的 PRIVACY_POLICY_URL'
check "網址不一致：提醒 App Store Connect" has 'App Store Connect'
check "網址不一致：不連網" [ "$calls" -eq 0 ]
check "網址不一致：寫進執行摘要" grep -qF 'App 的隱私權政策網址和網站不一致' "$tmp/fake/summary"
run "$OK_ALL" "$BASE" "$tmp/policies-missing.ts"
check "讀不到 App 的網址：失敗" [ "$code" -eq 1 ]
check "讀不到 App 的網址：說明" has '找不到 PRIVACY_POLICY_URL'
run "$OK_ALL" "$BASE" "$tmp/policies-content-other.ts"
check "內容政策網址不一致：失敗" [ "$code" -eq 1 ]
check "內容政策網址不一致：說明要改哪裡" has 'src/constants/policies.ts 的 CONTENT_POLICY_URL'
check "內容政策網址不一致：不提 App Store Connect（那裡只登記隱私權政策）" bash -c '! grep -qF "App Store Connect" "$1"' _ "$tmp/out"
check "內容政策網址不一致：不連網" [ "$calls" -eq 0 ]
check "內容政策網址不一致：寫進執行摘要" grep -qF 'App 的內容政策網址和網站不一致' "$tmp/fake/summary"
run "$OK_ALL" "$BASE" "$tmp/policies-content-missing.ts"
check "讀不到 App 的內容政策網址：失敗" [ "$code" -eq 1 ]
check "讀不到 App 的內容政策網址：說明" has '找不到 CONTENT_POLICY_URL'

# ---- 剛部署完：政策頁先 404（CDN 上的舊內容），之後正常 ----
run "0 200 index
0 404 spa404
0 200 policy
0 200 content
0 200 open"
check "404 後成功：結束碼 0" [ "$code" -eq 0 ]
check "404 後成功：等 10 秒" sleeps_are '10 '
check "404 後成功：說明第 1 次的原因" has '隱私權政策頁 第 1 次沒有成功（HTTP 404），10 秒後再試'
check "404 後成功：第 2 次嘗試" has '標題正確（第 2 次嘗試）'

# ---- 連線失敗、5xx 也重試 ----
run "6 000 index
0 503 index
0 200 index
0 200 policy
0 200 content
0 200 open"
check "連線失敗與 503 後成功：結束碼 0" [ "$code" -eq 0 ]
check "連線失敗與 503 後成功：退避 10、20 秒" sleeps_are '10 20 '
check "連線失敗：說明 curl 錯誤碼" has '連線失敗（curl 錯誤碼 6）'

# ---- 一直 404：重試用完紅燈 ----
run "0 200 index
0 404 spa404"
check "一直 404：失敗" [ "$code" -eq 1 ]
check "一直 404：退避 10、20、40、80、160 秒" sleeps_are '10 20 40 80 160 '
check "一直 404：首頁 1 次＋政策頁 6 次" [ "$calls" -eq 7 ]
check "一直 404：紅燈說明" has '::error title=隱私權政策頁 打不開或內容不對::試了 6 次，最後一次：HTTP 404'

# ---- 200 但內容不對 ----
run "0 200 index
0 200 spa404"
check "政策網址回的是 App 首頁：失敗" [ "$code" -eq 1 ]
check "政策網址回的是 App 首頁：說明標題不對" has '標題不對（不是隱私權政策頁）'
run "0 200 index
0 200 policy-no-noindex"
check "政策頁沒有 noindex：失敗" [ "$code" -eq 1 ]
check "政策頁沒有 noindex：說明" has '頁面沒有 noindex'
run "0 200 policy-no-noindex"
check "首頁一直沒有 noindex：失敗" [ "$code" -eq 1 ]
check "首頁一直沒有 noindex：說明是首頁" has '::error title=網站首頁 打不開或內容不對::'
check "首頁一直沒有 noindex：不讀政策頁" bash -c '! grep -qE "privacy/|content-policy/" "$1"' _ "$tmp/fake/urls"

# ---- 內容政策頁：剛部署完先 404，之後正常 ----
run "0 200 index
0 200 policy
0 404 spa404
0 200 content
0 200 open"
check "內容政策頁 404 後成功：結束碼 0" [ "$code" -eq 0 ]
check "內容政策頁 404 後成功：等 10 秒" sleeps_are '10 '
check "內容政策頁 404 後成功：說明第 1 次的原因" has '內容政策頁 第 1 次沒有成功（HTTP 404），10 秒後再試'

# ---- 內容政策網址回的是別的頁（例如隱私權政策）：重試用完紅燈 ----
run "0 200 index
0 200 policy
0 200 policy"
check "內容政策網址回的是隱私權政策：失敗" [ "$code" -eq 1 ]
check "內容政策網址回的是隱私權政策：說明標題不對" has '標題不對（不是內容政策頁）'
check "內容政策網址回的是隱私權政策：首頁、隱私權各 1 次＋內容政策 6 次" [ "$calls" -eq 8 ]
check "內容政策網址回的是隱私權政策：紅燈說明" has '::error title=內容政策頁 打不開或內容不對::試了 6 次'

# ---- iPhone 入口頁：剛部署完先 404，之後正常；一直回 App 首頁（public/open 沒進打包）就紅燈 ----
run "0 200 index
0 200 policy
0 200 content
0 404 spa404
0 200 open"
check "入口頁 404 後成功：結束碼 0" [ "$code" -eq 0 ]
check "入口頁 404 後成功：等 10 秒" sleeps_are '10 '
check "入口頁 404 後成功：說明第 1 次的原因" has 'iPhone 入口頁 第 1 次沒有成功（HTTP 404），10 秒後再試'
run "0 200 index
0 200 policy
0 200 content
0 200 spa404"
check "入口頁回的是 App 首頁：失敗" [ "$code" -eq 1 ]
check "入口頁回的是 App 首頁：說明標題不對" has '標題不對（不是iPhone 入口頁）'
check "入口頁回的是 App 首頁：前三頁各 1 次＋入口頁 6 次" [ "$calls" -eq 9 ]
check "入口頁回的是 App 首頁：紅燈說明" has '::error title=iPhone 入口頁 打不開或內容不對::試了 6 次'

# ---- 正式資料的網頁版打開時 ----
LIVE="${BASE}app/"
LIVE_ALL="$OK_ALL
0 200 index
0 200 meta
0 200 data
0 200 venue"
run "$LIVE_ALL" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "正式版：結束碼 0" [ "$code" -eq 0 ]
check "正式版：讀八樣" [ "$calls" -eq 8 ]
check "正式版：首頁" [ "$(url_n 5)" = "${LIVE}?deploy=${TOKEN}" ]
check "正式版：整理時間" [ "$(url_n 6)" = "${LIVE}data/meta.json?deploy=${TOKEN}" ]
check "正式版：整份資料讀壓縮好的那一份" [ "$(url_n 7)" = "${LIVE}data/venues.json.gz?deploy=${TOKEN}" ]
check "正式版：場地頁用整理時間那個檔裡寫的場地" [ "$(url_n 8)" = "${LIVE}venue/abcdef01/?deploy=${TOKEN}" ]
check "正式版：說明" has "✓ 正式版的整理時間：${LIVE}data/meta.json 回 200、內容正確（第 1 次嘗試）"

run "$OK_ALL
0 200 index
0 200 meta-old
0 200 meta
0 200 data-plain
0 200 venue" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "整理時間先讀到昨天的快取：等一下再讀" [ "$code" -eq 0 ]
check "整理時間先讀到昨天的快取：說明原因" has '正式版的整理時間 第 1 次沒有成功（資料還是舊的'
check "伺服器先把整份資料解開了才給：也算對" has "✓ 正式版的整份資料"

run "$OK_ALL
0 200 index
0 200 meta-old" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "一直是昨天的資料：紅燈" [ "$code" -eq 1 ]
check "一直是昨天的資料：說明" has '::error title=正式版的整理時間 打不開或內容不對::試了 6 次，最後一次：資料還是舊的'
run "$OK_ALL
0 200 index
0 200 meta-broken" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "整理時間看不懂：紅燈" has '看不懂整理時間'
run "$OK_ALL
0 200 index
0 200 meta
0 200 spa404" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "整份資料回的是網頁：紅燈" [ "$code" -eq 1 ]
check "整份資料回的是網頁：說明" has '不是資料檔'
run "$OK_ALL
0 200 index
0 200 meta
0 200 data
0 200 spa404" "$BASE" "$tmp/policies-ok.ts" "$LIVE"
check "場地頁沒有 LINE 預覽：紅燈" has '標題不對（不是正式版的場地頁）'
run "$LIVE_ALL" "$BASE" "$tmp/policies-ok.ts" 'https://example-user.github.io/other/app/'
check "正式版網址和網站不一致：失敗" [ "$code" -eq 1 ]
check "正式版網址和網站不一致：說明要改哪裡" has 'src/constants/webLive.ts 的 WEB_LIVE_URL'
check "正式版網址和網站不一致：不連網" [ "$calls" -eq 0 ]

# ---- 參數錯誤 ----
run "$OK_ALL" ''
check "沒有網址：結束碼 2" [ "$code" -eq 2 ]
run "$OK_ALL" 'http://example-user.github.io/Ya4/'
check "http 網址：結束碼 2" [ "$code" -eq 2 ]
check "參數錯誤：不連網" [ "$calls" -eq 0 ]

echo "check-pages-live：通過 $passed 項、失敗 $failed 項"
[ "$failed" -eq 0 ]
