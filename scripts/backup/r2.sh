#!/usr/bin/env bash
# Cloudflare R2 上的備份操作（GitHub runner 內建的 AWS CLI v2）：
#   bash scripts/backup/r2.sh check [read]          dump 之前先確認權杖讀得到（備份模式再試寫、試刪）
#   bash scripts/backup/r2.sh upload <加密備份檔>   上傳到 daily/，再確認檔案在上面、大小一致
#   bash scripts/backup/r2.sh prune                 刪除超過 35 天的舊備份（至少留 7 份，規則見 prune-plan.sh）
#   bash scripts/backup/r2.sh latest <存到哪>       下載最新一份（還原演練用）
#   bash scripts/backup/r2.sh today                 印出今天（台灣日期）已有幾份備份（排程補跑判斷要不要再做一份）
#   bash scripts/backup/r2.sh coverage              寫出最近 7 天（台灣日期）哪幾天沒有備份（黃燈，不算失敗）
#
# 為什麼用 AWS CLI 而不是 rclone：Ubuntu 套件庫的 rclone 1.60 上傳後會用 HEAD ?versionId= 讀回檔案資訊，
# R2 不支援而回 501，rclone 就把成功的上傳當成失敗（2026-12-02 實測：PUT 200、HEAD ?versionId 501）。
# AWS CLI 是 runner 內建、持續更新，不必另外安裝；同一把權杖實測寫入、刪除都成功。
# - 金鑰只經環境變數（AWS_ACCESS_KEY_ID／AWS_SECRET_ACCESS_KEY）交給 AWS CLI，不出現在指令參數。
# - checksum 設為 when_required：AWS CLI 2.23 起預設會加新的 checksum 標頭，Cloudflare 文件建議這樣設定以免 R2 不支援。
# - 網路錯誤由 AWS CLI 自己重試（standard 模式，最多 5 次、指數退避）；權限或設定錯誤直接翻成下一步。
# 需要的環境變數：R2_ACCOUNT_ID、R2_ACCESS_KEY_ID、R2_SECRET_ACCESS_KEY、R2_BUCKET。
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

cmd="${1:-}"
here="$(cd "$(dirname "$0")" && pwd)"
bucket="${R2_BUCKET:?需要 R2_BUCKET}"
if ! endpoint="$(bash "$here/r2-endpoint.sh")"; then
  printf '%s\n' "$endpoint"
  exit 1
fi
export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?需要 R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?需要 R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION=auto AWS_EC2_METADATA_DISABLED=true AWS_PAGER=''
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required
export AWS_RETRY_MODE=standard AWS_MAX_ATTEMPTS=5
# runner 上若有其他 AWS 設定，不要混進來
unset AWS_PROFILE AWS_SESSION_TOKEN
tmp="$(mktemp -d)"
log="$tmp/err"
trap 'rm -rf "$tmp"' EXIT

