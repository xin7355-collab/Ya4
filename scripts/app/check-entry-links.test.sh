#!/usr/bin/env bash
# check-entry-links.sh 的離線自我測試：假的 curl（代替 u.expo.dev）與 sleep（不真的等）放在 PATH 最前面，不連網。
# 執行：bash scripts/app/check-entry-links.test.sh（CI 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

# 假的 curl：看網址的 runtime＋頻道決定回什麼。FAKE_REPLIES 是「runtime/頻道=回應」用空白隔開，
# 回應可以用逗號列好幾個（依序，用完重複最後一個）：
#   sdk58／sdk59＝200、有那個 SDK 的更新；nosdk＝200、有更新但沒寫 SDK；none＝200、沒有更新（directive）；
#   404；503；down＝連不上（印 000、結束碼 7）
cat >"$tmp/bin/curl" <<'FAKE'
#!/usr/bin/env bash
out=""
url=""
prev=""
for a in "$@"; do
  if [ "$prev" = "-o" ]; then out="$a"; fi
  case "$a" in https://*) url="$a" ;; esac
  prev="$a"
done
printf '%s\n' "$url" >>"$FAKE_LOG"
param() { printf '%s' "$url" | sed -n "s/.*[?&]$1=\([^&]*\).*/\1/p"; }
key="$(param runtime-version)/$(param channel-name)"
n="$(grep -cF -- "runtime-version=$(param runtime-version)&channel-name=$(param channel-name)&" "$FAKE_LOG")"
steps=()
for pair in $FAKE_REPLIES; do
  if [ "${pair%%=*}" = "$key" ]; then IFS=',' read -r -a steps <<<"${pair#*=}"; fi
done
i=$((n - 1))
if [ "$i" -ge "${#steps[@]}" ]; then i=$((${#steps[@]} - 1)); fi
reply="${steps[$i]:-404}"
manifest() { # manifest <SDK 欄位>：EAS 回的是 multipart，前後有分隔行
  printf -- '--formdata\r\ncontent-disposition: form-data; name="manifest"\r\n\r\n{"id":"0a1b2c3d-1111-2222-3333-444444444444","runtimeVersion":"x","launchAsset":{"key":"k"},"extra":{"expoClient":{"name":"a"%s}}}\r\n--formdata--\r\n' "$1" >"$out"
}
case "$reply" in
  sdk*) manifest ",\"sdkVersion\":\"${reply#sdk}.0.0\""; printf '200' ;;
  nosdk) manifest ''; printf '200' ;;
  none) printf -- '--formdata\r\ncontent-disposition: form-data; name="directive"\r\n\r\n{"type":"noUpdateAvailable"}\r\n--formdata--\r\n' >"$out"; printf '200' ;;
  404) printf '{"error":"not found"}' >"$out"; printf '404' ;;
  503) printf 'oops' >"$out"; printf '503' ;;
  down) printf '000'; echo 'curl: (7) Failed to connect' >&2; exit 7 ;;
esac
FAKE
cat >"$tmp/bin/sleep" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$1" >>"$FAKE_SLEEPS"
FAKE
chmod +x "$tmp/bin/curl" "$tmp/bin/sleep"

# 測試用的入口頁：三顆按鈕，數字固定，不跟著真的入口頁改（真的那一頁在最後另外讀一次）
cat >"$tmp/page.html" <<'HTML'
<!-- 說明裡的 exp://u.expo.dev/update/<更新 ID> 不是按鈕 -->
<a class="button primary" data-sdk="58" href="exp://u.expo.dev/PROJECT?runtime-version=1.0.0&amp;channel-name=preview">打開最新版</a>
<a class="button secondary" data-sdk="59" href="exp://u.expo.dev/PROJECT?runtime-version=1.1.0&amp;channel-name=preview">換版後按這個</a>
<a class="button secondary" data-sdk="58" href="exp://u.expo.dev/PROJECT?runtime-version=1.0.0&amp;channel-name=preview-demo">打開示意資料版</a>
HTML

passed=0
failed=0
check() {
  local name="$1"
  shift
  if "$@"; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    echo "✗ $name"
    sed 's/^/    | /' "$tmp/out"
  fi
}
run() { # run <回應> [入口頁檔案]
  : >"$tmp/log"
  : >"$tmp/sleeps"
  : >"$tmp/summary"
  PATH="$tmp/bin:$PATH" FAKE_REPLIES="$1" FAKE_LOG="$tmp/log" FAKE_SLEEPS="$tmp/sleeps" GITHUB_STEP_SUMMARY="$tmp/summary" \
    bash "$here/check-entry-links.sh" "${2:-$tmp/page.html}" >"$tmp/out" 2>&1
  code=$?
}
has() { grep -qF -- "$1" "$tmp/out"; }
lacks() { ! grep -qF -- "$1" "$tmp/out"; }
line_is() { [ "$(sed -n "$1p" "$tmp/out")" = "$2" ]; }
in_summary() { grep -qxF -- "$1" "$tmp/summary"; }
sleeps_are() { [ "$(paste -sd' ' "$tmp/sleeps")" = "$1" ]; }
asked() { [ "$(wc -l <"$tmp/log")" -eq "$1" ]; }

ALL='1.0.0/preview=sdk58 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
run "$ALL"
check "三顆都打得開：成功" [ "$code" -eq 0 ]
check "三顆都打得開：第一顆寫 SDK、runtime、更新 ID" \
  line_is 1 '✓ 「打開最新版」：打得開（SDK 58、runtime 1.0.0、更新 0a1b2c3d-1111-2222-3333-444444444444）'
check "三顆都打得開：第二顆是新的 SDK 與 runtime" \
  line_is 2 '✓ 「換版後按這個」：打得開（SDK 59、runtime 1.1.0、更新 0a1b2c3d-1111-2222-3333-444444444444）'
