#!/usr/bin/env bash
# switch.sh — Pages 工作流這一次要做什麼（ADR-0022：正式資料的網頁版）。
#
# 開關是 src/constants/webLive.ts 的 WEB_LIVE_URL：null＝關著（正式版不公開），填上網址＝打開。
#
#   怎麼觸發                          開關關著            開關打開
#   推 commit、手動選「發佈」          只發佈示意版         示意版和正式版一起發佈
#   每天的排程                        什麼都不做           重新整理正式資料，一起發佈
#   手動選「試做正式資料版（不公開）」   兩份都做，不發佈      兩份都做，不發佈
#
# 打開以前要先補好的事，沒補就紅燈、不發佈：
# - 網址要是這個 repo 的網站：https://<擁有者>.github.io/<repo>/app/（分享到 LINE 的連結用的就是它）
# - 隱私權政策、內容政策不可以還有「待補」（營運者名稱、聯絡 Email）：公開給大家用，要找得到人
#
# 用法：EVENT=<github.event_name> MODE=<手動觸發時選的> bash scripts/app/web-live/switch.sh >> "$GITHUB_OUTPUT"
#   標準輸出四行：build（要不要打包）、live（要不要做正式版）、publish（做好要不要發佈）、live_url
#   說明與錯誤印到標準錯誤（標準輸出會接到 GITHUB_OUTPUT，混進去會壞掉）
# 環境變數（測試用）：WEB_LIVE_FILE、POLICY_PAGES 覆寫要讀的檔案；GITHUB_REPOSITORY 由 GitHub Actions 自帶
# 結束碼：0 可以做；1 開關打開了但還沒準備好；2 參數不對
# 離線自我測試：bash scripts/app/web-live/switch.test.sh（CI 的 app job 也會跑）
set -euo pipefail

root="$(cd "$(dirname "$0")/../../.." && pwd)"
file="${WEB_LIVE_FILE:-$root/src/constants/webLive.ts}"
read -r -a policies <<<"${POLICY_PAGES:-$root/public/privacy/index.html $root/public/content-policy/index.html}"
TRIAL='試做正式資料版（不公開）'

usage() {
  echo "::error title=網頁版的開關讀不懂::$1" >&2
  exit 2
}
fail() {
  echo "::error title=正式資料的網頁版還不能公開::$1 這次沒有發佈，網站維持上一版。" >&2
  exit 1
}

repo="${GITHUB_REPOSITORY:-}"
[[ "$repo" =~ ^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$ ]] || usage "GITHUB_REPOSITORY 應該是 <擁有者>/<repo>。"
owner="${repo%%/*}"
expected="https://${owner,,}.github.io/${repo#*/}/app/"

# 這一行一定要是 export const WEB_LIVE_URL: string | null = null;（或 '網址';），改了寫法這裡要一起改
value="$(sed -nE "s/^export const WEB_LIVE_URL: string \| null = (null|'[^']*');\$/\1/p" "$file" 2>/dev/null || true)"
[ -n "$value" ] || usage "在 $file 找不到 WEB_LIVE_URL（null 或 '網址'）。"

on=false
if [ "$value" != null ]; then
  on=true
  [ "$value" = "'$expected'" ] || fail "WEB_LIVE_URL 應該是 '$expected'（結尾要有斜線）。"
  for page in "${policies[@]}"; do
    [ -f "$page" ] || fail "找不到 ${page#"$root"/}。"
    # 頁面上的「待補」都標了 class="todo"；檔頭註解也會提到這兩個字，所以不直接找「待補」
    if grep -qF 'class="todo"' "$page"; then
      fail "${page#"$root"/} 還有「待補」：先補上營運者名稱與聯絡 Email。"
    fi
  done
fi

case "${EVENT:-}" in
  schedule) build=$on live=$on publish=$on ;;
  push) build=true live=$on publish=true ;;
  workflow_dispatch)
    case "${MODE:-}" in
      發佈) build=true live=$on publish=true ;;
      "$TRIAL") build=true live=true publish=false ;;
      *) usage "手動觸發要選「發佈」或「$TRIAL」。" ;;
    esac
    ;;
  *) usage "不認得的觸發方式。" ;;
esac

{
  if [ "$on" = true ]; then echo "正式資料的網頁版：打開"; else echo "正式資料的網頁版：關著（不公開）"; fi
  if [ "$build" = false ]; then
    echo "每天的排程只重新整理正式資料的網頁版；開關關著，今天沒有事要做"
  elif [ "$publish" = false ]; then
    echo "這次是試做：兩份都做、都檢查，不發佈"
  fi
} >&2
printf 'build=%s\nlive=%s\npublish=%s\nlive_url=%s\n' "$build" "$live" "$publish" "$expected"