try_aws() { # 執行 AWS CLI（標準輸出照常），錯誤訊息存到 $log；回傳 AWS CLI 的結束碼
  aws --endpoint-url "$endpoint" "$@" 2>"$log"
}
denied() { grep -qE 'AccessDenied|Forbidden|\(403\)' "$log"; }
explain() { # 把 $log 裡常見的 R2 錯誤翻成下一步。訊息印到標準錯誤：標準輸出是清單資料，混進去會被當成檔名
  cat "$log" >&2
  if grep -q 'NoSuchBucket' "$log"; then
    echo "::error title=找不到 R2 bucket::R2 裡沒有名為 $bucket 的 bucket。請在 Cloudflare R2 建立這個名稱（一字不差）的 bucket。" >&2
  elif grep -qE 'InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized|Credential access key' "$log"; then
    echo "::error title=R2 金鑰不對::R2_ACCESS_KEY_ID 或 R2_SECRET_ACCESS_KEY 錯了。請重新建立 R2 API 權杖，把兩個值更新到 GitHub Secrets。" >&2
  elif denied; then
    echo "::error title=R2 金鑰沒有權限::這組 R2 API 權杖不能存取 $bucket。建立權杖時權限要選 Object Read & Write，並套用到 $bucket。" >&2
  elif grep -q 'NotImplemented' "$log"; then
    echo "::error title=R2 不支援這個請求::這是程式和 R2 的相容性問題，不是你的設定。請把這次的 Actions 紀錄給 Claude 看。" >&2
  elif grep -qiE 'Could not connect to the endpoint|Connect timeout|Name or service not known|EndpointConnectionError' "$log"; then
    echo "::error title=連不上 R2::R2_ACCOUNT_ID 可能貼錯（要 32 個英文數字的帳戶 ID），或網路暫時不通，請稍後再試。" >&2
  else
    echo "::error title=R2 操作失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含金鑰與資料內容）。" >&2
  fi
}
aws_ok() { # aws_ok <AWS CLI 參數…>：失敗時翻譯錯誤並結束
  try_aws "$@" || {
    explain
    exit 1
  }
}
list_json() { aws_ok s3api list-objects-v2 --bucket "$bucket" --prefix "$1" --output json; }
backups() { # daily/ 底下認得的備份檔名（不含 daily/），由舊到新
  list_json daily/ | jq -r '.Contents // [] | .[].Key | sub("^daily/"; "")' |
    { grep -E '^vendorlife-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.gpg$' || true; } | sort
}

