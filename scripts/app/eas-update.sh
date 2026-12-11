#!/usr/bin/env bash
# 把目前的 App 推送到 EAS Update 的 preview 頻道（示意資料版推到 preview-demo），讓 iPhone 的 Expo Go 直接打開（創辦人不需要電腦）。
#
# 為什麼這樣做（決策見 docs/adr/0013-app-delivery-expo-go.md）：
# - 管理員登入只在 iOS／Android（ADR-0003）；EAS Update 推送的是 JS 打包，原生模組沿用 Expo Go 內建的。
# - runtimeVersion 用 appVersion 規則：EAS CLI 原始碼註明 Expo Go 從 SDK 49 起支援載入這種更新。
# - --environment 是 SDK 55 起的必填參數（伺服器端環境變數）；我們的公開值由 public-env.sh 經環境變數傳入。
# - 只打包 iOS：創辦人用 iPhone；Android 版之後要用再加。
# - 輸出只有公開資訊（專案、更新 ID、Expo Go 連結）；EXPO_TOKEN 只經環境變數交給 eas-cli。
# - 示意資料版（EAS_BRANCH=preview-demo，iPhone 實機驗收用，ADR-0013 補充）一定不能帶 Supabase 公開值：
#   帶了就是第二個連正式資料的版本，而且畫面上不會有「目前顯示示意資料」的提醒。
#   公開值只由 GitHub Secrets 經 public-env.sh 傳入；EAS 網站上不要設 EXPO_PUBLIC_SUPABASE_* 環境變數
#   （--environment 會把它們帶進打包，這支腳本看不到）。
# - 用頻道推送、給「固定連結」（ADR-0013 補充：固定連結）。以前每次只給 exp://u.expo.dev/update/<更新 ID>：
#   那條連結只會打開那一版，Expo Go「最近開過」記住的也是它，創辦人就一直看到舊版
#   （2026-12-11 的截圖還是早就拿掉的「臺中市（試點）」）。固定連結
#   exp://u.expo.dev/<專案 ID>?runtime-version=<runtime>&channel-name=<頻道> 每次打開都向伺服器要這個頻道的最新版。
#   頻道和分支同名（preview／preview-demo）：頻道不存在時 eas update --channel 會建立頻道、接上同名分支
#   （eas-cli 27.11.0 的 getBranchFromChannelNameAndCreateAndLinkIfNotExistsAsync），以前推到這個分支的更新都還在。
# - 推送後用同一組參數向 u.expo.dev 要 manifest，確認固定連結現在打開的就是剛推的這一版：
#   要到別版或打不開就停止（紅燈：創辦人會看到舊版）；連不上 Expo 只警告（這一版已經推上去，下次推送再驗）。
#   CDN 可能還沒換新，等 5、10、20、40 秒各再試一次。
#
# 用法：EXPO_TOKEN=… [EAS_BRANCH=preview|preview-demo] [EXPO_PUBLIC_SUPABASE_URL=… EXPO_PUBLIC_SUPABASE_ANON_KEY=…] bash scripts/app/eas-update.sh
set -euo pipefail

EAS_CLI="${EAS_CLI:-eas-cli@27.11.0}"
branch="${EAS_BRANCH:-preview}" # 頻道名稱＝分支名稱
case "$branch" in
  preview) ;;
  preview-demo)
    if [ -n "${EXPO_PUBLIC_SUPABASE_URL:-}" ] || [ -n "${EXPO_PUBLIC_SUPABASE_ANON_KEY:-}" ]; then
      echo "::error title=示意資料版帶到了正式資料的設定::推到 preview-demo 時不能有 EXPO_PUBLIC_SUPABASE_URL／EXPO_PUBLIC_SUPABASE_ANON_KEY，這次已停止推送。請把紀錄給 Claude 看。"
      exit 1
    fi
    ;;
  *)
    echo "::error title=未知的推送分支::EAS_BRANCH 只能是 preview 或 preview-demo（收到：$branch）。"
    exit 1
    ;;
esac
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

