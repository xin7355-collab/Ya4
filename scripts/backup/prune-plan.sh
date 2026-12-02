#!/usr/bin/env bash
# 決定 R2 上哪些舊備份要刪：從標準輸入讀檔名，印出要刪除的檔名（一行一個）。
#
# 規則（寧可多留，不可刪錯）：
# - 只認得 vendorlife-YYYYmmddTHHMMSSZ.tar.gz.gpg；格式不符的檔案一律不碰。
# - 最新的 <至少保留份數> 份無論多舊都保留：排程停了一陣子再恢復時，不會一口氣只剩一份。
# - 其餘依「檔名上的 UTC 時間」超過 <保留天數> 天才刪；不看 R2 的修改時間（重新上傳或複製會改變它）。
#
# 用法：<R2 daily/ 底下的檔名清單> | bash scripts/backup/prune-plan.sh <現在的 epoch 秒> [保留天數=35] [至少保留份數=7]
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

now="${1:?用法：prune-plan.sh <現在的 epoch 秒> [保留天數] [至少保留份數]}"
keep_days="${2:-35}"
keep_min="${3:-7}"
[[ "$now" =~ ^[0-9]+$ && "$keep_days" =~ ^[0-9]+$ && "$keep_min" =~ ^[0-9]+$ ]] || {
  echo "prune-plan.sh：參數必須是正整數" >&2
  exit 2
}
cutoff=$((now - keep_days * 86400))

# grep 找不到任何檔名時結束碼是 1；那代表「沒有要刪的」，不是錯誤
{ grep -E '^vendorlife-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.gpg$' || true; } | sort -r | tail -n +"$((keep_min + 1))" |
  while IFS= read -r f; do
    s="${f#vendorlife-}"
    ts="$(date -u -d "${s:0:4}-${s:4:2}-${s:6:2} ${s:9:2}:${s:11:2}:${s:13:2}" +%s 2>/dev/null)" || continue
    if [ "$ts" -lt "$cutoff" ]; then printf '%s\n' "$f"; fi
  done
