#!/usr/bin/env bash
# analytics-maintenance.sh 的離線自我測試：用假的 supabase 指令與 sleep，不連網、不需要資料庫、不等待。
# 涵蓋：先唯讀確認清理函式在不在（還沒部署＝安靜略過）、重複清到沒事可做、CLI 把 jsonb 轉成字串也看得懂、
# 另一個清理正在進行時等 5 秒再試（連續 3 次就交給它）、最多 20 次（清不完黃燈不紅燈）、CLI 失敗翻成下一步並說明
# 已完成多少、回應格式不對就紅燈、清理呼叫不能是唯讀而且要帶 --yes、log 不出現連線字串與密碼。
# 執行：bash scripts/ops/analytics-maintenance.test.sh（CI 的 app job 也會跑）
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0
check() { # check <說明> <條件成立時為 0 的指令…>
  local name="$1"
  shift
  if "$@"; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    echo "✗ $name"
    sed 's/^/    | /' "$tmp/out" 2>/dev/null | head -30
  fi
}

PW='S3cretPW-xyz'
CONN="postgresql://postgres.abcdefghijklmnopqrst:$PW@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres"
printf '%s' "$CONN" >"$tmp/conn"

READY_TRUE='[{"ready":true}]'
READY_FALSE='[{"ready":false}]'
SKIPPED='[{"r":{"skipped":true}}]'
res() { # res <週（- 表示沒有）> <原始事件> <去重紀錄> <週彙總> → CLI 的 JSON 輸出（r 是物件）
  local w='null'
  [ "$1" = - ] || w="\"$1\""
  printf '[{"r":{"aggregated_week":%s,"deleted_events":%s,"deleted_batches":%s,"deleted_weekly":%s}}]' "$w" "$2" "$3" "$4"
}
res_str() { # 同 res，但 r 是字串（CLI 把 json 欄位轉成字串時的樣子）
  local inner
  inner="$(res "$@" | jq -c '.[0].r')"
  jq -cn --arg s "$inner" '[{r: $s}]'
}

# ---- 假的 supabase：確認函式的唯讀查詢回 FAKE_READY_*；清理呼叫依計畫檔逐次回應（每行：結束碼 輸出） ----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/supabase" <<'EOF'
#!/usr/bin/env bash
set -u
printf '%s\n' "$*" >>"$FAKE_DIR/calls"
case " $* " in
  *"pg_catalog.pg_proc"*)
    [[ " $* " == *" --read-only "* ]] || { echo "READY CHECK NOT READ-ONLY" >&2; exit 9; }
    if [ "${FAKE_READY_CODE:-0}" != 0 ]; then echo "$FAKE_READY_ERR" >&2; exit "$FAKE_READY_CODE"; fi
    printf '%s\n' "$FAKE_READY_OUT"
    exit 0
    ;;
  *"select private.analytics_maintenance(null) as r"*)
    # 清理會寫入：不能是唯讀，而且要帶 --yes（CI 沒有人可以按確認）
    [[ " $* " == *" --read-only "* ]] && { echo "MAINTENANCE IS READ-ONLY" >&2; exit 9; }
    [[ " $* " == *" --yes "* ]] || { echo "MAINTENANCE WITHOUT --yes" >&2; exit 9; }
    n=$(( $(cat "$FAKE_DIR/n" 2>/dev/null || echo 0) + 1 ))
    echo "$n" >"$FAKE_DIR/n"
    line="$(sed -n "${n}p" "$FAKE_PLAN")"
    [ -n "$line" ] || line="$(tail -n 1 "$FAKE_PLAN")"
    rc="${line%% *}"
    out="${line#* }"
    if [ "$rc" != 0 ]; then echo "$out" >&2; exit "$rc"; fi
    printf '%s\n' "$out"
    exit 0
    ;;
esac
echo "UNEXPECTED CALL: $*" >&2
exit 8
EOF
cat >"$tmp/bin/sleep" <<'EOF'
#!/usr/bin/env bash
echo "$1" >>"$FAKE_DIR/sleeps"
EOF
chmod +x "$tmp/bin/supabase" "$tmp/bin/sleep"