project_id="$(jq -r '.expo.extra.eas.projectId // empty' app.json)"
update_url="$(jq -r '.expo.updates.url // empty' app.json)"
if [ -z "$project_id" ] || [ "$update_url" != "https://u.expo.dev/$project_id" ]; then
  echo "::error title=還沒建立 EAS 專案::app.json 還沒有 EAS 專案 ID 或推送網址。請先用 mode=init 執行一次，再請 Claude 把專案 ID 寫進 app.json。"
  exit 1
fi

if [ -n "${EXPO_PUBLIC_SUPABASE_URL:-}" ]; then mode_label='正式資料（連線雲端資料庫）'; else mode_label='示意資料'; fi
message="$(git log -1 --pretty=%s | cut -c1-100)"
if [ "$branch" = preview-demo ]; then message="【示意資料】$message"; fi

set +e
npx --yes "$EAS_CLI" update --channel "$branch" --environment preview --platform ios \
  --message "$message" --non-interactive --json >"$tmp/out.json" 2>"$tmp/err.log"
code=$?
set -e
if [ "$code" -ne 0 ]; then
  tail -n 40 "$tmp/err.log"
  if grep -qiE 'not logged in|unauthori[sz]ed|invalid.*token|401' "$tmp/err.log"; then
    echo "::error title=Expo 權杖無效::EXPO_TOKEN 不對或已過期。請到 expo.dev → Account settings → Access tokens 重新建立，更新 GitHub Secrets。"
  elif grep -qiE "don't have permission|not authorized|403|Entity not authorized" "$tmp/err.log"; then
    echo "::error title=Expo 帳號沒有這個專案的權限::EXPO_TOKEN 所屬的帳號不是這個 EAS 專案的擁有者。請確認權杖是用同一個 Expo 帳號建立的。"
  else
    echo "::error title=推送失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含權杖）。"
  fi
  exit "$code"
fi

update_id="$(jq -r '[.[] | select(.platform == "ios")][0].id // empty' "$tmp/out.json")"
group_id="$(jq -r '.[0].group // empty' "$tmp/out.json")"
runtime="$(jq -r '.[0].runtimeVersion // empty' "$tmp/out.json")"
pushed_branch="$(jq -r '.[0].branch // empty' "$tmp/out.json")"
if [ -z "$update_id" ] || [ -z "$runtime" ]; then
  echo "::error title=推送結果看不懂::eas update 成功結束，但沒有回傳 iOS 更新 ID 或 runtime（組不出固定連結）。請把紀錄給 Claude 看。"
  exit 1
fi
if [ -n "$pushed_branch" ] && [ "$pushed_branch" != "$branch" ]; then
  # 頻道被改成指到別的分支（例如在 expo.dev 網站上調過）：固定連結照樣打開這個頻道的最新版，只是和設計不同
  echo "::warning title=頻道指到別的分支::頻道 $branch 現在指到分支 $pushed_branch（設計是同名分支）。固定連結照樣打開最新版；要改回來請 Claude 處理。"
fi

# 這一版的連結（只會打開這一版，除錯用）。Expo 官方的 QR 服務：slug=exp 代表給 Expo Go；拿不到就用已知格式
go_url="$(curl -fsS --max-time 15 --retry 3 --retry-delay 2 "https://qr.expo.dev/eas-update?slug=exp&updateId=$update_id&format=url" || true)"
[ -n "$go_url" ] || go_url="exp://u.expo.dev/update/$update_id"

# 固定連結（永遠打開這個頻道的最新版）。public/open/index.html 寫的是同一個格式（Jest openAppPage.test.ts 對照 app.json）；
# 官方 QR 服務算出來的不一樣就警告、兩條都印出來，照官方的改。
stable_url="exp://u.expo.dev/$project_id?runtime-version=$runtime&channel-name=$branch"
qr_stable="$(curl -fsS --max-time 15 --retry 3 --retry-delay 2 "https://qr.expo.dev/eas-update?slug=exp&projectId=$project_id&runtimeVersion=$runtime&channel=$branch&format=url" || true)"
if [ -n "$qr_stable" ] && [ "$qr_stable" != "$stable_url" ]; then
  echo "::warning title=固定連結的格式和 Expo 官方不同::我們的：$stable_url；Expo QR 服務：$qr_stable。請 Claude 對照後一起改這支腳本與 public/open/index.html。"
