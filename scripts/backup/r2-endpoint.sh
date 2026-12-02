#!/usr/bin/env bash
# 從 R2_ACCOUNT_ID 算出 R2 的 S3 端點網址，印到標準輸出。
#
# 為什麼：Cloudflare 建好 API token 後畫面上同時有「帳戶 ID」和整串端點網址，手機上兩個都可能被複製貼上；
# 這裡兩種都接受，免得只因為貼錯格式就要重來。也接受歐盟等「管轄區」端點（<id>.eu.r2.cloudflarestorage.com）。
# 用法：R2_ACCOUNT_ID=… bash scripts/backup/r2-endpoint.sh
#   成功：印出 https://<帳戶 ID>[.<管轄區>].r2.cloudflarestorage.com，結束碼 0。
#   失敗：印出 GitHub ::error（寫明要貼什麼），結束碼 1。
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

raw="${R2_ACCOUNT_ID:-}"
host="${raw#https://}"
host="${host%%/*}"
host="${host,,}"
if [[ "$host" =~ ^[0-9a-f]{32}$ ]]; then
  printf 'https://%s.r2.cloudflarestorage.com\n' "$host"
elif [[ "$host" =~ ^[0-9a-f]{32}(\.[a-z]+)?\.r2\.cloudflarestorage\.com$ ]]; then
  printf 'https://%s\n' "$host"
else
  echo "::error title=R2_ACCOUNT_ID 格式不對::請貼 Cloudflare 的帳戶 ID（32 個英文數字），或建立 R2 API 權杖後畫面上的整串端點網址（https://…r2.cloudflarestorage.com）。"
  exit 1
fi
