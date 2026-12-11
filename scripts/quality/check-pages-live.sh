#!/usr/bin/env bash
# check-pages-live.sh — 網頁預覽部署到 GitHub Pages 之後，從 GitHub 的機器實際讀網站（pages.yml 的最後一個 job）。
#
# 為什麼需要：建置時的檢查只看得到打包輸出（inject-noindex、jest privacyPolicy／contentPolicy／openAppPage.test.ts）；真正發佈出去的網址
# （repo 名稱決定的 /Ya4 子路徑、日後的自訂網域）要部署完才知道。App 的「隱私權政策」「內容政策」與 App Store 登記的
# 隱私權政策網址都連到這裡：網址錯了或頁面不見，使用者與審查人員都會開到錯誤頁，其他檢查卻全是綠燈。
# 創辦人在 iPhone 打開 App 的入口頁 /open/（ADR-0013 補充：固定連結）也在這裡：頁面不見，他就只剩 Expo Go「最近開過」的舊版。
#
# 檢查：
# 1. App 裡的政策網址（src/constants/policies.ts）＝ 這次部署的網址：
#    PRIVACY_POLICY_URL ＝ <網站網址>privacy/、CONTENT_POLICY_URL ＝ <網站網址>content-policy/
#    （改了網域或 repo 名稱卻忘了改 App，這裡紅燈；不連網就先比對）
# 2. 首頁、兩個政策頁與 iPhone 入口頁都回 200、都有 noindex；政策頁與入口頁的 <title> 正確
# 3. 剛部署完 CDN 可能還是舊內容：網址加 ?deploy=<commit> 繞過快取；任何一種失敗（網路錯誤、404、5xx、內容不對）
#    都以 10／20／40／80／160 秒指數退避重試（404 也重試：部署前有人開過，舊的 404 可能還在 CDN 上），每頁最多約 5 分鐘
#
# 用法：bash scripts/quality/check-pages-live.sh <網站網址>     例：https://xin7355-collab.github.io/Ya4/
# 環境變數（測試用）：POLICIES_FILE 覆寫 policies.ts 的位置；GITHUB_SHA 當作快取參數（GitHub Actions 自帶）
# 結束碼：0 全部通過；1 網站或政策頁有問題（訊息寫明下一步）；2 參數錯誤
# 離線自我測試：bash scripts/quality/check-pages-live.test.sh（假的 curl 與 sleep；CI 的 app job 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
policies="${POLICIES_FILE:-$here/../../src/constants/policies.ts}"
backoff=(10 20 40 80 160)
NOINDEX='<meta name="robots" content="noindex, nofollow"'

base="${1:-}"
if ! [[ "$base" =~ ^https://[A-Za-z0-9.-]+(/[^[:space:]?#]*)?$ ]]; then
  echo "用法：bash scripts/quality/check-pages-live.sh <網站網址（https://…）>" >&2
  exit 2
fi
[[ "$base" == */ ]] || base="$base/"

fail() { # fail <標題> <說明與下一步>
  echo "::error title=$1::$2"
  [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '### ❌ %s\n\n%s\n' "$1" "$2" >>"$GITHUB_STEP_SUMMARY"
  exit 1
}

# 1. App 的網址＝這次部署的網址（先比對，不用連網）
# check_app_url <常數名稱> <政策名稱> <網站上的網址> [另外要改的地方]
check_app_url() {
  local name="$1" label="$2" expected="$3" also="${4:-}" app_url
  app_url="$(grep -oE "$name = '[^']+'" "$policies" 2>/dev/null | head -n 1 | sed -E "s/^[^']*'([^']+)'$/\1/")"
  if [ -z "$app_url" ]; then
    fail "讀不到 App 的${label}網址" "在 $policies 找不到 $name。改了檔名或寫法的話，這支腳本要一起改。"
  fi
  if [ "$app_url" != "$expected" ]; then
    fail "App 的${label}網址和網站不一致" "App 開的是 $app_url，這次部署的${label}頁在 $expected。改了網域或 repo 名稱的話，請一起改 src/constants/policies.ts 的 $name${also}。"
  fi
}
privacy_url="${base}privacy/"
content_url="${base}content-policy/"
check_app_url PRIVACY_POLICY_URL 隱私權政策 "$privacy_url" '，以及 App Store Connect 的隱私權政策網址'
check_app_url CONTENT_POLICY_URL 內容政策 "$content_url"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
token="${GITHUB_SHA:-manual}"
token="${token:0:12}"

# fetch <名稱> <網址> <標題（空字串＝不檢查）>：成功印一行 ✓；重試用完仍失敗就 fail
fetch() {
  local name="$1" url="$2" title="$3"
  local attempts=$((${#backoff[@]} + 1)) attempt=0 rc code reason
  while :; do
    attempt=$((attempt + 1))
    rc=0
    code="$(curl --silent --show-error --connect-timeout 10 --max-time 30 \
      -o "$tmp/body" -w '%{http_code}' "${url}?deploy=${token}" 2>"$tmp/err")" || rc=$?
    if [ "$rc" -ne 0 ]; then
      reason="連線失敗（curl 錯誤碼 $rc）"
    elif [ "$code" != 200 ]; then
      reason="HTTP $code"
    elif ! grep -qF "$NOINDEX" "$tmp/body"; then
      reason="頁面沒有 noindex"
    elif [ -n "$title" ] && ! grep -qF "$title" "$tmp/body"; then
      reason="標題不對（不是${name}）"
    else
      echo "✓ $name：$url 回 200、有 noindex${title:+、標題正確}（第 $attempt 次嘗試）"
      [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf -- '- ✓ %s：%s\n' "$name" "$url" >>"$GITHUB_STEP_SUMMARY"
      return 0
    fi
    if [ "$attempt" -lt "$attempts" ]; then
      local wait_s="${backoff[$((attempt - 1))]}"
      echo "$name 第 $attempt 次沒有成功（$reason），$wait_s 秒後再試"
      sleep "$wait_s"
      continue
    fi
    fail "$name 打不開或內容不對" "試了 $attempt 次，最後一次：$reason（$url）。請到 repo 的 Settings → Pages 確認網站已發佈；一直失敗就把這次 Actions 紀錄給 Claude 看。"
  done
}

fetch "網站首頁" "$base" ""
fetch "隱私權政策頁" "$privacy_url" '<title>隱私權政策｜攤販人生</title>'
fetch "內容政策頁" "$content_url" '<title>內容政策｜攤販人生</title>'
fetch "iPhone 入口頁" "${base}open/" '<title>打開攤販人生</title>'
echo "部署後檢查通過：App 的隱私權政策與內容政策網址、iPhone 入口頁都開得到正確的頁面"
