#!/usr/bin/env bash
# eas-update.sh 的離線自我測試：推送頻道（正式版 preview／示意資料版 preview-demo）、
# 「示意資料版一定不能帶 Supabase 公開值」的閘門（ADR-0013 補充），以及固定連結與推送後的驗證（ADR-0013 補充：固定連結）。
# 用假的 npx（代替 eas-cli）、curl（代替 Expo 的 QR 服務與 u.expo.dev）、sleep（不真的等）放在 PATH 最前面：
# 不連網、不需要 EXPO_TOKEN。
# 在暫存的 git 倉庫裡跑（app.json 從 repo 複製）：腳本拿最新 commit 的標題當版本說明，直接在 repo 跑的話，
# 結果會跟著當下的 commit 標題變——2026-12-04 標題含「示意資料版」就讓正式版的檢查誤判失敗。
# 執行：bash scripts/app/eas-update.test.sh（CI 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

UPDATE_ID='11111111-2222-3333-4444-555555555555'
PROJECT_ID="$(jq -r '.expo.extra.eas.projectId' "$root/app.json")"

# 假的 npx：每個參數記一行，回傳 eas update --json 的格式。
# branch 預設等於 --channel（頻道接同名分支）；FAKE_BRANCH 模擬頻道被改指到別的分支；FAKE_RUNTIME="" 模擬沒回 runtime
cat >"$tmp/bin/npx" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$FAKE_ARGS"
channel=""
prev=""
for a in "$@"; do
  if [ "$prev" = "--channel" ]; then channel="$a"; fi
  prev="$a"
done
printf '[{"id":"11111111-2222-3333-4444-555555555555","group":"g-1","branch":"%s","runtimeVersion":"%s","platform":"ios"}]' \
  "${FAKE_BRANCH:-$channel}" "${FAKE_RUNTIME-1.0.0}"
FAKE
# 假的 curl：
# - QR 服務（updateId）：這一版的連結
# - QR 服務（projectId＋runtimeVersion＋channel）：固定連結（FAKE_QR_STABLE 模擬官方格式不同）
# - u.expo.dev 的 manifest：FAKE_MANIFEST 依序是每次回應（逗號分隔，用完就重複最後一個）：
#   latest＝200 且是剛推的更新；stale＝200 但是別版；404；down＝連不上（印 000、結束碼 7）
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
param() { printf '%s' "$url" | sed -n "s/.*[?&]$1=\([^&]*\).*/\1/p"; }
case "$url" in
  https://qr.expo.dev/*updateId=*)
    printf 'exp://u.expo.dev/update/%s' "$(param updateId)"
    ;;
  https://qr.expo.dev/*channel=*)
    if [ -n "${FAKE_QR_STABLE:-}" ]; then printf '%s' "$FAKE_QR_STABLE"; else
      printf 'exp://u.expo.dev/%s?runtime-version=%s&channel-name=%s' "$(param projectId)" "$(param runtimeVersion)" "$(param channel)"
    fi
    ;;
  https://u.expo.dev/*)
    printf '%s\n' "$url" >>"$FAKE_MANIFEST_LOG"
    n="$(wc -l <"$FAKE_MANIFEST_LOG")"
    IFS=',' read -r -a steps <<<"${FAKE_MANIFEST:-latest}"
    i=$((n - 1))
    if [ "$i" -ge "${#steps[@]}" ]; then i=$((${#steps[@]} - 1)); fi
    case "${steps[$i]}" in
      latest) printf '{"id":"11111111-2222-3333-4444-555555555555","runtimeVersion":"1.0.0"}' >"$out"; printf '200' ;;
      stale) printf '{"id":"99999999-8888-7777-6666-555555555555","runtimeVersion":"1.0.0"}' >"$out"; printf '200' ;;
      404) printf '{"error":"not found"}' >"$out"; printf '404' ;;
      down) printf '000'; echo 'curl: (7) Failed to connect' >&2; exit 7 ;;
    esac
    ;;
  *) echo "假的 curl 不認得：$url" >&2; exit 2 ;;
esac
FAKE
# 假的 sleep：記下要等幾秒，不真的等
cat >"$tmp/bin/sleep" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$1" >>"$FAKE_SLEEPS"
FAKE
chmod +x "$tmp/bin/npx" "$tmp/bin/curl" "$tmp/bin/sleep"

# 固定的 commit 標題：故意含「示意資料版」，證明正式版的檢查看的是示意資料版專屬的說明句，不會被標題騙
SUBJECT='測試提交：示意資料版的說明文字'
mkdir -p "$tmp/work"
cp "$root/app.json" "$tmp/work/app.json"
git -C "$tmp/work" -c init.defaultBranch=main init -q
git -C "$tmp/work" -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false \
  commit -q --allow-empty -m "$SUBJECT"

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
    sed 's/^/    | args: /' "$tmp/args"
    sed 's/^/    | summary: /' "$tmp/summary"
  fi
}