# run <計畫> [確認函式的輸出] [確認函式的結束碼] [連線檔] → 結束碼存在 $code、清理呼叫次數在 $mcalls、輸出在 $tmp/out
run() {
  rm -rf "$tmp/fake"
  mkdir -p "$tmp/fake"
  printf '%s\n' "$1" >"$tmp/fake/plan"
  : >"$tmp/fake/summary"
  FAKE_DIR="$tmp/fake" FAKE_PLAN="$tmp/fake/plan" FAKE_READY_OUT="${2-$READY_TRUE}" FAKE_READY_CODE="${3:-0}" \
    FAKE_READY_ERR='failed to connect: FATAL: password authentication failed for user "postgres" (SQLSTATE 28P01)' \
    PATH="$tmp/bin:$PATH" GITHUB_STEP_SUMMARY="$tmp/fake/summary" \
    bash "$here/analytics-maintenance.sh" "${4-$tmp/conn}" >"$tmp/out" 2>&1
  code=$?
  mcalls=$(cat "$tmp/fake/n" 2>/dev/null || echo 0)
}
has() { grep -qF -- "$1" "$tmp/out"; }
lacks() { ! grep -qF -- "$1" "$tmp/out"; }
in_summary() { grep -qF -- "$1" "$tmp/fake/summary"; }
no_sleep() { [ ! -s "$tmp/fake/sleeps" ]; }
sleeps_are() { [ "$(tr '\n' ' ' <"$tmp/fake/sleeps" 2>/dev/null)" = "$1" ]; }
no_secret() { lacks "$PW" && lacks 'postgresql://'; }

# ---- 正常：彙總一週＋清掉 5,000 筆，第 3 次沒事可做就結束 ----
run "0 $(res 2026-11-23 0 12 0)
0 $(res - 5000 0 0)
0 $(res - 0 0 0)"
check "正常：結束碼 0" [ "$code" -eq 0 ]
check "正常：清理呼叫 3 次" [ "$mcalls" -eq 3 ]
check "正常：第 1 次的內容" has '第 1 次：彙總 2026-11-23 那一週；刪除原始紀錄 0 筆、去重紀錄 12 筆、週彙總 0 筆'
check "正常：沒有彙總的那次不提週" has '第 2 次：刪除原始紀錄 5000 筆、去重紀錄 0 筆、週彙總 0 筆'
check "正常：沒事可做就停" has '第 3 次：沒有要處理的了'
check "正常：合計" has '✓ 使用統計清理完成：彙總 1 週（2026-11-23）；刪除原始紀錄 5000 筆、去重紀錄 12 筆、週彙總 0 筆（呼叫 3 次）'
check "正常：寫進執行摘要" in_summary '✓ 使用統計例行清理完成'
check "正常：執行摘要有合計" in_summary '刪除原始紀錄 5000 筆'
check "正常：不等待" no_sleep
check "正常：先確認函式（第一個呼叫是唯讀查詢）" bash -c 'head -n 1 "$1" | grep -qF -- "--read-only"' _ "$tmp/fake/calls"
check "正常：連線字串用 --remote= 傳給 CLI" grep -qF -- "--remote=$CONN" "$tmp/fake/calls"
check "正常：固定輸出純 JSON（--agent no --output-format json）" grep -qF -- '--agent no --output-format json select private.analytics_maintenance(null) as r' "$tmp/fake/calls"
check "正常：log 不出現連線字串與密碼" no_secret

# ---- 第一次就沒事可做 ----
run "0 $(res - 0 0 0)"
check "沒事可做：結束碼 0" [ "$code" -eq 0 ]
check "沒事可做：只呼叫 1 次" [ "$mcalls" -eq 1 ]
check "沒事可做：合計全是 0" has '✓ 使用統計清理完成：彙總 0 週；刪除原始紀錄 0 筆、去重紀錄 0 筆、週彙總 0 筆（呼叫 1 次）'

# ---- CLI 把 jsonb 轉成字串 ----
run "0 $(res_str 2026-11-30 1 2 3)
0 $(res_str 2026-12-07 0 0 0)
0 $(res_str - 0 0 0)"
check "字串格式：結束碼 0" [ "$code" -eq 0 ]
check "字串格式：兩週都有算到" has '✓ 使用統計清理完成：彙總 2 週（2026-11-30、2026-12-07）；刪除原始紀錄 1 筆、去重紀錄 2 筆、週彙總 3 筆（呼叫 3 次）'

# ---- 還沒部署：安靜略過，不呼叫清理 ----
run "0 $(res - 0 0 0)" "$READY_FALSE"
check "還沒部署：結束碼 0" [ "$code" -eq 0 ]
check "還沒部署：notice 說明" has '::notice title=資料庫還沒有使用統計，略過清理::'
check "還沒部署：不呼叫清理" [ "$mcalls" -eq 0 ]
check "還沒部署：沒有紅燈" lacks '::error'

