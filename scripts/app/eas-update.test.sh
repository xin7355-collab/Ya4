#!/usr/bin/env bash
# eas-update.sh 的離線自我測試：推送分支（正式版 preview／示意資料版 preview-demo）與
# 「示意資料版一定不能帶 Supabase 公開值」的閘門（ADR-0013 補充）。
# 用假的 npx（代替 eas-cli）與 curl（代替 Expo 的 QR 服務）放在 PATH 最前面：不連網、不需要 EXPO_TOKEN。
# 在暫存的 git 倉庫裡跑（app.json 從 repo 複製）：腳本拿最新 commit 的標題當版本說明，直接在 repo 跑的話，
# 結果會跟著當下的 commit 標題變——2026-12-04 標題含「示意資料版」就讓正式版的檢查誤判失敗。
# 執行：bash scripts/app/eas-update.test.sh（CI 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"

# 假的 npx：每個參數記一行，回傳 eas update --json 的格式
cat >"$tmp/bin/npx" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" >"$FAKE_ARGS"
printf '%s' '[{"id":"11111111-2222-3333-4444-555555555555","group":"g-1","runtimeVersion":"1.0.0","platform":"ios"}]'
FAKE
# 假的 curl：QR 服務回固定的 Expo Go 連結
cat >"$tmp/bin/curl" <<'FAKE'
#!/usr/bin/env bash
printf '%s' 'exp://u.expo.dev/update/11111111-2222-3333-4444-555555555555'
FAKE
chmod +x "$tmp/bin/npx" "$tmp/bin/curl"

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
  fi
}

run() { # run [NAME=value …] → 結束碼存在 $code；呼叫端給的環境變數之外，Supabase 與分支一律先清掉；在暫存倉庫裡跑
  : >"$tmp/args"
  : >"$tmp/summary"
  (cd "$tmp/work" && env -u EXPO_PUBLIC_SUPABASE_URL -u EXPO_PUBLIC_SUPABASE_ANON_KEY -u EAS_BRANCH \
    PATH="$tmp/bin:$PATH" FAKE_ARGS="$tmp/args" GITHUB_STEP_SUMMARY="$tmp/summary" "$@" \
    bash "$here/eas-update.sh") >"$tmp/out" 2>"$tmp/err"
  code=$?
}
arg_after() { awk -v k="$1" 'prev == k { print; found = 1; exit } { prev = $0 } END { if (!found) exit 1 }' "$tmp/args"; }
branch_is() { [ "$(arg_after --branch)" = "$1" ]; }
message_is() { [ "$(arg_after --message)" = "$1" ]; }
summary_has() { grep -qF -- "$1" "$tmp/summary"; }
summary_line() { grep -qxF -- "$1" "$tmp/summary"; }
summary_lacks() { ! grep -qF -- "$1" "$tmp/summary"; }
out_has() { grep -qF -- "$1" "$tmp/out"; }
not_pushed() { [ ! -s "$tmp/args" ]; }

URL='EXPO_PUBLIC_SUPABASE_URL=https://abcdefghijklmnopqrst.supabase.co'
KEY='EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_AbCdEf123_xyz'

run "$URL" "$KEY"
check "正式版（沒指定分支）：成功" [ "$code" -eq 0 ]
check "正式版：推到 preview 分支" branch_is preview
check "正式版：版本說明就是 commit 標題（不加【示意資料】）" message_is "$SUBJECT"
check "正式版：摘要寫正式資料" summary_line '- 資料：正式資料（連線雲端資料庫）'
check "正式版：摘要寫推送分支 preview" summary_line '- 推送分支：preview'
check "正式版：摘要寫版本說明" summary_line "- 版本說明：$SUBJECT"
check "正式版：摘要不出現示意資料版的說明（commit 標題含「示意資料版」也一樣）" summary_lacks '這是**示意資料版**'
check "正式版：摘要有 Expo Go 連結" summary_has 'exp://u.expo.dev/update/11111111-2222-3333-4444-555555555555'

run EAS_BRANCH=preview "$URL" "$KEY"
check "明確指定 preview：一樣推到 preview" branch_is preview

run EAS_BRANCH=preview-demo
check "示意資料版：成功" [ "$code" -eq 0 ]
check "示意資料版：推到 preview-demo 分支（不蓋掉正式版）" branch_is preview-demo
check "示意資料版：版本說明是【示意資料】＋commit 標題" message_is "【示意資料】$SUBJECT"
check "示意資料版：摘要寫資料是示意資料" summary_line '- 資料：示意資料'
check "示意資料版：摘要寫推送分支 preview-demo" summary_line '- 推送分支：preview-demo'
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

echo "Expo Go 推送腳本自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