fi

# 驗證固定連結：latest＝打開的就是這一版；stale＝打開別版；http_4xx＝打不開；unreached＝連不上 Expo（只警告）
manifest_url="https://u.expo.dev/$project_id?runtime-version=$runtime&channel-name=$branch&platform=ios"
verify=unreached
for delay in 0 5 10 20 40; do
  if [ "$delay" -gt 0 ]; then sleep "$delay"; fi
  http="$(curl -sS --max-time 20 -H 'expo-platform: ios' -H 'expo-protocol-version: 1' \
    -H 'accept: multipart/mixed,application/expo+json,application/json' \
    -o "$tmp/manifest.txt" -w '%{http_code}' "$manifest_url" 2>"$tmp/manifest.err" || true)"
  case "$http" in
    200)
      if grep -qF "$update_id" "$tmp/manifest.txt"; then verify=latest; break; fi
      verify=stale
      ;;
    4??) verify="http_$http" ;;
    *) ;; # 000（連不上）、5xx（Expo 暫時出錯）：再試，不改判斷
  esac
done
case "$verify" in
  latest) verify_line="✓ 已確認：固定連結現在打開的就是這一版。" ;;
  unreached) verify_line="⚠ 這次沒驗到固定連結（連不上 Expo 的伺服器）；這一版已經推上去，下次推送會再驗。" ;;
  stale) verify_line="✗ 固定連結打開的不是這一版（等了 75 秒還是別版）。" ;;
  *) verify_line="✗ 固定連結打不開（Expo 回 ${verify#http_}）。" ;;
esac

pages_url=""
if [ -n "${GITHUB_REPOSITORY:-}" ]; then
  owner="${GITHUB_REPOSITORY%%/*}"
  pages_url="https://${owner,,}.github.io/${GITHUB_REPOSITORY#*/}/open/"
fi

{
  echo "## 已推送到 Expo Go"
  echo
  echo "- 資料：$mode_label"
  echo "- 推送頻道：$branch（分支 ${pushed_branch:-$branch}）"
  echo "- 版本說明：$message"
  echo "- runtime：$runtime；更新群組：\`$group_id\`"
  echo
  echo "### 在 iPhone 打開（固定連結，永遠是最新版）"
  echo "1. 第一次：iPhone 安裝 Expo Go，並登入和 EXPO_TOKEN 同一個 Expo 帳號。"
  if [ -n "$pages_url" ]; then
    echo "2. 用 Safari 打開 $pages_url 按按鈕（把那頁加到主畫面，以後點圖示就好）；或把下面的固定連結貼到 Safari 網址列："
  else
    echo "2. 把下面的固定連結貼到 Safari 網址列，iPhone 會問要不要用 Expo Go 開啟："
  fi
  echo
  echo "\`$stable_url\`"
  echo
  echo "$verify_line"
  echo
  echo "- 不要從 Expo Go 首頁「最近開過」裡的舊項目進去：2026-12-11 以前給的連結只會打開當時那一版。"
  echo "- 只看這一版（除錯用）：\`$go_url\`"
  if [ "$branch" = preview-demo ]; then
    echo
    echo "這是**示意資料版**：只用來在 iPhone 上驗收畫面，場地都是假的、不能登入管理員；每一頁上方有「目前顯示示意資料」。"
    echo "收藏與快取和正式版分開存。正式版的固定連結不變。"
  fi
} >>"$summary"
echo "✓ 已推送 iOS 更新 $update_id（$mode_label）"
echo "固定連結（永遠是最新版）：$stable_url"
echo "固定連結驗證：$verify_line"
echo "這一版的連結：$go_url"

case "$verify" in
  latest | unreached) ;;
  stale)
    echo "::error title=固定連結打開的不是最新版::$manifest_url 回的不是剛推的更新 $update_id（頻道 $branch 可能指到別的分支、或伺服器還沒換新）。創辦人打開會看到舊版，請把紀錄給 Claude 看。"
    exit 1
    ;;
  *)
    echo "::error title=固定連結打不開::$manifest_url 回 ${verify#http_}。創辦人用固定連結會打不開，請把紀錄給 Claude 看。"
    exit 1
    ;;
esac
