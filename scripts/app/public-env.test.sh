#!/usr/bin/env bash
# public-env.sh 的離線自我測試：公開金鑰的安全閘門（secret key、service_role、別的專案一律擋下）。
# 執行：bash scripts/app/public-env.test.sh（CI 的 app job 也會跑）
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

REF=abcdefghijklmnopqrst
OTHER=zyxwvutsrqponmlkjihg
jwt() { # jwt <payload JSON> → 假的 JWT（簽章不重要，只看內容）
  local body
  body="$(printf '%s' "$1" | base64 | tr '+/' '-_' | tr -d '=\n')"
  printf 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.%s.signature' "$body"
}
run() { # run <公開金鑰> [專案代碼] → 結束碼存在 $code
  SUPABASE_PUBLIC_KEY="$1" SUPABASE_PROJECT_REF="${2-$REF}" bash "$here/public-env.sh" >"$tmp/out" 2>"$tmp/err"
  code=$?
}
out_is() { [ "$(cat "$tmp/out")" = "$1" ]; }
err_has() { grep -qF -- "$1" "$tmp/err"; }
no_out() { [ ! -s "$tmp/out" ]; }

PUB='sb_publishable_AbCdEf123_xyz'
run "$PUB"
check "Publishable key：通過" [ "$code" -eq 0 ]
check "Publishable key：印出網址與金鑰" out_is "$(printf 'EXPO_PUBLIC_SUPABASE_URL=https://%s.supabase.co\nEXPO_PUBLIC_SUPABASE_ANON_KEY=%s' "$REF" "$PUB")"

ANON="$(jwt "{\"iss\":\"supabase\",\"ref\":\"$REF\",\"role\":\"anon\"}")"
run "$ANON"
check "舊式 anon JWT（同專案）：通過" [ "$code" -eq 0 ]
check "舊式 anon JWT：金鑰原樣輸出" grep -qxF "EXPO_PUBLIC_SUPABASE_ANON_KEY=$ANON" "$tmp/out"

reject() { # reject <說明> <預期標題> <金鑰> [專案代碼]
  run "$3" "${4-$REF}"
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：錯誤標題「$2」" err_has "::error title=$2::"
  check "$1：標準輸出不能有任何東西（不會寫進 GITHUB_ENV）" no_out
}
# 假的 secret key 在執行時才拼起來：原文寫進檔案會被 CI 的金鑰掃描（sb_secret_ 後接 10 字以上）當成真的金鑰擋下
FAKE_SECRET="sb_""secret_DoNotShip_123"
reject "Secret key" "貼到的是 Secret key，不能放進 App" "$FAKE_SECRET"
reject "service_role JWT" "貼到的是 service_role key，不能放進 App" "$(jwt "{\"ref\":\"$REF\",\"role\":\"service_role\"}")"
reject "別的專案的 anon JWT" "公開金鑰是另一個專案的" "$(jwt "{\"ref\":\"$OTHER\",\"role\":\"anon\"}")"
reject "看不懂的 JWT" "公開金鑰格式不對" "eyJ.not-base64!!.sig"
reject "亂貼的字串" "公開金鑰格式不對" "my-password-123"
reject "中間有空白" "公開金鑰裡有空白或換行" "sb_publishable_abc def"
reject "專案代碼格式錯" "專案代碼格式不對" "$PUB" "https://x.supabase.co"
reject "沒設專案代碼" "缺少專案代碼" "$PUB" ""

run ""
check "沒設定公開金鑰：結束碼 0（還沒設定＝安靜等）" [ "$code" -eq 0 ]
check "沒設定公開金鑰：提醒用示意資料打包" err_has "::notice title=這次用示意資料打包::"
check "沒設定公開金鑰：不輸出任何環境變數" no_out

echo "公開金鑰閘門自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