# ---- 確認函式時就失敗：翻成下一步，不呼叫清理 ----
run "0 $(res - 0 0 0)" "$READY_TRUE" 1
check "確認失敗：結束碼 1" [ "$code" -eq 1 ]
check "確認失敗：翻成「資料庫密碼不對」" has '::error title=資料庫密碼不對::'
check "確認失敗：不呼叫清理" [ "$mcalls" -eq 0 ]
check "確認失敗：執行摘要標失敗" in_summary '❌ 使用統計例行清理：確認清理函式失敗'
check "確認失敗：log 不出現連線字串與密碼" no_secret
run "0 $(res - 0 0 0)" '[]'
check "確認時回應看不懂：結束碼 1" [ "$code" -eq 1 ]
check "確認時回應看不懂：說明" has '::error title=看不懂資料庫的回應::'
check "確認時回應看不懂：不呼叫清理" [ "$mcalls" -eq 0 ]

# ---- 第 2 次清理時連不上：紅燈，並說明已完成的部分 ----
run "0 $(res 2026-11-23 0 1 0)
1 dial tcp 1.2.3.4:5432: i/o timeout"
check "中途失敗：結束碼 1" [ "$code" -eq 1 ]
check "中途失敗：翻成「連不上資料庫」" has '::error title=連不上資料庫::'
check "中途失敗：說明已完成多少" has '失敗前已完成：彙總 1 週（2026-11-23）；刪除原始紀錄 0 筆、去重紀錄 1 筆、週彙總 0 筆（呼叫 2 次）'
check "中途失敗：執行摘要標失敗" in_summary '❌ 使用統計例行清理：第 2 次清理失敗'
check "中途失敗：log 不出現連線字串與密碼" no_secret

# ---- 另一個清理正在進行：等 5 秒再試 ----
run "0 $SKIPPED
0 $(res - 3 0 0)
0 $(res - 0 0 0)"
check "遇到別人在清：結束碼 0" [ "$code" -eq 0 ]
check "遇到別人在清：等 5 秒" sleeps_are '5 '
check "遇到別人在清：說明" has '第 1 次：另一個清理正在進行，5 秒後再試'
check "遇到別人在清：之後照常清完" has '✓ 使用統計清理完成：彙總 0 週；刪除原始紀錄 3 筆、去重紀錄 0 筆、週彙總 0 筆（呼叫 3 次）'
run "0 $SKIPPED"
check "一直遇到別人在清：結束碼 0" [ "$code" -eq 0 ]
check "一直遇到別人在清：試 3 次就交給它" [ "$mcalls" -eq 3 ]
check "一直遇到別人在清：只等兩次" sleeps_are '5 5 '
check "一直遇到別人在清：notice 說明" has '::notice title=另一個清理正在進行::連續 3 次'
check "一直遇到別人在清：沒有紅燈" lacks '::error'

# ---- 積太多：做滿 20 次就停，黃燈不紅燈 ----
run "0 $(res - 5000 0 0)"
check "清不完：結束碼 0" [ "$code" -eq 0 ]
check "清不完：最多 20 次" [ "$mcalls" -eq 20 ]
check "清不完：黃燈" has '::warning title=使用統計今天還沒清完::'
check "清不完：說明已清掉的筆數" has '已完成：彙總 0 週；刪除原始紀錄 100000 筆、去重紀錄 0 筆、週彙總 0 筆（呼叫 20 次）'
check "清不完：沒有紅燈" lacks '::error'

# ---- 回應格式不對：紅燈（不當成清完） ----
bad() { # bad <說明> <CLI 輸出>
  run "0 $2"
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：說明看不懂" has '::error title=看不懂清理結果::'
  check "$1：只呼叫 1 次" [ "$mcalls" -eq 1 ]
}
bad "不是 JSON" 'not json'
bad "空陣列" '[]'
bad "r 是 null" '[{"r":null}]'
bad "缺筆數" '[{"r":{"aggregated_week":null}}]'
bad "負數" "$(res - -1 0 0)"
bad "小數" "$(res - 1.5 0 0)"
bad "筆數是字串" '[{"r":{"aggregated_week":null,"deleted_events":"3","deleted_batches":0,"deleted_weekly":0}}]'
bad "週不是日期" "$(res 'next week' 0 0 0)"

# ---- 沒有連線檔 ----
run "0 $(res - 0 0 0)" "$READY_TRUE" 0 "$tmp/no-such-file"
check "沒有連線檔：結束碼 1" [ "$code" -eq 1 ]
check "沒有連線檔：說明" has '::error title=沒有資料庫連線::'
check "沒有連線檔：不呼叫 CLI" [ ! -e "$tmp/fake/calls" ]
run "0 $(res - 0 0 0)" "$READY_TRUE" 0 ''
check "沒給連線檔：結束碼 1" [ "$code" -eq 1 ]
check "沒給連線檔：不呼叫 CLI" [ ! -e "$tmp/fake/calls" ]

echo "analytics-maintenance：通過 $passed 項、失敗 $failed 項"
[ "$failed" -eq 0 ]