check "三顆都打得開：示意資料版看自己的頻道" has '✓ 「打開示意資料版」：打得開（SDK 58、runtime 1.0.0'
check "三顆都打得開：沒有警告也沒有錯誤" lacks '::'
check "三顆都打得開：各問一次、不用等" asked 3
check "三顆都打得開：結果寫進執行摘要" in_summary '- ✓ 「換版後按這個」：打得開（SDK 59、runtime 1.1.0、更新 0a1b2c3d-1111-2222-3333-444444444444）'
check "要的是按鈕那條連結（&amp; 還原、https、iOS）" \
  grep -qxF 'https://u.expo.dev/PROJECT?runtime-version=1.0.0&channel-name=preview&platform=ios' "$tmp/log"

run '1.0.0/preview=sdk59 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "新 SDK 推到舊 runtime（蓋掉打開最新版）：紅燈" [ "$code" -eq 1 ]
check "新 SDK 推到舊 runtime：說出兩邊的 SDK" has '✗ 「打開最新版」：推到 runtime 1.0.0 的是 SDK 59，按鈕寫的是給 SDK 58 的 Expo Go'
check "新 SDK 推到舊 runtime：標成錯誤" has '::error title=「打開最新版」現在打不開::'

run '1.0.0/preview=404 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "第一顆打不開（404）：紅燈" [ "$code" -eq 1 ]
check "第一顆打不開（404）：寫 Expo 回的狀態" has '✗ 「打開最新版」：打不開（runtime 1.0.0，Expo 回 404）'
check "第一顆打不開（404）：不用重試，其他按鈕照樣看" asked 3

run '1.0.0/preview=none 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "第一顆的 runtime 沒有更新（200 但沒有可以打開的）：紅燈" [ "$code" -eq 1 ]
check "第一顆的 runtime 沒有更新：說還沒推過" has '這一版還沒推過（runtime 1.0.0 沒有可以打開的更新）'

run '1.0.0/preview=sdk58 1.1.0/preview=404 1.0.0/preview-demo=404'
check "只有其他按鈕打不開：不算失敗" [ "$code" -eq 0 ]
check "只有其他按鈕打不開：每一顆都警告" [ "$(grep -c '^::warning' "$tmp/out")" -eq 2 ]
check "只有其他按鈕打不開：警告寫出是哪一顆" has '::warning title=入口頁有按鈕沒確認到::「換版後按這個」：打不開（runtime 1.1.0，Expo 回 404）'

run '1.0.0/preview=sdk58 1.1.0/preview=sdk58 1.0.0/preview-demo=sdk58'
check "第二顆推成舊的 SDK：警告（還沒到要按的時候）" has '✗ 「換版後按這個」：推到 runtime 1.1.0 的是 SDK 58'
check "第二顆推成舊的 SDK：不算失敗" [ "$code" -eq 0 ]

run '1.0.0/preview=down,503,sdk58 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "一開始連不上、後來好了：成功" [ "$code" -eq 0 ]
check "一開始連不上：等 5、10 秒再試" sleeps_are '5 10'

run '1.0.0/preview=down 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "一直連不上：不算失敗（不是 App 的問題）" [ "$code" -eq 0 ]
check "一直連不上：說沒驗到，不當成功" has '⚠ 「打開最新版」：這次沒驗到（連不上 Expo 的伺服器）'
check "一直連不上：試滿 4 次" sleeps_are '5 10 20'

run '1.0.0/preview=nosdk 1.1.0/preview=sdk59 1.0.0/preview-demo=sdk58'
check "看不出 SDK：說出來" has '⚠ 「打開最新版」：有更新，但看不出是哪個 SDK（runtime 1.0.0）'
check "看不出 SDK：標成警告，不當成功" has '::warning title=入口頁有按鈕沒確認到::「打開最新版」：有更新，但看不出是哪個 SDK'
check "看不出 SDK：不算失敗" [ "$code" -eq 0 ]

printf '<p>沒有按鈕</p>\n' >"$tmp/empty.html"
run "$ALL" "$tmp/empty.html"
check "頁面上沒有按鈕：停止" [ "$code" -eq 2 ]
printf '<a class="button" data-sdk="58"\n  href="exp://u.expo.dev/PROJECT?runtime-version=1.0.0&amp;channel-name=preview">打開最新版</a>\n' >"$tmp/split.html"
run "$ALL" "$tmp/split.html"
check "按鈕拆成兩行、讀不出來：停止，不默默略過" [ "$code" -eq 2 ]
check "按鈕讀不出來：沒有去問 Expo" asked 0
run "$ALL" "$tmp/missing.html"
check "檔案不存在：停止" [ "$code" -eq 2 ]

# 真的入口頁：每顆按鈕都讀得出名稱、SDK、連結（該回哪個 SDK 直接從頁面上的 data-sdk 讀，換版時不用改這裡）
REAL="$(sed -nE 's/.* data-sdk="([0-9]+)" href="[^"]*runtime-version=([0-9.]+)&amp;channel-name=([a-z-]+)".*/\2\/\3=sdk\1/p' "$root/public/open/index.html" | paste -sd' ')"
run "$REAL" "$root/public/open/index.html"
check "真的入口頁：成功" [ "$code" -eq 0 ]
check "真的入口頁：每顆按鈕都問了一次" asked "$(grep -c 'href="exp://' "$root/public/open/index.html")"
check "真的入口頁：第一顆是「打開最新版」" has '「打開最新版」：打得開'
check "真的入口頁：每顆的 SDK 都對得起來（沒有警告）" lacks '::'

echo "入口頁按鈕檢查自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
