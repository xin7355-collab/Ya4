#!/usr/bin/env bash
# Cloudflare R2 上的備份操作（rclone）：
#   bash scripts/backup/r2.sh check [read]          dump 之前先確認權杖讀得到（備份模式再試寫、試刪）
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
# acl=private、region=auto 照 Cloudflare 官方的 rclone 設定範例：rclone 上傳時一定會帶 X-Amz-Acl 標頭，
# R2 只接受 private，沒設定時 R2 回 NotImplemented（2026-12-02 第一次正式備份實際遇到）
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENV_AUTH=false \
  RCLONE_CONFIG_R2_ACL=private RCLONE_CONFIG_R2_REGION=auto \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?需要 R2_ACCESS_KEY_ID}" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?需要 R2_SECRET_ACCESS_KEY}" \
  RCLONE_CONFIG_R2_ENDPOINT="$endpoint" RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
dir="r2:$bucket/daily"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

try_rclone() { # 執行 rclone，錯誤訊息存到 $log；回傳 rclone 的結束碼
  rclone "$@" --retries 4 --low-level-retries 10 --retries-sleep 5s 2>"$log"
}
denied() { grep -qE 'AccessDenied|403' "$log"; }
explain() { # 把 $log 裡常見的 R2 錯誤翻成下一步。訊息印到標準錯誤：標準輸出是 lsf 的清單，混進去會被當成檔名
  cat "$log" >&2
  if grep -q 'NoSuchBucket' "$log"; then
    echo "::error title=找不到 R2 bucket::R2 裡沒有名為 $bucket 的 bucket。請在 Cloudflare R2 建立這個名稱（一字不差）的 bucket。" >&2
  elif grep -qE 'InvalidAccessKeyId|SignatureDoesNotMatch|Unauthorized' "$log"; then
    echo "::error title=R2 金鑰不對::R2_ACCESS_KEY_ID 或 R2_SECRET_ACCESS_KEY 錯了。請重新建立 R2 API 權杖，把兩個值更新到 GitHub Secrets。" >&2
  elif denied; then
    echo "::error title=R2 金鑰沒有權限::這組 R2 API 權杖不能存取 $bucket。建立權杖時權限要選 Object Read & Write，並套用到 $bucket。" >&2
  elif grep -q 'NotImplemented' "$log"; then
    echo "::error title=R2 不支援這個請求::這是程式和 R2 的相容性問題，不是你的設定。請把這次的 Actions 紀錄給 Claude 看。" >&2
  elif grep -qiE 'no such host|i/o timeout|connection refused|dial tcp' "$log"; then
    echo "::error title=連不上 R2::R2_ACCOUNT_ID 可能貼錯（要 32 個英文數字的帳戶 ID），或網路暫時不通，請稍後再試。" >&2
  else
    echo "::error title=R2 操作失敗::請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含金鑰與資料內容）。" >&2
  fi
}
rc() { # rc <rclone 參數…>：失敗時翻譯錯誤並結束
  try_rclone "$@" || {
    explain
    exit 1
  }
}
backups() { rc lsf "$dir/" --files-only | { grep -E '^vendorlife-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.gpg$' || true; } | sort; }

case "$cmd" in
  check)
    # 在 dump 之前先試讀、（備份模式再）試寫試刪：權限不足時 30 秒內就失敗，而且分得出是哪一種設定錯，
    # 不必等 dump 跑完才在上傳時才知道（2026-12-02 第一次正式備份就是在上傳時才被拒絕）。
    # 用法：r2.sh check（讀＋寫＋刪，backup 模式）｜r2.sh check read（只讀，還原演練）
    if ! try_rclone lsf "$dir/" --files-only >/dev/null; then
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
    probe="r2:$bucket/checks/write-check-$(date -u +%Y%m%dT%H%M%SZ)"
    if ! printf 'ok\n' | try_rclone rcat "$probe"; then
      if denied; then
        cat "$log" >&2
        echo "::error title=R2 權杖沒有寫入權限::權杖讀得到 $bucket 但不能寫入，權限多半選成了「物件唯讀」。請重建權杖，權限選「物件讀取和寫入」（Object Read & Write）。" >&2
      elif grep -q 'NotImplemented' "$log"; then
        # rclone 只說 Not Implemented；R2 的回應本文會寫明是哪個標頭或功能不支援。
        # 再試一次並只擷取回應裡的 <Code>／<Message>（--dump 也會印請求標頭，這裡全部丟掉，不會印出金鑰）
        { printf 'ok\n' | rclone rcat "$probe" --retries 1 --low-level-retries 1 --dump responses 2>&1 || true; } |
          grep -oE '<Code>[^<]*</Code>|<Message>[^<]*</Message>' | sort -u | sed 's/^/R2 回應：/' >&2 || true
        # 暫時診斷（找到原因後移除）：只印請求方法、路徑與狀態碼，不印標頭（不含 Host、Authorization）
        { printf 'ok\n' | rclone rcat "$probe" --retries 1 --low-level-retries 1 -vv --dump headers 2>&1 || true; } |
          grep -oE '(GET|PUT|HEAD|POST|DELETE) /[^ ]* HTTP/1\.1|HTTP/[0-9.]+ [0-9]{3} [A-Za-z ]+' | sed 's/^/診斷 rclone：/' >&2 || true
        # 暫時診斷：同一把權杖改用 runner 內建的 AWS CLI 寫入（照 Cloudflare 文件關掉預設的 checksum 標頭）
        diag_key="checks/aws-check-$(date -u +%Y%m%dT%H%M%SZ)"
        printf 'ok\n' >"$log.body"
        aws --version >&2 || true
        if AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto \
          AWS_REQUEST_CHECKSUM_CALCULATION=when_required AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
          AWS_EC2_METADATA_DISABLED=true AWS_PAGER='' \
          aws --endpoint-url "$endpoint" s3api put-object --bucket "$bucket" --key "$diag_key" --body "$log.body" >/dev/null 2>"$log.aws"; then
          echo "診斷 AWS CLI：寫入成功" >&2
          AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" AWS_DEFAULT_REGION=auto AWS_EC2_METADATA_DISABLED=true AWS_PAGER='' \
            aws --endpoint-url "$endpoint" s3api delete-object --bucket "$bucket" --key "$diag_key" >/dev/null 2>&1 &&
            echo "診斷 AWS CLI：刪除成功" >&2 || echo "診斷 AWS CLI：刪除失敗" >&2
        else
          sed 's/^/診斷 AWS CLI：/' "$log.aws" | grep -v 'r2.cloudflarestorage.com' >&2 || true
        fi
        explain
      else
        explain
      fi
      exit 1
    fi
    rc deletefile "$probe"
    echo "✓ R2 權杖可以讀、寫、刪 $bucket"
    ;;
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
    echo "用法：r2.sh check [read]｜upload <檔案>｜prune｜latest <存到哪>" >&2
    exit 2
    ;;
esac