case "$cmd" in
  check)
    # 在 dump 之前先試讀、（備份模式再）試寫試刪：設定錯時 30 秒內就失敗，而且分得出是哪一種
    # （2026-12-02 第一次正式備份就是等 dump 跑完、上傳時才被拒絕）。
    # 用法：r2.sh check（讀＋寫＋刪，backup 模式）｜r2.sh check read（只讀，還原演練）
    if ! try_aws s3api list-objects-v2 --bucket "$bucket" --prefix daily/ --max-items 1 --output json >/dev/null; then
      if denied; then
        cat "$log" >&2
        echo "::error title=R2 權杖讀不到 $bucket::權杖沒有套用到名為 $bucket 的 bucket，或 bucket 名稱不是一字不差的 $bucket。請到 Cloudflare R2 確認 bucket 名稱，再重建權杖：範圍選「僅套用至特定儲存桶」並勾選 $bucket，權限選「物件讀取和寫入」。" >&2
      else
        explain
      fi
      exit 1
    fi
    if [ "${2:-}" = read ]; then
      echo "✓ R2 權杖讀得到 $bucket"
      exit 0
    fi
    probe="checks/write-check-$(date -u +%Y%m%dT%H%M%SZ)"
    printf 'ok\n' >"$tmp/probe"
    if ! try_aws s3api put-object --bucket "$bucket" --key "$probe" --body "$tmp/probe" >/dev/null; then
      if denied; then
        cat "$log" >&2
        echo "::error title=R2 權杖沒有寫入權限::權杖讀得到 $bucket 但不能寫入，權限多半選成了「物件唯讀」。請重建權杖，權限選「物件讀取和寫入」（Object Read & Write）。" >&2
      else
        explain
      fi
      exit 1
    fi
    # 連同以前留下的試寫檔一起刪（只動 checks/，絕不碰 daily/）
    list_json checks/ | jq -r '.Contents // [] | .[].Key' >"$tmp/checks"
    cleaned=0
    while IFS= read -r key; do
      [[ "$key" == checks/* ]] || continue
      aws_ok s3api delete-object --bucket "$bucket" --key "$key" >/dev/null
      cleaned=$((cleaned + 1))
    done <"$tmp/checks"
    echo "✓ R2 權杖可以讀、寫、刪 $bucket（清掉試寫檔 $cleaned 個）"
    ;;
  upload)
    file="${2:?用法：r2.sh upload <加密備份檔>}"
    name="$(basename "$file")"
    aws_ok s3api put-object --bucket "$bucket" --key "daily/$name" --body "$file" >/dev/null
    size="$(list_json daily/ | jq -r --arg k "daily/$name" '.Contents // [] | .[] | select(.Key == $k) | .Size')"
    if [ -z "$size" ]; then
      echo "::error title=上傳後找不到備份::AWS CLI 回報成功，但 R2 上沒有 daily/$name。請把這次的 Actions 紀錄給 Claude 看。"
      exit 1
    fi
    if [ "$size" != "$(wc -c <"$file" | tr -d ' ')" ]; then
      echo "::error title=上傳後大小不符::R2 上的 daily/$name 是 $size 位元組，和本機的加密檔不同，可能上傳不完整。請重跑一次。"
      exit 1
    fi
    echo "✓ 已上傳到 R2：daily/$name（$size 位元組，大小一致）"
    ;;
  prune)
    list="$(backups)"
    total="$(printf '%s' "$list" | grep -c . || true)"
    doomed="$(printf '%s\n' "$list" | bash "$here/prune-plan.sh" "$(date -u +%s)")"
    removed=0
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      aws_ok s3api delete-object --bucket "$bucket" --key "daily/$f" >/dev/null
      removed=$((removed + 1))
    done <<<"$doomed"
    echo "✓ R2 上原有 $total 份備份，刪除 $removed 份超過 35 天的舊檔，剩 $((total - removed)) 份"
    ;;
  latest)
    dest="${2:?用法：r2.sh latest <存到哪>}"
    name="$(backups | tail -n 1)"
    if [ -z "$name" ]; then
      echo "::error title=R2 裡還沒有備份::daily/ 底下沒有任何備份檔。先執行一次 backup 模式，再做還原演練。"
      exit 1
    fi
    aws_ok s3api get-object --bucket "$bucket" --key "daily/$name" "$dest" >/dev/null
    echo "✓ 下載最新備份：daily/$name（$(du -h "$dest" | cut -f1)）"
    ;;
  today)
    # GitHub 的排程會晚好幾個小時、也會整次略過，備份一天排 3 次；補跑時今天已經有備份就不再做一份（規則見 backup-days.sh）
    n="$(backups | bash "$here/backup-days.sh" "$(date -u +%s)" 1 | cut -f2)"
    echo "${n:-0}"
    ;;
  coverage)
    # 每次備份都寫一次：被 GitHub 略過、三次都沒跑成的日子原本是無聲無息的（全部綠燈），這裡讓它變成黃燈
    days="$(backups | bash "$here/backup-days.sh" "$(date -u +%s)" 7)"
    if [ -z "$days" ]; then
      msg="R2 裡還沒有備份。"
      echo "::warning title=R2 裡還沒有備份::daily/ 底下沒有任何備份檔。請把這次的 Actions 紀錄給 Claude 看。"
    else
      total="$(printf '%s\n' "$days" | grep -c .)"
      # 用 awk 串日期：paste -d 的分隔字只認單一位元組，「、」會被拆壞
      missing="$(printf '%s\n' "$days" | awk -F '\t' '$2 == 0 { out = out (out == "" ? "" : "、") $1 } END { print out }')"
      if [ -z "$missing" ]; then
        msg="✓ 最近 $total 天（台灣日期）每天都有備份"
      else
        gap="$(printf '%s\n' "$days" | awk -F '\t' '$2 == 0' | grep -c .)"
        msg="最近 $total 天（台灣日期）有 $gap 天沒有備份：$missing"
        echo "::warning title=有 $gap 天沒有備份::$missing（台灣日期）沒有備份，多半是 GitHub 略過了排程，不用處理（同一個日期會在這裡列 7 天）。有連著 2 天以上沒有備份，請把這次的紀錄給 Claude 看。"
      fi
    fi
    echo "$msg"
    if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '### 最近的備份\n\n%s\n' "$msg" >>"$GITHUB_STEP_SUMMARY"; fi
    ;;
  *)
    echo "用法：r2.sh check [read]｜upload <檔案>｜prune｜latest <存到哪>｜today｜coverage" >&2
    exit 2
    ;;
esac
