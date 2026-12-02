#!/usr/bin/env bash
# 比對兩份「schema.table<TAB>列數」清單（備份紀錄 vs 還原後實際），印出差異。
# 用法：bash scripts/backup/compare-counts.sh <預期檔> <實際檔>
#   全部一致：印一行摘要，結束碼 0；有差異：逐項印出（少了哪張表、多了哪張表、列數不同），結束碼 1。
# 只印表名與列數，不印資料內容。
# 自我測試：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

expected="${1:?用法：compare-counts.sh <預期檔> <實際檔>}"
actual="${2:?用法：compare-counts.sh <預期檔> <實際檔>}"

awk -F '\t' '
  FNR == NR { if (NF == 2) want[$1] = $2; next }
  NF == 2 { got[$1] = $2 }
  END {
    bad = 0; tables = 0; rows = 0
    for (t in want) {
      tables++; rows += want[t]
      if (!(t in got)) { print "  ✗ 還原後少了這張表：" t "（備份有 " want[t] " 列）"; bad++ }
      else if (got[t] != want[t]) { print "  ✗ 列數不同：" t "（備份 " want[t] "、還原後 " got[t] "）"; bad++ }
    }
    for (t in got) if (!(t in want)) { print "  ✗ 還原後多了備份裡沒有的表：" t "（" got[t] " 列）"; bad++ }
    if (bad > 0) { print "共 " bad " 項不一致"; exit 1 }
    print "✓ " tables " 張表、共 " rows " 列，和備份紀錄完全一致"
  }
' "$expected" "$actual"
