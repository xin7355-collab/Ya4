#!/usr/bin/env bash
# check-entry-links.sh — 入口頁（public/open/index.html）的每一顆按鈕，現在按下去打不打得開、是不是給那一版 Expo Go 的。
#
# 為什麼：eas-update.sh 只驗「剛推的那個頻道＋runtime」。入口頁還有別的按鈕（Expo Go 換版後改按的、示意資料版），
#   那一版沒推過、或推成別的 SDK 時，按下去是一整頁英文錯誤，要等創辦人按了才知道（ADR-0013 補充：Expo Go 換版）。
# 做法：照 Expo Go 的方式向 u.expo.dev 要每顆按鈕的 manifest（只讀），看有沒有可以打開的更新、
#   更新的 SDK 和按鈕標的 data-sdk 是不是同一版（Expo Go 只打得開和自己同一個 SDK 的 App）。
#   - 第一顆（打開最新版）打不開或 SDK 不對：紅燈，創辦人現在就打不開。
#   - 其他按鈕：警告。平常用不到，但要按的時候會打不開。
#   - 連不上 Expo、5xx：等 5、10、20 秒各再試一次，還是不行只警告（下次推送再驗）。
# 只印按鈕名稱、runtime、SDK、HTTP 狀態與更新 ID，都是公開資訊。
#
# 用法：bash scripts/app/check-entry-links.sh [入口頁檔案]
# 結束碼：0 沒有紅燈；1 第一顆按鈕打不開；2 入口頁讀不懂
# 離線自我測試：bash scripts/app/check-entry-links.test.sh（假的 curl 與 sleep；CI 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
page="${1:-$here/../../public/open/index.html}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# 每顆按鈕一行（頁面上一顆按鈕寫在同一行；拆成多行時數目對不起來，下面會停）
grep -oE '<a [^>]*href="exp://[^"]+"[^>]*>[^<]+</a>' "$page" >"$tmp/links" 2>/dev/null
want="$(grep -oE 'href="exp://' "$page" 2>/dev/null | wc -l)"
if [ "$want" -eq 0 ] || [ "$(wc -l <"$tmp/links")" -ne "$want" ]; then
  echo "::error title=入口頁讀不懂::$page 裡找不到按鈕，或按鈕沒有寫在同一行。改了入口頁的寫法時，這支腳本要一起改。"
  exit 2
fi

attr() { sed -nE "s/.* $1=\"([^\"]*)\".*/\1/p" <<<"$2"; }

# 結果寫進 $verdict（ok＝打得開；bad＝打不開或 SDK 不對；unknown＝這次驗不到）與 $line（給人看的一句話）
check_link() { # check_link <名稱> <連結> <按鈕標的 SDK>
  local name="$1" href="$2" sdk="$3" http='' delay found id
  local runtime="${href#*runtime-version=}"
  runtime="${runtime%%&*}"
  for delay in 0 5 10 20; do
    if [ "$delay" -gt 0 ]; then sleep "$delay"; fi
    : >"$tmp/manifest"
    http="$(curl -sS --max-time 20 -H 'expo-platform: ios' -H 'expo-protocol-version: 1' \
      -H 'accept: multipart/mixed,application/expo+json,application/json' \
      -o "$tmp/manifest" -w '%{http_code}' "https://${href#exp://}&platform=ios" 2>/dev/null || true)"
    case "$http" in 2?? | 4??) break ;; esac
  done
  found="$(grep -aoE '"sdkVersion":"[0-9]+' "$tmp/manifest" | head -n 1 | grep -oE '[0-9]+$')"
  id="$(grep -aoE '"id":"[0-9a-f-]{36}"' "$tmp/manifest" | head -n 1 | cut -d'"' -f4)"
  case "$http" in
    2??)
      if ! grep -aq '"launchAsset"' "$tmp/manifest"; then
        verdict=bad
        line="✗ 「$name」：這一版還沒推過（runtime $runtime 沒有可以打開的更新）"
      elif [ -z "$found" ]; then
        verdict=unknown
        line="⚠ 「$name」：有更新，但看不出是哪個 SDK（runtime $runtime）"
      elif [ "$found" != "$sdk" ]; then
        verdict=bad
        line="✗ 「$name」：推到 runtime $runtime 的是 SDK $found，按鈕寫的是給 SDK $sdk 的 Expo Go"
      else
        verdict=ok
        line="✓ 「$name」：打得開（SDK $found、runtime $runtime、更新 ${id:-？}）"
      fi
      ;;
    4??)
      verdict=bad
      line="✗ 「$name」：打不開（runtime $runtime，Expo 回 $http）"
      ;;
    *)
      verdict=unknown
      line="⚠ 「$name」：這次沒驗到（連不上 Expo 的伺服器）"
      ;;
  esac
}

{
  echo
  echo "### 入口頁的每一顆按鈕"
} >>"$summary"
code=0
first=1
while IFS= read -r a; do
  name="$(sed -E 's/<[^>]+>//g' <<<"$a")"
  check_link "$name" "$(attr href "$a" | sed 's/&amp;/\&/g')" "$(attr data-sdk "$a")"
  echo "$line"
  echo "- $line" >>"$summary"
  if [ "$verdict" = bad ] && [ "$first" -eq 1 ]; then
    echo "::error title=「$name」現在打不開::${line#✗ }。創辦人從入口頁打不開 App，請把紀錄給 Claude 看。"
    code=1
  elif [ "$verdict" != ok ]; then
    echo "::warning title=入口頁有按鈕沒確認到::${line#* }"
  fi
  first=0
done <"$tmp/links"
exit "$code"
