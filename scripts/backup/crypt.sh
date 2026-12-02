#!/usr/bin/env bash
# 用 BACKUP_PASSPHRASE 加密／解密備份（GnuPG 對稱式 AES-256），標準輸入 → 標準輸出。
#
# 為什麼用密碼而不是公鑰：創辦人只有 iPhone，沒辦法在電腦上產生與保管私鑰，還原時也沒有電腦可以解密；
# 改用「密碼」App 產生的強密碼，還原演練才能在 GitHub Actions 自動跑（決策見 docs/adr/0012-backup-passphrase.md）。
# 為什麼用 GnuPG：GitHub runner 內建，不必另外安裝；密碼經檔案描述子傳入，不出現在指令參數（ps 看不到）。
# 金鑰衍生用 SHA-512 迭代 65011712 次（GnuPG 能設定的上限），讓暴力猜密碼的成本變高。
#
# 用法：bash scripts/backup/crypt.sh encrypt <明文 >密文
#       bash scripts/backup/crypt.sh decrypt <密文 >明文
# 失敗時在標準錯誤印 GitHub ::error（標準輸出是資料，不能混進訊息），結束碼 1。
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

mode="${1:-}"
pass="${BACKUP_PASSPHRASE:-}"
if [ -z "$pass" ]; then
  echo "::error title=缺少備份密碼::BACKUP_PASSPHRASE 是空的。" >&2
  exit 1
fi

# 每次用全新的暫存設定目錄：不碰 runner 的金鑰圈，也不留下快取的密碼
GNUPGHOME="$(mktemp -d)"
export GNUPGHOME
trap 'rm -rf "$GNUPGHOME"' EXIT
common=(--batch --yes --quiet --no-tty --pinentry-mode loopback --passphrase-fd 3)

case "$mode" in
  encrypt)
    gpg "${common[@]}" --symmetric --cipher-algo AES256 \
      --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 --output - 3< <(printf '%s' "$pass")
    ;;
  decrypt)
    if ! gpg "${common[@]}" --decrypt --output - 3< <(printf '%s' "$pass"); then
      echo "::error title=備份解不開::BACKUP_PASSPHRASE 和建立備份時用的密碼不同，或檔案損壞。請確認 GitHub Secrets 的 BACKUP_PASSPHRASE 和「密碼」App 裡存的一樣。" >&2
      exit 1
    fi
    ;;
  *)
    echo "用法：crypt.sh encrypt|decrypt（標準輸入 → 標準輸出）" >&2
    exit 2
    ;;
esac
