#!/usr/bin/env bash
# 把目前的 App 推送到 EAS Update 的 preview 分支（示意資料版推到 preview-demo），讓 iPhone 的 Expo Go 直接打開（創辦人不需要電腦）。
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
#
# 用法：EXPO_TOKEN=… [EAS_BRANCH=preview|preview-demo] [EXPO_PUBLIC_SUPABASE_URL=… EXPO_PUBLIC_SUPABASE_ANON_KEY=…] bash scripts/app/eas-update.sh
set -euo pipefail

EAS_CLI="${EAS_CLI:-eas-cli@27.11.0}"
branch="${EAS_BRANCH:-preview}"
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
npx --yes "$EAS_CLI" update --branch "$branch" --environment preview --platform ios \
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
if [ -z "$update_id" ]; then
  echo "::error title=推送結果看不懂::eas update 成功結束，但沒有回傳 iOS 更新 ID。請把紀錄給 Claude 看。"
  exit 1
fi
# Expo 官方的 QR 服務：slug=exp 代表給 Expo Go（而不是 development build）；拿不到就用已知格式
go_url="$(curl -fsS --max-time 15 --retry 3 --retry-delay 2 "https://qr.expo.dev/eas-update?slug=exp&updateId=$update_id&format=url" || true)"
[ -n "$go_url" ] || go_url="exp://u.expo.dev/update/$update_id"

{
  echo "## 已推送到 Expo Go"
  echo
  echo "- 資料：$mode_label"
  echo "- 推送分支：$branch"
  echo "- 版本說明：$message"
  echo "- runtime：$runtime；更新群組：\`$group_id\`"
  echo
  echo "### 在 iPhone 打開"
  echo "1. iPhone 安裝 Expo Go，並登入和 EXPO_TOKEN 同一個 Expo 帳號。"
  echo "2. 用 Safari 打開下面這個連結（長按複製後貼到網址列），iPhone 會問要不要用 Expo Go 開啟："
  echo
  echo "\`$go_url\`"
  if [ "$branch" = preview-demo ]; then
    echo
    echo "這是**示意資料版**：只用來在 iPhone 上驗收畫面，場地都是假的、不能登入管理員；每一頁上方有「目前顯示示意資料」。"
    echo "收藏與快取和正式版分開存。平常用的正式版連結不變。"
  fi
} >>"$summary"
echo "✓ 已推送 iOS 更新 $update_id（$mode_label）"
echo "Expo Go 連結：$go_url"