run() { # run [NAME=value …] → 結束碼存在 $code；呼叫端給的環境變數之外，Supabase、分支與假服務的設定一律先清掉；在暫存倉庫裡跑
  : >"$tmp/args"
  : >"$tmp/summary"
  : >"$tmp/manifest.log"
  : >"$tmp/sleeps"
  (cd "$tmp/work" && env -u EXPO_PUBLIC_SUPABASE_URL -u EXPO_PUBLIC_SUPABASE_ANON_KEY -u EAS_BRANCH \
    -u GITHUB_REPOSITORY -u FAKE_BRANCH -u FAKE_RUNTIME -u FAKE_QR_STABLE -u FAKE_MANIFEST \
    PATH="$tmp/bin:$PATH" FAKE_ARGS="$tmp/args" FAKE_MANIFEST_LOG="$tmp/manifest.log" FAKE_SLEEPS="$tmp/sleeps" \
    GITHUB_STEP_SUMMARY="$tmp/summary" "$@" \
    bash "$here/eas-update.sh") >"$tmp/out" 2>"$tmp/err"
  code=$?
}
arg_after() { awk -v k="$1" 'prev == k { print; found = 1; exit } { prev = $0 } END { if (!found) exit 1 }' "$tmp/args"; }
channel_is() { [ "$(arg_after --channel)" = "$1" ]; }
no_branch_flag() { ! grep -qxF -- '--branch' "$tmp/args"; }
message_is() { [ "$(arg_after --message)" = "$1" ]; }
summary_has() { grep -qF -- "$1" "$tmp/summary"; }
summary_line() { grep -qxF -- "$1" "$tmp/summary"; }
summary_lacks() { ! grep -qF -- "$1" "$tmp/summary"; }
out_has() { grep -qF -- "$1" "$tmp/out"; }
out_lacks() { ! grep -qF -- "$1" "$tmp/out"; }
not_pushed() { [ ! -s "$tmp/args" ]; }
manifest_tries() { [ "$(wc -l <"$tmp/manifest.log")" -eq "$1" ]; }
sleeps_are() { [ "$(paste -sd' ' "$tmp/sleeps")" = "$1" ]; }
manifest_asked() { grep -qxF -- "$1" "$tmp/manifest.log"; }

URL='EXPO_PUBLIC_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co'
KEY='EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_AbCdEf123_xyz'
STABLE="exp://u.expo.dev/$PROJECT_ID?runtime-version=1.0.0&channel-name=preview"
STABLE_DEMO="exp://u.expo.dev/$PROJECT_ID?runtime-version=1.0.0&channel-name=preview-demo"

run "$URL" "$KEY"
check "正式版（沒指定分支）：成功" [ "$code" -eq 0 ]
check "正式版：用頻道推送（--channel preview）" channel_is preview
check "正式版：不用 --branch（頻道才會建立並接上同名分支）" no_branch_flag
check "正式版：版本說明就是 commit 標題（不加【示意資料】）" message_is "$SUBJECT"
check "正式版：摘要寫正式資料" summary_line '- 資料：正式資料（連線雲端資料庫）'
check "正式版：摘要寫推送頻道與分支" summary_line '- 推送頻道：preview（分支 preview）'
check "正式版：摘要寫版本說明" summary_line "- 版本說明：$SUBJECT"
check "正式版：摘要不出現示意資料版的說明（commit 標題含「示意資料版」也一樣）" summary_lacks '這是**示意資料版**'
check "正式版：摘要有固定連結（專案 ID 來自 app.json、runtime 來自推送結果）" summary_line "\`$STABLE\`"
check "正式版：標準輸出也有固定連結" out_has "固定連結（永遠是最新版）：$STABLE"
check "正式版：摘要也留這一版的連結（除錯用）" summary_has "exp://u.expo.dev/update/$UPDATE_ID"
check "正式版：向 u.expo.dev 要的是固定連結同一組參數（iOS）" \
  manifest_asked "https://u.expo.dev/$PROJECT_ID?runtime-version=1.0.0&channel-name=preview&platform=ios"
check "正式版：第一次就拿到這一版，不用等" manifest_tries 1
check "正式版：摘要寫已確認固定連結打開的是這一版" summary_line '✓ 已確認：固定連結現在打開的就是這一版。'
check "正式版：提醒不要從「最近開過」的舊項目進去" summary_has '不要從 Expo Go 首頁「最近開過」裡的舊項目進去'
check "沒有 GITHUB_REPOSITORY（本機）：摘要不寫入口頁網址" summary_lacks 'github.io'
check "固定連結和官方 QR 服務的一樣：不警告" out_lacks '::warning title=固定連結的格式和 Expo 官方不同::'

run "$URL" "$KEY" GITHUB_REPOSITORY=Some-Owner/SomeRepo
check "GitHub 上：摘要有入口頁網址（帳號名轉小寫，GitHub Pages 的網址是小寫）" \
  summary_has 'https://some-owner.github.io/SomeRepo/open/'

run EAS_BRANCH=preview "$URL" "$KEY"
check "明確指定 preview：一樣推到 preview 頻道" channel_is preview

