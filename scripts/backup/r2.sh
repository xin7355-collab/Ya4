#!/usr/bin/env bash
# Cloudflare R2 上的備份操作（rclone）：
#   bash scripts/backup/r2.sh upload <加密備份檔>   上傳到 daily/，再確認真的在上面
#   bash scripts/backup/r2.sh prune                 刪除超過 35 天的舊備份（至少留 7 份，規則見 prune-plan.sh）
#   bash scripts/backup/r2.sh latest <存到哪>       下載最新一份（還原演練用）
#
# 為什麼這樣寫：
# - 金鑰只經環境變數（RCLONE_CONFIG_R2_*）交給 rclone，不出現在指令參數（ps 與紀錄都看不到）。
# - no_check_bucket：只限單一 bucket 的 R2 token 沒有「列出／建立 bucket」權限，不加會 403。
# - 失敗時把常見的 R2 錯誤翻成「下一步做什麼」；網路錯誤由 rclone 自己重試（--retries，含退避）。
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
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENV_AUTH=false \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?需要 R2_ACCESS_KEY_ID}" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?需要 R2_SECRET_ACCESS_KEY}" \
  RCLONE_CONFIG_R2_ENDPOINT="$endpoint" RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
dir="r2:$bucket/daily"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

rc() { # rc <rclone 參數…>：失敗時翻譯錯誤並結束。訊息印到標準錯誤：標準輸出是 lsf 的清單，混進去會被當成檔名
  if ! rclone "$@" --retries 4 --low-level-retries 10 --retries-sleep 5s 2>"$log"; then
    cat "$log" >&2
    if grep -q 'NoSuchBucket' "$log"; then
      echo "::error title=找不到 R2 bucket::R2 裡沒有名為 $bucket 的 bucket。請在 Cloudflare R2 建立這個名稱（一字不差）的 bucket。" >&2
    elif grep -qE 'InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized' "$log"; then
      echo "::error title=R2 金鑰不對::R2_ACCESS_KEY_ID 或 R2_SECRET_ACCESS_KEY 錯了。請重新建立 R2 API 權杖，把兩個值更新到 GitHub Secrets。" >&2
    elif grep -qE 'AccessDenied|403' "$log"; then
      echo "::error title=R2 金鑰沒有權限::這組 R2 API 權杖不能存取 $bucket。建立權杖時權限要選 Object Read & Write，並套用到 $bucket。" >&2
    elif grep -qiE 'no such host|i/o timeout|connection refused|dial tcp' "$log"; then
      echo "::error title=連不上 R2::R2_ACCOUNT_ID 可能貼錯（要 32 個英文數字的帳戶 ID），或網路暫時不通，請稍後再試。" >&2
    else
      echo "::error title=R2 操作失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含金鑰與資料內容）。" >&2
    fi
    exit 1
  fi
}
backups() { rc lsf "$dir/" --files-only | { grep -E '^vendorlife-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.gpg$' || true; } | sort; }

case "$cmd" in
  upload)
    file="${2:?用法：r2.sh upload <加密備份檔>}"
    name="$(basename "$file")"
    rc copyto "$file" "$dir/$name"
    if ! backups | grep -qxF "$name"; then
      echo "::error title=上傳後找不到備份::rclone 回報成功，但 R2 上沒有 daily/$name。請把這次的 Actions 紀錄給 Claude 看。"
      exit 1
    fi
    echo "✓ 已上傳到 R2：daily/$name"
    ;;
  prune)
    list="$(backups)"
    total="$(printf '%s' "$list" | grep -c . || true)"
    doomed="$(printf '%s\n' "$list" | bash "$here/prune-plan.sh" "$(date -u +%s)")"
    removed=0
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      rc deletefile "$dir/$f"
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
    rc copyto "$dir/$name" "$dest"
    echo "✓ 下載最新備份：daily/$name（$(du -h "$dest" | cut -f1)）"
    ;;
  *)
    echo "用法：r2.sh upload <檔案>｜prune｜latest <存到哪>" >&2
    exit 2
    ;;
esac
