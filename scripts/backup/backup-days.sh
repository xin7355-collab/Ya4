#!/usr/bin/env bash
# 依台灣日期整理 R2 上的每日備份：從標準輸入讀檔名，印出最近幾天（台灣日期）每天有幾份備份。
#
# 為什麼：GitHub 的排程是「盡力而為」，會晚好幾個小時，也會整次略過。2026-12-04 查紀錄：排定台灣時間每天 03:17 的備份，
# 實際在 12/2 23:37（晚了約 20 小時）、12/4 04:10 才跑，台灣日期 12/3 整天沒有備份；保活也晚了 7～10 小時。
# 這些都是綠燈，沒有人會知道哪天漏了。備份 workflow 因此一天排 3 次（03:17，晚了或被略過時 09:47、15:47 補跑）：
# - 補跑時用這裡的「今天」判斷：今天已經有備份就不再做一份（r2.sh today）。
# - 每次執行用這裡的結果寫出最近 7 天哪幾天沒有備份（r2.sh coverage），漏掉的日子不再無聲無息。
#
# 規則：
# - 只認得 vendorlife-YYYYmmddTHHMMSSZ.tar.gz.gpg（檔名上是 UTC 時間），換成台灣日期（UTC+8，沒有日光節約）。
#   不看 R2 的修改時間（重新上傳或複製會改變它；prune-plan.sh 同一個理由）。
# - 檔名時間在「現在」之後的不算（時鐘錯或手動放的怪檔）：免得一個怪檔讓之後每天的補跑都以為今天備份過了。
# - 從第一份備份那天才開始算：備份開始之前的日子不算「沒有備份」。
#
# 用法：<R2 daily/ 底下的檔名清單> | bash scripts/backup/backup-days.sh <現在的 epoch 秒> [天數=7]
# 輸出：一行一天，由舊到新：「YYYY-MM-DD<TAB>份數」，最後一行是今天；還沒有任何（算數的）備份時不輸出。
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

now="${1:?用法：backup-days.sh <現在的 epoch 秒> [天數]}"
days="${2:-7}"
[[ "$now" =~ ^[0-9]+$ && "$days" =~ ^[1-9][0-9]*$ ]] || {
  echo "backup-days.sh：參數必須是正整數" >&2
  exit 2
}
tw=28800 # 台灣＝UTC+8（1979 年後沒有日光節約）

# 每份備份換成台灣日期（只留不晚於現在的）；grep 找不到任何檔名時結束碼是 1，那代表「沒有備份」，不是錯誤
dates="$(
  { grep -E '^vendorlife-[0-9]{8}T[0-9]{6}Z\.tar\.gz\.gpg$' || true; } | while IFS= read -r f; do
    s="${f#vendorlife-}"
    ts="$(date -u -d "${s:0:4}-${s:4:2}-${s:6:2} ${s:9:2}:${s:11:2}:${s:13:2}" +%s 2>/dev/null)" || continue
    [ "$ts" -le "$now" ] || continue
    date -u -d "@$((ts + tw))" +%F
  done | sort
)"
[ -n "$dates" ] || exit 0
first="$(printf '%s\n' "$dates" | head -n 1)"

# 由舊到新列出最近 <天數> 天；早於第一份備份的日子不列
for i in $(seq "$((days - 1))" -1 0); do
  d="$(date -u -d "@$((now + tw - i * 86400))" +%F)"
  [[ "$d" < "$first" ]] && continue
  printf '%s\t%s\n' "$d" "$(printf '%s\n' "$dates" | grep -cx -- "$d" || true)"
done