run EAS_BRANCH=preview-demo
check "示意資料版：成功" [ "$code" -eq 0 ]
check "示意資料版：推到 preview-demo 頻道（不蓋掉正式版）" channel_is preview-demo
check "示意資料版：版本說明是【示意資料】＋commit 標題" message_is "【示意資料】$SUBJECT"
check "示意資料版：摘要寫資料是示意資料" summary_line '- 資料：示意資料'
check "示意資料版：摘要寫推送頻道 preview-demo" summary_line '- 推送頻道：preview-demo（分支 preview-demo）'
check "示意資料版：固定連結是 preview-demo 頻道" summary_line "\`$STABLE_DEMO\`"
check "示意資料版：摘要說明這是驗收用的假資料版" summary_has '這是**示意資料版**'
check "示意資料版：標準輸出也寫示意資料" out_has '（示意資料）'

run EAS_BRANCH=preview-demo "$URL" "$KEY"
check "示意資料版帶了正式資料的網址與金鑰：停止" [ "$code" -eq 1 ]
check "示意資料版帶了正式資料：說明原因（GitHub 從標準輸出讀 ::error）" out_has '::error title=示意資料版帶到了正式資料的設定::'
check "示意資料版帶了正式資料：沒有推送" not_pushed

run EAS_BRANCH=preview-demo "$KEY"
check "示意資料版只帶了公開金鑰：也停止" [ "$code" -eq 1 ]
check "示意資料版只帶了公開金鑰：沒有推送" not_pushed

run EAS_BRANCH=preview-demo "$URL"
check "示意資料版只帶了網址：也停止" [ "$code" -eq 1 ]

run EAS_BRANCH=production "$URL" "$KEY"
check "不認得的分支：停止" [ "$code" -eq 1 ]
check "不認得的分支：說明只能用哪兩個" out_has 'EAS_BRANCH 只能是 preview 或 preview-demo'
check "不認得的分支：沒有推送" not_pushed

# 推送後的驗證：CDN 還沒換新時等一下再試
run "$URL" "$KEY" FAKE_MANIFEST=stale,stale,latest
check "一開始還是舊版、後來換新：成功" [ "$code" -eq 0 ]
check "一開始還是舊版：試了 3 次" manifest_tries 3
check "一開始還是舊版：中間先等 5 秒、再等 10 秒" sleeps_are '5 10'
check "一開始還是舊版：最後摘要寫已確認" summary_line '✓ 已確認：固定連結現在打開的就是這一版。'

run "$URL" "$KEY" FAKE_MANIFEST=stale
check "一直是舊版：停止（紅燈：創辦人會看到舊版）" [ "$code" -eq 1 ]
check "一直是舊版：試滿 5 次、總共等 75 秒" sleeps_are '5 10 20 40'
check "一直是舊版：說明原因" out_has '::error title=固定連結打開的不是最新版::'
check "一直是舊版：摘要照樣寫出固定連結與結果，方便查" summary_line '✗ 固定連結打開的不是這一版（等了 75 秒還是別版）。'

run "$URL" "$KEY" FAKE_MANIFEST=404
check "固定連結打不開（404）：停止" [ "$code" -eq 1 ]
check "固定連結打不開：說明原因與 Expo 回的狀態" out_has '::error title=固定連結打不開::'
check "固定連結打不開：摘要寫 Expo 回 404" summary_line '✗ 固定連結打不開（Expo 回 404）。'

run "$URL" "$KEY" FAKE_MANIFEST=404,latest
check "頻道剛建立、一開始 404 後來好了：成功" [ "$code" -eq 0 ]

run "$URL" "$KEY" FAKE_MANIFEST=down
check "連不上 Expo：不算失敗（這一版已經推上去）" [ "$code" -eq 0 ]
check "連不上 Expo：摘要寫沒驗到（不是默默當成功）" summary_has '⚠ 這次沒驗到固定連結'
check "連不上 Expo：也試滿 5 次" manifest_tries 5

run "$URL" "$KEY" FAKE_MANIFEST=down,stale,down
check "連不上與舊版夾雜、一次都沒拿到這一版：停止" [ "$code" -eq 1 ]

run "$URL" "$KEY" "FAKE_QR_STABLE=exp://u.expo.dev/$PROJECT_ID?channel-name=preview&runtime-version=1.0.0"
check "官方 QR 服務的固定連結格式不同：照樣成功" [ "$code" -eq 0 ]
check "官方 QR 服務的固定連結格式不同：警告並列出兩條" out_has '::warning title=固定連結的格式和 Expo 官方不同::'

run "$URL" "$KEY" FAKE_BRANCH=main
check "頻道指到別的分支：照樣成功（固定連結還是打開這個頻道的最新版）" [ "$code" -eq 0 ]
check "頻道指到別的分支：警告" out_has '::warning title=頻道指到別的分支::'
check "頻道指到別的分支：摘要寫實際的分支" summary_line '- 推送頻道：preview（分支 main）'

run "$URL" "$KEY" FAKE_RUNTIME=
check "推送結果沒有 runtime（組不出固定連結）：停止" [ "$code" -eq 1 ]
check "推送結果沒有 runtime：說明原因" out_has '::error title=推送結果看不懂::'
check "推送結果沒有 runtime：沒有去驗證" manifest_tries 0

echo "Expo Go 推送腳本自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
