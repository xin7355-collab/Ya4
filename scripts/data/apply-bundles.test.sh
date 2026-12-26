#!/usr/bin/env bash
# apply-bundles.sh 的離線自我測試：不連資料庫，用假的 psql 餵各種結果（成功、試跑、各種失敗），
# 檢查結束碼、中文報告、::error／::warning、Actions 摘要頁，以及公開紀錄裡不會出現密碼與連線錯誤的原文。
# 真的寫入另由 apply-bundles.db-test.sh 在本機 PostGIS 驗證（CI 的 database job）。
# 執行：bash scripts/data/apply-bundles.test.sh（CI 的 app job 也會跑）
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
    sed 's/^/    | /' "$tmp/stdout" 2>/dev/null
  fi
}
has() { grep -qF -- "$1" "$tmp/stdout"; }
lacks() { ! grep -qF -- "$1" "$tmp/stdout"; }
summary_has() { grep -qF -- "$1" "$tmp/summary.md"; }

# ---- 假的 psql：照環境變數回傳；把收到的參數與寫入包存起來給測試檢查 ----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/psql" <<'EOF'
#!/usr/bin/env bash
: >"$FAKE_DIR/psql-called"
printf '%s\n' "$@" >"$FAKE_DIR/psql-args"
prev=""
for a in "$@"; do
  if [ "$prev" = "-v" ]; then
    case "$a" in bundles_file=*) cp "${a#bundles_file=}" "$FAKE_DIR/received.json" ;; esac
  fi
  prev="$a"
done
[ -n "${FAKE_OUT:-}" ] && printf '%s\n' "$FAKE_OUT"
[ -n "${FAKE_ERR:-}" ] && printf '%s\n' "$FAKE_ERR" >&2
exit "${FAKE_EXIT:-0}"
EOF
chmod +x "$tmp/bin/psql"

SECRET='S3cretPw'
printf 'postgresql://postgres.abcdefghijklmnopqrst:%s@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres' "$SECRET" >"$tmp/conn"

# 寫入包資料夾：兩包（檔名排序＝寫入順序）
mkdir -p "$tmp/data" "$tmp/empty"
bundle() { # bundle <代碼>
  printf '{"format":1,"id":"%s","label":"測試","made_on":"2026-12-09","publish":true,"replace_drafts":[],"files":[{"entity_type":"venues","file_name":"a.csv","source":{},"rows":[{"row_no":2,"raw":{}}]}]}\n' "$1"
}
bundle 20261210-second >"$tmp/data/20261210-second.json"
bundle 20261209-first >"$tmp/data/20261209-first.json"

# run <模式> [資料夾] → 結束碼在 $code；輸出在 $tmp/stdout；摘要頁在 $tmp/summary.md
run() {
  rm -f "$tmp/psql-called" "$tmp/psql-args" "$tmp/received.json"
  : >"$tmp/summary.md"
  FAKE_DIR="$tmp" PATH="$tmp/bin:$PATH" GITHUB_STEP_SUMMARY="$tmp/summary.md" \
    bash "$here/apply-bundles.sh" "$tmp/conn" "$1" "${2:-$tmp/data}" >"$tmp/stdout" 2>&1
  code=$?
}
psql_called() { [ -e "$tmp/psql-called" ]; }
arg_is() { grep -qxF -- "$1" "$tmp/psql-args"; }

# ---- 參數與前置檢查 ----
FAKE_OUT='' FAKE_ERR='' FAKE_EXIT=0
export FAKE_OUT FAKE_ERR FAKE_EXIT
run nonsense
check "模式不對：結束碼 1" [ "$code" -eq 1 ]
check "模式不對：說明只能 dry-run／apply" has "只能是 dry-run（試跑）或 apply（寫入）"
check "模式不對：沒有連資料庫" bash -c "! [ -e '$tmp/psql-called' ]"

FAKE_DIR="$tmp" PATH="$tmp/bin:$PATH" bash "$here/apply-bundles.sh" "$tmp/no-such-file" dry-run "$tmp/data" >"$tmp/stdout" 2>&1
code=$?
check "沒有連線檔：結束碼 1" [ "$code" -eq 1 ]
check "沒有連線檔：說明" has "找不到連線設定"

mkdir -p "$tmp/nopsql"
for t in dirname; do ln -sf "$(command -v "$t")" "$tmp/nopsql/$t"; done
PATH="$tmp/nopsql" /bin/bash "$here/apply-bundles.sh" "$tmp/conn" apply "$tmp/data" >"$tmp/stdout" 2>&1
code=$?
check "沒有 psql：結束碼 1" [ "$code" -eq 1 ]
check "沒有 psql：說明" has "沒有安裝 PostgreSQL 用戶端（psql）"

run apply "$tmp/empty"
check "沒有寫入包：結束碼 0（沒有要寫的）" [ "$code" -eq 0 ]
check "沒有寫入包：提示" has "沒有寫入包"
check "沒有寫入包：沒有連資料庫" bash -c "! [ -e '$tmp/psql-called' ]"

# ---- jq 先擋格式不對的寫入包（不連資料庫） ----
bad_dir="$tmp/bad"
for case_name in broken-json wrong-format id-mismatch no-files bad-id locations-not-array empty-locations legal-not-array empty-legal \
  kinds-not-array empty-kinds districts-not-array empty-districts removals-not-array aliases-not-array descriptions-not-array stall-not-array \
  recruit-not-array closures-not-array addresses-not-array closed-not-array contacts-not-array fee-ends-not-array empty-all; do
  rm -rf "$bad_dir" && mkdir -p "$bad_dir"
  case "$case_name" in
    broken-json) printf '{"format":1,' >"$bad_dir/20261209-x.json" ;;
    wrong-format) bundle 20261209-x | sed 's/"format":1/"format":2/' >"$bad_dir/20261209-x.json" ;;
    id-mismatch) bundle 20261209-y >"$bad_dir/20261209-x.json" ;;
    no-files) printf '{"format":1,"id":"20261209-x","files":[]}' >"$bad_dir/20261209-x.json" ;;
    bad-id) bundle 2026-12-09-X >"$bad_dir/2026-12-09-X.json" ;;
    locations-not-array) printf '{"format":1,"id":"20261209-x","files":[],"locations":{"name":"a"}}' >"$bad_dir/20261209-x.json" ;;
    # 沒有檔案也沒有位置確認（locations 是空陣列）：什麼都沒有，不送
    empty-locations) printf '{"format":1,"id":"20261209-x","files":[],"locations":[]}' >"$bad_dir/20261209-x.json" ;;
    legal-not-array) printf '{"format":1,"id":"20261209-x","files":[],"legal_bases":{"name":"a"}}' >"$bad_dir/20261209-x.json" ;;
    # 沒有檔案、位置確認、分類調整（兩個都是空陣列）：什麼都沒有，不送
    empty-legal) printf '{"format":1,"id":"20261209-x","files":[],"locations":[],"legal_bases":[]}' >"$bad_dir/20261209-x.json" ;;
    kinds-not-array) printf '{"format":1,"id":"20261209-x","files":[],"venue_kinds":{"name":"a"}}' >"$bad_dir/20261209-x.json" ;;
    # 四段都是空的：什麼都沒有，不送
    empty-kinds) printf '{"format":1,"id":"20261209-x","files":[],"locations":[],"legal_bases":[],"venue_kinds":[]}' >"$bad_dir/20261209-x.json" ;;
    districts-not-array) printf '{"format":1,"id":"20261209-x","files":[],"districts":{"name":"a"}}' >"$bad_dir/20261209-x.json" ;;
    # 五段都是空的：什麼都沒有，不送
    empty-districts)
      printf '{"format":1,"id":"20261209-x","files":[],"locations":[],"legal_bases":[],"venue_kinds":[],"districts":[]}' >"$bad_dir/20261209-x.json"
      ;;
    removals-not-array) printf '{"format":1,"id":"20261209-x","files":[],"session_removals":{"name":"a"}}' >"$bad_dir/20261209-x.json" ;;
    aliases-not-array) printf '{"format":1,"id":"20261209-x","files":[],"aliases":"甲夜市"}' >"$bad_dir/20261209-x.json" ;;
    descriptions-not-array) printf '{"format":1,"id":"20261209-x","files":[],"descriptions":{"name":"甲市場"}}' >"$bad_dir/20261209-x.json" ;;
    stall-not-array) printf '{"format":1,"id":"20261209-x","files":[],"stall_lists":{"venues":[]}}' >"$bad_dir/20261209-x.json" ;;
    recruit-not-array) printf '{"format":1,"id":"20261209-x","files":[],"recruitments":{"venues":[]}}' >"$bad_dir/20261209-x.json" ;;
    closures-not-array) printf '{"format":1,"id":"20261209-x","files":[],"closures":{"venues":[]}}' >"$bad_dir/20261209-x.json" ;;
    addresses-not-array) printf '{"format":1,"id":"20261209-x","files":[],"addresses":{"name":"甲市場"}}' >"$bad_dir/20261209-x.json" ;;
    closed-not-array) printf '{"format":1,"id":"20261209-x","files":[],"closed_venues":{"name":"甲夜市"}}' >"$bad_dir/20261209-x.json" ;;
    contacts-not-array) printf '{"format":1,"id":"20261209-x","files":[],"contacts":{"name":"甲市場"}}' >"$bad_dir/20261209-x.json" ;;
    fee-ends-not-array) printf '{"format":1,"id":"20261209-x","files":[],"fee_ends":{"name":"甲市場"}}' >"$bad_dir/20261209-x.json" ;;
    # 十五段都是空的：什麼都沒有，不送
    empty-all)
      printf '{"format":1,"id":"20261209-x","files":[],"locations":[],"legal_bases":[],"venue_kinds":[],"districts":[],"session_removals":[],"aliases":[],"descriptions":[],"stall_lists":[],"recruitments":[],"closures":[],"addresses":[],"closed_venues":[],"contacts":[],"fee_ends":[]}' \
        >"$bad_dir/20261209-x.json"
      ;;
  esac
  run apply "$bad_dir"
  check "寫入包 $case_name：結束碼 1" [ "$code" -eq 1 ]
  check "寫入包 $case_name：格式不對" has "寫入包格式不對"
  check "寫入包 $case_name：沒有連資料庫" bash -c "! [ -e '$tmp/psql-called' ]"
done

# 只有位置確認的寫入包（files 是空的）：可以送
loc_dir="$tmp/loc"
mkdir -p "$loc_dir"
printf '{"format":1,"id":"20261209-pin","label":"測試","made_on":"2026-12-09","publish":true,"replace_drafts":[],"files":[],"locations":[{"name":"甲市場","district_code":"66000020","lng":120.6894,"lat":24.1425,"basis":"測試"}]}\n' \
  >"$loc_dir/20261209-pin.json"
FAKE_OUT='{"ok":true,"apply":false,"bundles":[],"totals":{"published":0,"closed":0,"draft":0,"draft_estimated":0,"sessions":0}}'
run dry-run "$loc_dir"
check "只有位置確認：通過格式檢查、有連資料庫" psql_called
check "只有位置確認：結束碼 0" [ "$code" -eq 0 ]
check "只有位置確認：位置確認有送出" [ "$(jq -r '.[0].locations | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有分類調整的寫入包（files 是空的）：可以送
legal_dir="$tmp/legal"
mkdir -p "$legal_dir"
printf '{"format":1,"id":"20261209-reclass","label":"測試","made_on":"2026-12-09","publish":false,"replace_drafts":[],"files":[],"legal_bases":[{"name":"甲市場","district_code":"66000020","from":"private_land","to":"private_market","basis":"測試依據"}]}\n' \
  >"$legal_dir/20261209-reclass.json"
run dry-run "$legal_dir"
check "只有分類調整：通過格式檢查、有連資料庫" psql_called
check "只有分類調整：結束碼 0" [ "$code" -eq 0 ]
check "只有分類調整：分類調整有送出" [ "$(jq -r '.[0].legal_bases | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有類型調整的寫入包（files 是空的）：可以送
kinds_dir="$tmp/kinds"
mkdir -p "$kinds_dir"
printf '{"format":1,"id":"20261210-kind","label":"測試","made_on":"2026-12-10","publish":false,"replace_drafts":[],"files":[],"venue_kinds":[{"name":"甲市場","district_code":"66000020","from":"other","to":"private_market","basis":"測試類型依據"}]}\n' \
  >"$kinds_dir/20261210-kind.json"
run dry-run "$kinds_dir"
check "只有類型調整：通過格式檢查、有連資料庫" psql_called
check "只有類型調整：結束碼 0" [ "$code" -eq 0 ]
check "只有類型調整：類型調整有送出" [ "$(jq -r '.[0].venue_kinds | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有行政區指定的寫入包（files 是空的）：可以送
dist_dir="$tmp/dist"
mkdir -p "$dist_dir"
printf '{"format":1,"id":"20261211-district","label":"測試","made_on":"2026-12-11","publish":false,"replace_drafts":[],"files":[],"districts":[{"name":"甲市場","from":"66000010","to":"66000020","basis":"測試行政區依據"}]}\n' \
  >"$dist_dir/20261211-district.json"
run dry-run "$dist_dir"
check "只有行政區指定：通過格式檢查、有連資料庫" psql_called
check "只有行政區指定：結束碼 0" [ "$code" -eq 0 ]
check "只有行政區指定：行政區指定有送出" [ "$(jq -r '.[0].districts | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有營業時段刪除的寫入包（files 是空的）：可以送
rm_dir="$tmp/rm"
mkdir -p "$rm_dir"
printf '{"format":1,"id":"20261211-rm","label":"測試","made_on":"2026-12-11","publish":false,"replace_drafts":[],"files":[],"session_removals":[{"name":"甲市場","district_code":"66000230","session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"06:00","closes_at":"13:00","reason":"測試刪除原因"}]}\n' \
  >"$rm_dir/20261211-rm.json"
run dry-run "$rm_dir"
check "只有營業時段刪除：通過格式檢查、有連資料庫" psql_called
check "只有營業時段刪除：結束碼 0" [ "$code" -eq 0 ]
check "只有營業時段刪除：刪除有送出" [ "$(jq -r '.[0].session_removals | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有別名補充的寫入包（files 是空的）：可以送
alias_dir="$tmp/alias"
mkdir -p "$alias_dir"
printf '{"format":1,"id":"20261211-alias","label":"測試","made_on":"2026-12-11","publish":false,"replace_drafts":[],"files":[],"aliases":[{"name":"甲夜市","district_code":"63000110","add":["甲觀光夜市"],"basis":"測試別名依據"}]}\n' \
  >"$alias_dir/20261211-alias.json"
run dry-run "$alias_dir"
check "只有別名補充：通過格式檢查、有連資料庫" psql_called
check "只有別名補充：結束碼 0" [ "$code" -eq 0 ]
check "只有別名補充：別名補充有送出" [ "$(jq -r '.[0].aliases | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有簡介更新的寫入包（files 是空的）：可以送
desc_dir="$tmp/desc"
mkdir -p "$desc_dir"
printf '{"format":1,"id":"20261226-desc","label":"測試","made_on":"2026-12-26","publish":false,"replace_drafts":[],"files":[],"descriptions":[{"name":"甲市場","district_code":"67000270","from":null,"to":"測試簡介：2026 年改建","url":"https://news.example.org/works","basis":"測試簡介依據"}]}\n' \
  >"$desc_dir/20261226-desc.json"
run dry-run "$desc_dir"
check "只有簡介更新：通過格式檢查、有連資料庫" psql_called
check "只有簡介更新：結束碼 0" [ "$code" -eq 0 ]
check "只有簡介更新：有送出（原本沒有簡介的 null 也在）" \
  [ "$(jq -c '.[0].descriptions | map([.from, .to])' "$tmp/received.json" 2>/dev/null)" = '[[null,"測試簡介：2026 年改建"]]' ]

# 只有地址改正的寫入包（files 是空的）：可以送
addr_dir="$tmp/addr"
mkdir -p "$addr_dir"
printf '{"format":1,"id":"20261213-addr","label":"測試","made_on":"2026-12-13","publish":false,"replace_drafts":[],"files":[],"addresses":[{"name":"甲市場","district_code":"66000060","from":"臺中市北屯區甲街1號","to":"臺中市西屯區乙路2號","basis":"測試地址依據"}]}\n' \
  >"$addr_dir/20261213-addr.json"
run dry-run "$addr_dir"
check "只有地址改正：通過格式檢查、有連資料庫" psql_called
check "只有地址改正：結束碼 0" [ "$code" -eq 0 ]
check "只有地址改正：地址改正有送出" [ "$(jq -r '.[0].addresses | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有歇業註記的寫入包（files 是空的）：可以送
closed_dir="$tmp/closed"
mkdir -p "$closed_dir"
printf '{"format":1,"id":"20261224-closed","label":"測試","made_on":"2026-12-24","publish":false,"replace_drafts":[],"files":[],"closed_venues":[{"name":"甲夜市","district_code":"10013010","source":{"kind":"news","title":"測試歇業報導","publisher":"測試日報","url":"https://news.example.org/closed"},"basis":"測試歇業依據"}]}\n' \
  >"$closed_dir/20261224-closed.json"
run dry-run "$closed_dir"
check "只有歇業註記：通過格式檢查、有連資料庫" psql_called
check "只有歇業註記：結束碼 0" [ "$code" -eq 0 ]
check "只有歇業註記：歇業註記有送出" [ "$(jq -r '.[0].closed_venues | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有管理單位與電話的寫入包（files 是空的）：可以送
contacts_dir="$tmp/contacts"
mkdir -p "$contacts_dir"
printf '{"format":1,"id":"20261225-contacts","label":"測試","made_on":"2026-12-25","publish":false,"replace_drafts":[],"files":[],"contacts":[{"name":"甲市場","district_code":"10002020","manager_org":"測試羅東鎮公所","contact_phone":"03-954-5102","url":"https://data.example.org/phones","basis":"測試電話依據"}]}\n' \
  >"$contacts_dir/20261225-contacts.json"
run dry-run "$contacts_dir"
check "只有管理單位與電話：通過格式檢查、有連資料庫" psql_called
check "只有管理單位與電話：結束碼 0" [ "$code" -eq 0 ]
check "只有管理單位與電話：有送出" [ "$(jq -r '.[0].contacts | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有攤位費方案結束的寫入包（files 是空的）：可以送
fee_end_dir="$tmp/feeend"
mkdir -p "$fee_end_dir"
printf '{"format":1,"id":"20270105-fee-end","label":"測試","made_on":"2027-01-05","publish":false,"replace_drafts":[],"files":[],"fee_ends":[{"name":"甲市場","district_code":"63000080","plan_label":"測試短期出租","goods_scope":"other","reason":"測試結束原因"}]}\n' \
  >"$fee_end_dir/20270105-fee-end.json"
run dry-run "$fee_end_dir"
check "只有攤位費方案結束：通過格式檢查、有連資料庫" psql_called
check "只有攤位費方案結束：結束碼 0" [ "$code" -eq 0 ]
check "只有攤位費方案結束：有送出" [ "$(jq -r '.[0].fee_ends | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有攤位清單的寫入包（files 是空的）：可以送
stall_dir="$tmp/stall"
mkdir -p "$stall_dir"
printf '{"format":1,"id":"20261211-stall","label":"測試","made_on":"2026-12-11","publish":false,"replace_drafts":[],"files":[],"stall_lists":[{"source":{"kind":"gov_open_data","title":"測試攤位清單","publisher":"臺南市政府","url":"https://data.gov.tw/dataset/128848"},"kind":"items","is_complete":true,"as_of":"2026-06-30","venues":[{"name":"甲夜市","district_code":"67000010","total_stalls":3,"vacant_stalls":null,"items":[["蕃薯潘地瓜球",2],["雞排",1]]}]}]}\n' \
  >"$stall_dir/20261211-stall.json"
run dry-run "$stall_dir"
check "只有攤位清單：通過格式檢查、有連資料庫" psql_called
check "只有攤位清單：結束碼 0" [ "$code" -eq 0 ]
check "只有攤位清單：攤位清單有送出" [ "$(jq -r '.[0].stall_lists[0].venues | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有招商的寫入包（files 是空的）：可以送
recruit_dir="$tmp/recruit"
mkdir -p "$recruit_dir"
printf '{"format":1,"id":"20261211-recruit","label":"測試","made_on":"2026-12-11","publish":false,"replace_drafts":[],"files":[],"recruitments":[{"source":{"kind":"official_site","title":"測試招商公告","publisher":"測試市場處","url":"https://example.org/recruit"},"venues":[{"name":"甲市場","district_code":"65000020","recruitment":{"status":"open","apply_start":"2026-12-04","apply_end":"2026-12-21","deadline_taipei":null,"result_announce_taipei":null,"apply_method":"other","apply_url":"https://example.org/recruit","selection":"tender","quota":4,"goods_restrictions":"以百貨類為優","food_safety_req":null,"required_documents":["申請書"],"contact_note":"測試聯絡說明"}}]}]}\n' \
  >"$recruit_dir/20261211-recruit.json"
run dry-run "$recruit_dir"
check "只有招商：通過格式檢查、有連資料庫" psql_called
check "只有招商：結束碼 0" [ "$code" -eq 0 ]
check "只有招商：招商有送出" [ "$(jq -r '.[0].recruitments[0].venues | length' "$tmp/received.json" 2>/dev/null)" = 1 ]

# 只有休市的寫入包（files 是空的）：可以送
closures_dir="$tmp/closures"
mkdir -p "$closures_dir"
printf '{"format":1,"id":"20261227-closures","label":"測試","made_on":"2026-12-27","publish":false,"replace_drafts":[],"files":[],"closures":[{"source":{"kind":"official_site","title":"測試市場休市日","publisher":"測試市場處","url":"https://example.org/close"},"periods":[{"first_day":"2027-01-07","last_day":"2027-01-07","reason":"other","note":"測試休市說明"}],"venues":[{"name":"甲市場","district_code":"63000030"}]}]}' \
  >"$closures_dir/20261227-closures.json"
run dry-run "$closures_dir"
check "只有休市：通過格式檢查、有連資料庫" psql_called
check "只有休市：結束碼 0" [ "$code" -eq 0 ]
check "只有休市：休市有送出" [ "$(jq -r '.[0].closures[0] | "\(.periods | length)/\(.venues | length)"' "$tmp/received.json" 2>/dev/null)" = 1/1 ]

# ---- psql 失敗 ----
FAKE_EXIT=2 FAKE_ERR='psql: error: connection to server at "aws-1-ap-northeast-1.pooler.supabase.com" (1.2.3.4), port 5432 failed: FATAL:  password authentication failed for user "postgres.abcdefghijklmnopqrst"'
run apply
check "連不上：結束碼 1" [ "$code" -eq 1 ]
check "連不上：說明" has "連不上資料庫"
check "連不上：不印連線錯誤原文（主機、帳號）" lacks "abcdefghijklmnopqrst"
check "連不上：不印 IP" lacks "1.2.3.4"

long="$(printf 'x%.0s' $(seq 1 300))"
FAKE_EXIT=3 FAKE_ERR="psql:/w/apply-bundles.sql:300: NOTICE:  雜訊
psql:/w/apply-bundles.sql:301: ERROR:  第一個錯誤 $long
psql:/w/apply-bundles.sql:302: ERROR:  第二個錯誤"
run apply
check "SQL 出錯：結束碼 1" [ "$code" -eq 1 ]
check "SQL 出錯：全部退回" has "寫入途中出錯，全部退回"
check "SQL 出錯：印第一個錯誤" has "第一個錯誤"
check "SQL 出錯：不印第二個錯誤" lacks "第二個錯誤"
check "SQL 出錯：錯誤截斷在 200 字" bash -c "! grep -qE 'x{200}' '$tmp/stdout'"

FAKE_EXIT=0 FAKE_ERR='' FAKE_OUT='不是 JSON'
run apply
check "看不懂的輸出：結束碼 1" [ "$code" -eq 1 ]
check "看不懂的輸出：說明" has "看不懂寫入結果"

# ---- 成功（正式寫入） ----
ok_result='{"ok":true,"apply":true,"bundles":[
 {"id":"20261209-first","ok":true,"status":"already"},
 {"id":"20261210-second","ok":true,"status":"written",
  "replace":{"replaced":2,"kept":{},"not_found":0},
  "files":[
   {"entity_type":"venue_sessions","rows":50,"sent":50,"created":50,"duplicates":0,"skipped_deleted":0,"errors":[],"status":"written"},
   {"entity_type":"venues","rows":45,"sent":45,"created":44,"duplicates":1,"skipped_deleted":0,"errors":[],"status":"written"},
   {"entity_type":"venues","rows":21,"sent":20,"created":20,"duplicates":0,"skipped_deleted":1,"errors":[],"status":"written"}],
  "publish":{"published":44,"failed":0,"failed_kinds":{},"kept_estimated":20}}],
 "totals":{"published":44,"closed":0,"draft":20,"draft_estimated":20,"sessions":50}}'
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c .)"
run apply
check "寫入成功：結束碼 0" [ "$code" -eq 0 ]
check "寫入成功：psql 收到 apply=true" arg_is "apply=true"
check "寫入成功：psql 用 ON_ERROR_STOP" arg_is "ON_ERROR_STOP=1"
check "寫入成功：寫入包照檔名排序合成一個陣列" \
  [ "$(jq -r '[.[].id] | join(",")' "$tmp/received.json" 2>/dev/null)" = "20261209-first,20261210-second" ]
check "寫入成功：寫過的包說略過" has "- 20261209-first：之前已經寫入過，這次略過"
check "寫入成功：同一種資料加總、場地排前面" \
  has "- 20261210-second：場地新增 64（已經有 1）（刪除過、不重建 1）、營業時段新增 50；換掉來源不對的舊草稿 2；發佈 44（位置要確認、留在草稿 20）"
check "寫入成功：正式資料庫現在的數字" has "正式資料庫現在：公開 44、草稿 20（位置要確認 20）、暫停或歇業 0、營業時段 50"
check "寫入成功：跟創辦人說重新打開 App" has "已寫入。創辦人重新打開 App（Expo Go）就看得到。"
check "寫入成功：摘要頁也有報告" summary_has "營業時段新增 50"
check "寫入成功：摘要頁有標題" summary_has "### 寫入正式資料庫（2 包）"
check "寫入成功：沒有警告" lacks "::warning"

# ---- 試跑 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.apply = false')"
run dry-run
check "試跑：結束碼 0" [ "$code" -eq 0 ]
check "試跑：psql 收到 apply=false" arg_is "apply=false"
check "試跑：說明會退回" has "試跑結束：以上都已退回"
check "試跑：數字標成試跑後的樣子" has "正式資料庫（試跑後的樣子）：公開 44"
check "試跑：不說已寫入" lacks "已寫入。"

# ---- 位置確認（只有位置確認的寫入包：沒有檔案那一段） ----
loc_result='{"ok":true,"apply":true,"bundles":[
 {"id":"20261209-pin","ok":true,"status":"written","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
  "locations":{"moved":19,"accepted":2,"already":1,"deleted":1,"errors":[]},
  "publish":{"published":21,"failed":0,"failed_kinds":{},"kept_estimated":0}}],
 "totals":{"published":66,"closed":0,"draft":0,"draft_estimated":0,"sessions":50}}'
FAKE_OUT="$(printf '%s' "$loc_result" | jq -c .)"
run apply "$loc_dir"
check "位置確認：結束碼 0" [ "$code" -eq 0 ]
check "位置確認：一行說清楚改了幾個、不動幾個、發佈幾個" \
  has "- 20261209-pin：位置確認 21（改位置 19、位置沒錯 2）（已經確認過、不動 1）（刪除了、不動 1）；發佈 21"
check "位置確認：沒有檔案時不印空的一段" lacks "20261209-pin：；"
check "位置確認：不印名稱與依據（公開紀錄）" lacks "甲市場"

# ---- 分類調整（只有分類調整的寫入包：不發佈，所以只有一段） ----
legal_result='{"ok":true,"apply":true,"bundles":[
 {"id":"20261209-reclass","ok":true,"status":"written","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
  "legal_bases":{"changed":8,"already":1,"kept":1,"deleted":1,"errors":[]},"publish":null}],
 "totals":{"published":66,"closed":0,"draft":0,"draft_estimated":0,"sessions":50}}'
FAKE_OUT="$(printf '%s' "$legal_result" | jq -c .)"
run apply "$legal_dir"
check "分類調整：結束碼 0" [ "$code" -eq 0 ]
check "分類調整：一行說清楚改了幾個、不動幾個（各自的原因）" \
  has "- 20261209-reclass：分類調整 8（已經是新的分類、不動 1）（創辦人改成別的分類、不動 1）（刪除了、不動 1）"
check "分類調整：不發佈（沒有發佈那一段）" lacks "20261209-reclass：分類調整 8（已經是新的分類、不動 1）（創辦人改成別的分類、不動 1）（刪除了、不動 1）；"
check "分類調整：不印名稱與依據（公開紀錄）" lacks "甲市場"
check "分類調整：不印依據" lacks "測試依據"
FAKE_OUT="$(printf '%s' "$legal_result" | jq -c '.bundles[0].legal_bases = {"changed":11,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply "$legal_dir"
check "分類調整：全部改好時只寫數字" has "- 20261209-reclass：分類調整 11"
check "分類調整：全部改好時沒有括號說明" lacks "分類調整 11（"

# ---- 類型調整（只有類型調整的寫入包：不發佈，所以只有一段） ----
kinds_result='{"ok":true,"apply":true,"bundles":[
 {"id":"20261210-kind","ok":true,"status":"written","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
  "venue_kinds":{"changed":8,"already":1,"kept":1,"deleted":1,"errors":[]},"publish":null}],
 "totals":{"published":66,"closed":0,"draft":0,"draft_estimated":0,"sessions":50}}'
FAKE_OUT="$(printf '%s' "$kinds_result" | jq -c .)"
run apply "$kinds_dir"
check "類型調整：結束碼 0" [ "$code" -eq 0 ]
check "類型調整：一行說清楚改了幾個、不動幾個（各自的原因）" \
  has "- 20261210-kind：類型調整 8（已經是新的類型、不動 1）（創辦人改成別的類型、不動 1）（刪除了、不動 1）"
check "類型調整：不發佈（沒有發佈那一段）" lacks "（刪除了、不動 1）；"
check "類型調整：不印名稱（公開紀錄）" lacks "甲市場"
check "類型調整：不印依據" lacks "測試類型依據"
FAKE_OUT="$(printf '%s' "$kinds_result" | jq -c '.bundles[0].venue_kinds = {"changed":11,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply "$kinds_dir"
check "類型調整：全部改好時只寫數字" has "- 20261210-kind：類型調整 11"
check "類型調整：全部改好時沒有括號說明" lacks "類型調整 11（"

# ---- 行政區指定（只有行政區指定的寫入包：不發佈，所以只有一段） ----
dist_result='{"ok":true,"apply":true,"bundles":[
 {"id":"20261211-district","ok":true,"status":"written","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
  "districts":{"changed":3,"already":1,"kept":1,"deleted":1,"errors":[]},"publish":null}],
 "totals":{"published":792,"closed":0,"draft":20,"draft_estimated":19,"sessions":238}}'
FAKE_OUT="$(printf '%s' "$dist_result" | jq -c .)"
run apply "$dist_dir"
check "行政區指定：結束碼 0" [ "$code" -eq 0 ]
check "行政區指定：一行說清楚改了幾個、不動幾個（各自的原因）" \
  has "- 20261211-district：行政區指定 3（已經在新的區、不動 1）（創辦人指定過現在的區、不動 1）（刪除了、不動 1）"
check "行政區指定：不發佈（沒有發佈那一段）" lacks "（刪除了、不動 1）；"
check "行政區指定：不印名稱（公開紀錄）" lacks "甲市場"
check "行政區指定：不印依據" lacks "測試行政區依據"
check "行政區指定：不印區的代碼" lacks "66000020"
FAKE_OUT="$(printf '%s' "$dist_result" | jq -c '.bundles[0].districts = {"changed":3,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply "$dist_dir"
check "行政區指定：全部改好時只寫數字" has "- 20261211-district：行政區指定 3"
check "行政區指定：全部改好時沒有括號說明" lacks "行政區指定 3（"

# ---- 營業時段刪除＋檔案＋別名補充（夜市修正包的樣子）：刪除排最前面（先刪錯的再寫對的），別名在行政區指定之前 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].session_removals = {"removed":5,"already":0,"deleted":0,"errors":[]}
  | .bundles[1].venue_kinds = {"changed":3,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .bundles[1].aliases = {"changed":28,"already":0,"deleted":0,"added":40,"errors":[]}
  | .bundles[1].districts = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply
check "刪除＋檔案＋別名：各段的順序" \
  has "- 20261210-second：營業時段刪除 5；場地新增 64（已經有 1）（刪除過、不重建 1）、營業時段新增 50；類型調整 3；別名補充 28 個場地（加了 40 個別名）；行政區指定 1；換掉來源不對的舊草稿 2；發佈 44"
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].session_removals = {"removed":3,"already":1,"deleted":1,"errors":[]}
  | .bundles[1].aliases = {"changed":2,"already":1,"deleted":1,"added":3,"errors":[]}')"
run apply
check "刪除：已經刪掉、場地刪除了的分開寫" has "營業時段刪除 3（已經刪掉、不動 1）（場地刪除了、不動 1）；"
check "別名：都已經有了、刪除了的分開寫" has "別名補充 2 個場地（加了 3 個別名）（別名都已經有了、不動 1）（刪除了、不動 1）"

# ---- 攤位清單：接在別名補充後面、行政區指定前面（寫入的順序）；只有攤位清單的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].aliases = {"changed":1,"already":0,"deleted":0,"added":1,"errors":[]}
  | .bundles[1].stall_lists = {"created":30,"replaced":4,"unchanged":1,"deleted":0,"errors":[]}
  | .bundles[1].districts = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .totals.stall_lists = 35')"
run apply
check "攤位清單：各段的順序（別名 → 攤位清單 → 行政區指定）" \
  has "別名補充 1 個場地（加了 1 個別名）；攤位清單新增 30、換新版 4（內容一樣、不動 1）；行政區指定 1；"
check "攤位清單：總數有攤位清單的份數" has "營業時段 50、攤位清單 35 份"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261211-stall" | .files = [] | .publish = null | .replace.replaced = 0
  | .stall_lists = {"created":35,"replaced":0,"unchanged":0,"deleted":2,"errors":[]}]' <<<"$ok_result")"
run apply "$stall_dir"
check "只有攤位清單：一行說清楚新增幾個、刪除了不動幾個" has "- 20261211-stall：攤位清單新增 35、換新版 0（場地刪除了、不動 2）"
check "只有攤位清單：不發佈（沒有發佈那一段）" lacks "（場地刪除了、不動 2）；"
check "只有攤位清單：沒有攤位清單總數時寫 0（舊的資料庫回傳）" has "營業時段 50、攤位清單 0 份"
check "只有攤位清單：不印營業項目原文（公開紀錄）" lacks "蕃薯潘地瓜球"
check "只有攤位清單：不印場地名稱" lacks "甲夜市"

# ---- 招商：接在攤位清單後面、行政區指定前面（寫入的順序）；只有招商的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].stall_lists = {"created":2,"replaced":0,"unchanged":0,"deleted":0,"errors":[]}
  | .bundles[1].recruitments = {"created":3,"unchanged":1,"deleted":0,"errors":[]}
  | .bundles[1].districts = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .totals.recruitments = 4')"
run apply
check "招商：各段的順序（攤位清單 → 招商 → 行政區指定）" \
  has "攤位清單新增 2、換新版 0；招商新增 3（內容一樣、不動 1）；行政區指定 1；"
check "招商：總數有招商筆數" has "攤位清單 0 份、招商 4 筆"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261211-recruit" | .files = [] | .publish = null | .replace.replaced = 0
  | .recruitments = {"created":3,"unchanged":0,"deleted":1,"errors":[]}]' <<<"$ok_result")"
run apply "$recruit_dir"
check "只有招商：一行說清楚新增幾個、刪除了不動幾個" has "- 20261211-recruit：招商新增 3（場地刪除了、不動 1）"
check "只有招商：不發佈（沒有發佈那一段）" lacks "（場地刪除了、不動 1）；"
check "只有招商：沒有招商總數時寫 0（舊的資料庫回傳）" has "攤位清單 0 份、招商 0 筆"
check "只有招商：不印場地名稱（公開紀錄）" lacks "甲市場"
check "只有招商：不印招商內容" lacks "以百貨類為優"
# 換掉舊公告的：接在新增後面；沒有的話不寫（之前的 migration 回傳沒有這個數字，也不能壞掉）
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261211-recruit" | .files = [] | .publish = null | .replace.replaced = 0
  | .recruitments = {"created":1,"replaced":12,"unchanged":2,"deleted":1,"errors":[]}]' <<<"$ok_result")"
run apply "$recruit_dir"
check "招商換新版：新增後面寫換了幾筆、不動的分開寫" \
  has "- 20261211-recruit：招商新增 1、換新版 12（內容一樣、不動 2）（場地刪除了、不動 1）"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261211-recruit" | .files = [] | .publish = null | .replace.replaced = 0
  | .recruitments = {"created":3,"replaced":0,"unchanged":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$recruit_dir"
check "招商沒有換新版：不寫「換新版 0」" bash -c "grep -qF -- '：招商新增 3' '$tmp/stdout' && ! grep -qF -- '換新版' '$tmp/stdout'"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261211-rm" | .files = [] | .publish = null | .replace.replaced = 0
  | .session_removals = {"removed":1,"already":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$rm_dir"
check "只有營業時段刪除：只寫數字、不發佈" has "- 20261211-rm：營業時段刪除 1"
check "只有營業時段刪除：沒有括號說明、沒有發佈那一段" lacks "營業時段刪除 1（"
check "只有營業時段刪除：不印名稱" lacks "甲市場"
check "只有營業時段刪除：不印原因" lacks "測試刪除原因"

# ---- 地址改正：接在類型調整後面、別名補充前面（寫入的順序：搬家的場地先改位置與區，再用新的區找場地改地址） ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].locations = {"moved":2,"accepted":0,"already":0,"deleted":0,"errors":[]}
  | .bundles[1].venue_kinds = {"changed":3,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .bundles[1].addresses = {"changed":2,"already":1,"kept":1,"deleted":1,"errors":[]}
  | .bundles[1].aliases = {"changed":1,"already":0,"deleted":0,"added":1,"errors":[]}')"
run apply
check "地址改正：各段的順序（位置確認 → 類型調整 → 地址改正 → 別名補充）" \
  has "營業時段新增 50；位置確認 2（改位置 2、位置沒錯 0）；類型調整 3；地址改正 2（已經是新的地址、不動 1）（地址被改過或沒有地址、不動 1）（刪除了、不動 1）；別名補充 1 個場地（加了 1 個別名）；換掉來源不對的舊草稿 2；發佈 44"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261213-addr" | .files = [] | .publish = null | .replace.replaced = 0
  | .addresses = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$addr_dir"
check "只有地址改正：只寫數字、不發佈" has "- 20261213-addr：地址改正 1"
check "只有地址改正：沒有括號說明、沒有發佈那一段" lacks "地址改正 1（"
check "只有地址改正：不印名稱（公開紀錄）" lacks "甲市場"
check "只有地址改正：不印地址與依據" bash -c "! grep -qE '乙路2號|甲街1號|測試地址依據' '$tmp/stdout'"

# ---- 簡介更新：接在別名補充後面、管理單位與電話前面（寫入的順序）；只有簡介更新的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].aliases = {"changed":1,"already":0,"deleted":0,"added":1,"errors":[]}
  | .bundles[1].descriptions = {"changed":16,"already":1,"kept":1,"deleted":1,"errors":[]}
  | .bundles[1].contacts = {"filled":2,"already":0,"kept":0,"deleted":0,"phones":1,"errors":[]}')"
run apply
check "簡介更新：各段的順序（別名補充 → 簡介更新 → 管理單位與電話）、不動的各寫原因" \
  has "別名補充 1 個場地（加了 1 個別名）；簡介更新 16（已經是新的簡介、不動 1）（有人寫過別的簡介、不動 1）（刪除了、不動 1）；補管理單位與電話 2 個場地（有補電話 1）；"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261226-desc" | .files = [] | .publish = null | .replace.replaced = 0
  | .descriptions = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$desc_dir"
check "只有簡介更新：只寫數字、不發佈" has "- 20261226-desc：簡介更新 1"
check "只有簡介更新：沒有括號說明" lacks "簡介更新 1（"
check "只有簡介更新：沒有發佈那一段" lacks "簡介更新 1；"
check "只有簡介更新：不印名稱、簡介、網址與依據（公開紀錄）" \
  bash -c "! grep -qE '甲市場|測試簡介|news.example.org' '$tmp/stdout'"

# ---- 休市：接在招商後面、歇業註記前面（寫入的順序）；只有休市的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].recruitments = {"created":3,"unchanged":0,"deleted":0,"errors":[]}
  | .bundles[1].closures = {"created":930,"venues":30,"unchanged":2,"overlapping":3,"past":4,"deleted":1,"errors":[],
      "overlaps":[{"group":1,"index":3,"periods":[4,5]},{"group":2,"index":1,"periods":[1]}]}
  | .bundles[1].closed_venues = {"closed":2,"already":0,"confirmed":0,"draft":0,"deleted":0,"errors":[]}
  | .totals.closures = 932')"
run apply
check "休市：各段的順序（招商 → 休市 → 歇業註記）、沒寫的各寫原因" \
  has "招商新增 3；休市新增 930 段（30 個場地）（已經有了、不動 2）（和現有的休市重疊、不寫 3）（已經過了、不寫 4）（場地刪除了、不動 1）；歇業註記 2；"
check "休市：總數有幾段" has "招商 0 筆、休市 932 段"
check "休市：和現有的重疊、沒有寫的，用黃色提醒寫出是哪一包、第幾組第幾個場地的第幾段" \
  has "::warning title=有 3 段休市沒有寫::"
check "休市：提醒寫出位置與怎麼辦" \
  has "20261210-second 第 1 組第 3 個場地的第 4、5 段；20261210-second 第 2 組第 1 個場地的第 1 段。要改成公告寫的日期，請先到 App 的場地管理頁取消那一段休市。"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261227-closures" | .files = [] | .publish = null | .replace.replaced = 0
  | .closures = {"created":31,"venues":1,"unchanged":0,"overlapping":0,"past":0,"deleted":0,"overlaps":[],"errors":[]}]' <<<"$ok_result")"
run apply "$closures_dir"
check "只有休市：一行說清楚新增幾段、幾個場地" has "- 20261227-closures：休市新增 31 段（1 個場地）"
check "只有休市：沒有其他說明、不發佈（沒有發佈那一段）" bash -c "! grep -qE '31 段（1 個場地）[（；]' '$tmp/stdout'"
check "只有休市：沒有重疊就沒有黃色提醒" lacks "段休市沒有寫"
check "只有休市：沒有休市總數時寫 0（舊的資料庫回傳）" has "招商 0 筆、休市 0 段"
check "只有休市：不印場地名稱、說明、公告名稱（公開紀錄）" bash -c "! grep -qE '甲市場|測試休市說明|測試市場休市日|example.org' '$tmp/stdout'"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261227-closures" | .files = [] | .publish = null | .replace.replaced = 0
  | .closures = {"created":0,"venues":0,"unchanged":31,"overlapping":0,"past":0,"deleted":0,"overlaps":[],"errors":[]}]' <<<"$ok_result")"
run apply "$closures_dir"
check "休市都已經有了：不寫「0 個場地」" has "- 20261227-closures：休市新增 0 段（已經有了、不動 31）"

# ---- 歇業註記：接在招商、休市後面、行政區指定前面（寫入的順序）；只有歇業註記的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].recruitments = {"created":3,"unchanged":0,"deleted":0,"errors":[]}
  | .bundles[1].closed_venues = {"closed":2,"already":1,"confirmed":1,"draft":1,"deleted":1,"errors":[]}
  | .bundles[1].districts = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .totals.closed = 3')"
run apply
check "歇業註記：各段的順序（招商 → 歇業註記 → 行政區指定）、不動的各寫原因" \
  has "招商新增 3；歇業註記 2（已經是這個狀態、不動 1）（有人查證過、不動 1）（還是草稿、不動 1）（刪除了、不動 1）；行政區指定 1；"
check "歇業註記：總數看得到暫停或歇業的場地數" has "暫停或歇業 3"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261224-closed" | .files = [] | .publish = null | .replace.replaced = 0
  | .closed_venues = {"closed":1,"already":0,"confirmed":0,"draft":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$closed_dir"
check "只有歇業註記：只寫數字、不發佈" has "- 20261224-closed：歇業註記 1"
check "只有歇業註記：沒有括號說明" lacks "歇業註記 1（"
check "只有歇業註記：沒有發佈那一段" lacks "歇業註記 1；"
check "只有歇業註記：不印名稱（公開紀錄）" lacks "甲夜市"
check "只有歇業註記：不印報導標題、媒體與依據" bash -c "! grep -qE '測試歇業報導|測試日報|news.example.org|測試歇業依據' '$tmp/stdout'"
# 同一段的暫停營業、恢復營業（to）：三種分開寫、沒有的不寫；不動的共用同一組說明
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261224-closed" | .files = [] | .publish = null | .replace.replaced = 0
  | .closed_venues = {"closed":3,"paused":2,"resumed":1,"already":1,"confirmed":1,"draft":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$closed_dir"
check "暫停與恢復營業：和歇業註記分開寫，不動的寫原因" \
  has "- 20261224-closed：歇業註記 3、暫停營業 2、恢復營業 1（已經是這個狀態、不動 1）（有人查證過、不動 1）"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261224-closed" | .files = [] | .publish = null | .replace.replaced = 0
  | .closed_venues = {"closed":0,"paused":2,"resumed":0,"already":0,"confirmed":0,"draft":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$closed_dir"
check "只有暫停營業：不寫「歇業註記 0」「恢復營業 0」" has "- 20261224-closed：暫停營業 2"
check "只有暫停營業：沒有別的" bash -c "! grep -qE '歇業註記|恢復營業|暫停營業 2[（；、]' '$tmp/stdout'"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261224-closed" | .files = [] | .publish = null | .replace.replaced = 0
  | .closed_venues = {"closed":0,"paused":0,"resumed":0,"already":2,"confirmed":0,"draft":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$closed_dir"
check "三種都是 0：寫「歇業註記 0」和不動的原因（看得出這一段有跑）" has "- 20261224-closed：歇業註記 0（已經是這個狀態、不動 2）"

# ---- 管理單位與電話：接在別名補充後面、攤位清單前面（寫入的順序）；只有這一段的寫入包不發佈 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].aliases = {"changed":1,"already":0,"deleted":0,"added":1,"errors":[]}
  | .bundles[1].contacts = {"filled":47,"already":2,"kept":1,"deleted":1,"phones":38,"errors":[]}
  | .bundles[1].stall_lists = {"created":2,"replaced":0,"unchanged":0,"deleted":0,"errors":[]}')"
run apply
check "管理單位與電話：各段的順序（別名補充 → 管理單位與電話 → 攤位清單）、不動的各寫原因" \
  has "別名補充 1 個場地（加了 1 個別名）；補管理單位與電話 47 個場地（有補電話 38）（已經有了、不動 2）（有人查證過、已歇業或已經有不同的、不動 1）（刪除了、不動 1）；攤位清單新增 2、換新版 0；"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20261225-contacts" | .files = [] | .publish = null | .replace.replaced = 0
  | .contacts = {"filled":1,"already":0,"kept":0,"deleted":0,"phones":1,"errors":[]}]' <<<"$ok_result")"
run apply "$contacts_dir"
check "只有管理單位與電話：寫數字、不發佈" has "- 20261225-contacts：補管理單位與電話 1 個場地（有補電話 1）"
check "只有管理單位與電話：沒有其他括號說明、沒有發佈那一段" lacks "（有補電話 1）（"
check "只有管理單位與電話：沒有發佈那一段" lacks "（有補電話 1）；"
check "只有管理單位與電話：不印名稱、管理單位、電話、網址與依據（公開紀錄）" \
  bash -c "! grep -qE '甲市場|測試羅東鎮公所|954-5102|data.example.org|測試電話依據' '$tmp/stdout'"

# ---- 攤位費方案結束：在檔案之前做（同名的新方案才不會被當成重複），所以排在營業時段刪除後面、檔案前面 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].session_removals = {"removed":1,"already":0,"deleted":0,"errors":[]}
  | .bundles[1].fee_ends = {"ended":17,"removed":1,"already":2,"deleted":1,"errors":[]}
  | .bundles[1].files = [{"entity_type":"stall_fee_plans","rows":17,"sent":17,"created":17,"duplicates":0,"skipped_deleted":0,"errors":[],"status":"written"}]
  | .bundles[1].recruitments = {"created":0,"replaced":13,"unchanged":0,"deleted":0,"errors":[]}')"
run apply
check "攤位費方案結束：各段的順序（營業時段刪除 → 方案結束 → 檔案 → 招商）、結束與直接刪掉的加總、不動的各寫原因" \
  has "營業時段刪除 1；攤位費方案結束 18（其中 1 個還沒生效過、直接刪掉）（已經結束、不動 2）（場地刪除了、不動 1）；攤位費方案新增 17；招商新增 0、換新版 13；"
FAKE_OUT="$(jq -c '.bundles = [.bundles[1] | .id = "20270105-fee-end" | .files = [] | .publish = null | .replace.replaced = 0
  | .fee_ends = {"ended":1,"removed":0,"already":0,"deleted":0,"errors":[]}]' <<<"$ok_result")"
run apply "$fee_end_dir"
check "只有攤位費方案結束：只寫數字、不發佈" has "- 20270105-fee-end：攤位費方案結束 1"
check "只有攤位費方案結束：沒有括號說明" lacks "攤位費方案結束 1（"
check "只有攤位費方案結束：沒有發佈那一段" lacks "攤位費方案結束 1；"
check "只有攤位費方案結束：不印場地、方案名稱與原因（公開紀錄）" bash -c "! grep -qE '甲市場|測試短期出租|測試結束原因' '$tmp/stdout'"

# 檔案＋位置確認同一包：檔案那一段在前
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].locations = {"moved":1,"accepted":0,"already":0,"deleted":0,"errors":[]}')"
run apply
check "檔案＋位置確認：各段用「；」分開" \
  has "營業時段新增 50；位置確認 1（改位置 1、位置沒錯 0）；換掉來源不對的舊草稿 2；發佈 44"
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].locations = {"moved":1,"accepted":0,"already":0,"deleted":0,"errors":[]}
  | .bundles[1].legal_bases = {"changed":2,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply
check "檔案＋位置確認＋分類調整：分類調整接在位置確認後面" \
  has "營業時段新增 50；位置確認 1（改位置 1、位置沒錯 0）；分類調整 2；換掉來源不對的舊草稿 2；發佈 44"
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].legal_bases = {"changed":2,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .bundles[1].venue_kinds = {"changed":3,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply
check "檔案＋分類調整＋類型調整：類型調整接在分類調整後面" \
  has "營業時段新增 50；分類調整 2；類型調整 3；換掉來源不對的舊草稿 2；發佈 44"
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].venue_kinds = {"changed":3,"already":0,"kept":0,"deleted":0,"errors":[]}
  | .bundles[1].districts = {"changed":1,"already":0,"kept":0,"deleted":0,"errors":[]}')"
run apply
check "檔案＋類型調整＋行政區指定：行政區指定接在類型調整後面" \
  has "營業時段新增 50；類型調整 3；行政區指定 1；換掉來源不對的舊草稿 2；發佈 44"

# ---- 寫入成功但要留意 ----
FAKE_OUT="$(printf '%s' "$ok_result" | jq -c '.bundles[1].publish.failed = 2 | .bundles[1].publish.failed_kinds = {"PT409":2}
  | .bundles[1].replace.kept = {"匯入後改過":1}')"
run apply
check "要留意：仍是成功" [ "$code" -eq 0 ]
check "要留意：發佈失敗的數量與代碼" has "有 2 個場地沒有發佈::資料已經寫入，這些場地留在草稿（錯誤代碼：PT409 2）"
check "要留意：沒換掉的舊草稿" has "有舊草稿沒有換掉::它們不符合自動換掉的條件，所以沒有動（匯入後改過 1）"

# ---- 沒有寫入的各種原因 ----
reason_case() { # reason_case <reason> <期望的字>
  FAKE_OUT="{\"ok\":false,\"apply\":true,\"reason\":\"$1\"}"
  run apply
  check "$1：結束碼 1" [ "$code" -eq 1 ]
  check "$1：說明" has "$2"
  check "$1：不說已寫入" lacks "已寫入。"
}
reason_case not_deployed "請先跑 Supabase Deploy 的 apply"
reason_case no_admin "請先跑 Supabase Deploy 的 grant-first-admin"
reason_case no_bundles "沒有收到任何寫入包"
reason_case something_new "something_new"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261209-first","ok":true,"status":"already"},
  {"id":"20261210-second","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},
   "files":[{"entity_type":"venues","rows":2,"sent":2,"created":2,"duplicates":0,"skipped_deleted":0,"errors":[],"status":"written"},
            {"entity_type":"venue_sessions","rows":3,"sent":3,"created":1,"duplicates":0,"skipped_deleted":0,
             "errors":[{"row_no":3,"kind":"找不到場地"},{"row_no":4,"kind":"其他"}],"status":"written"}]}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply
check "有列寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "有列寫不進去：標題有寫入包代碼" has "寫入包 20261210-second 有資料寫不進去"
check "有列寫不進去：列號與原因類別" has "第 3 列（找不到場地）、第 4 列（其他）"
check "有列寫不進去：每包一行標出寫不進去的數量" has "營業時段新增 1（寫不進去 2）"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261209-pin","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "locations":{"moved":1,"accepted":0,"already":0,"deleted":0,
                "errors":[{"index":2,"kind":"找不到場地"},{"index":5,"kind":"行政區對不上"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$loc_dir"
check "位置確認寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "位置確認寫不進去：第幾個與原因類別" has "第 2 個位置確認（找不到場地）、第 5 個位置確認（行政區對不上）"
check "位置確認寫不進去：每包一行標出數量" has "位置確認 1（改位置 1、位置沒錯 0）（寫不進去 2）"
check "位置確認寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261209-reclass","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "legal_bases":{"changed":9,"already":0,"kept":0,"deleted":0,
                  "errors":[{"index":3,"kind":"找不到場地"},{"index":7,"kind":"其他"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$legal_dir"
check "分類調整寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "分類調整寫不進去：第幾個與原因類別" has "第 3 個分類調整（找不到場地）、第 7 個分類調整（其他）"
check "分類調整寫不進去：每包一行標出數量" has "分類調整 9（寫不進去 2）"
check "分類調整寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261210-kind","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "venue_kinds":{"changed":10,"already":0,"kept":0,"deleted":0,
                  "errors":[{"index":4,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$kinds_dir"
check "類型調整寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "類型調整寫不進去：第幾個與原因類別" has "第 4 個類型調整（找不到場地）"
check "類型調整寫不進去：每包一行標出數量" has "類型調整 10（寫不進去 1）"
check "類型調整寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261211-district","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "districts":{"changed":1,"already":0,"kept":0,"deleted":0,
                "errors":[{"index":2,"kind":"找不到場地"},{"index":3,"kind":"那一區已經有同名的場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$dist_dir"
check "行政區指定寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "行政區指定寫不進去：第幾個與原因類別" has "第 2 個行政區指定（找不到場地）、第 3 個行政區指定（那一區已經有同名的場地）"
check "行政區指定寫不進去：每包一行標出數量" has "行政區指定 1（寫不進去 2）"
check "行政區指定寫不進去：不說已寫入" lacks "已寫入。"
check "行政區指定寫不進去：不印名稱" lacks "甲市場"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261211-rm","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},
   "session_removals":{"removed":3,"already":0,"deleted":0,
                       "errors":[{"index":2,"kind":"找不到這個時段"},{"index":4,"kind":"創辦人確認或改過這個時段"}]},
   "files":[{"entity_type":"venue_sessions","rows":3,"sent":3,"created":2,"duplicates":0,"skipped_deleted":0,
             "errors":[{"row_no":4,"kind":"找不到場地"}],"status":"written"}],
   "aliases":{"changed":5,"already":0,"deleted":0,"added":7,"errors":[{"index":6,"kind":"加完超過 20 個別名"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$rm_dir"
check "刪除與別名寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "刪除與別名寫不進去：第幾個與原因類別（照寫入順序：刪除→檔案→別名）" \
  has "第 2 個營業時段刪除（找不到這個時段）、第 4 個營業時段刪除（創辦人確認或改過這個時段）、第 4 列（找不到場地）、第 6 個別名補充（加完超過 20 個別名）"
check "刪除寫不進去：每包一行標出數量" has "營業時段刪除 3（刪不掉 2）；營業時段新增 2（寫不進去 1）；別名補充 5 個場地（加了 7 個別名）（寫不進去 1）"
check "刪除與別名寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261213-addr","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "venue_kinds":{"changed":1,"already":0,"kept":0,"deleted":0,"errors":[{"index":2,"kind":"找不到場地"}]},
   "addresses":{"changed":1,"already":0,"kept":0,"deleted":0,"errors":[{"index":2,"kind":"找不到場地"},{"index":3,"kind":"其他"}]},
   "aliases":{"changed":1,"already":0,"deleted":0,"added":1,"errors":[{"index":1,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$addr_dir"
check "地址改正寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "地址改正寫不進去：第幾個與原因類別（照寫入順序：類型調整→地址改正→別名）" \
  has "第 2 個類型調整（找不到場地）、第 2 個地址改正（找不到場地）、第 3 個地址改正（其他）、第 1 個別名補充（找不到場地）"
check "地址改正寫不進去：每包一行標出數量" has "類型調整 1（寫不進去 1）；地址改正 1（寫不進去 2）；別名補充 1 個場地（加了 1 個別名）（寫不進去 1）"
check "地址改正寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261226-desc","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "aliases":{"changed":0,"already":0,"deleted":0,"added":0,"errors":[{"index":1,"kind":"找不到場地"}]},
   "descriptions":{"changed":2,"already":0,"kept":0,"deleted":0,"errors":[{"index":2,"kind":"找不到場地"},{"index":4,"kind":"其他"}]},
   "contacts":{"filled":0,"already":0,"kept":0,"deleted":0,"phones":0,"errors":[{"index":3,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$desc_dir"
check "簡介更新寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "簡介更新寫不進去：第幾個與原因類別（照寫入順序：別名→簡介更新→管理單位與電話）" \
  has "第 1 個別名補充（找不到場地）、第 2 個簡介更新（找不到場地）、第 4 個簡介更新（其他）、第 3 個管理單位與電話（找不到場地）"
check "簡介更新寫不進去：每包一行標出數量" has "簡介更新 2（寫不進去 2）；補管理單位與電話 0 個場地"
check "簡介更新寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261211-stall","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "stall_lists":{"created":10,"replaced":0,"unchanged":0,"deleted":0,
                  "errors":[{"group":1,"index":3,"kind":"找不到場地"},{"group":2,"index":null,"kind":"資料來源不對"},
                            {"group":2,"index":7,"kind":"營業項目不對"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$stall_dir"
check "攤位清單寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "攤位清單寫不進去：第幾組第幾個場地與原因類別（整組的問題不寫第幾個）" \
  has "第 1 組攤位清單的第 3 個場地（找不到場地）、第 2 組攤位清單（資料來源不對）、第 2 組攤位清單的第 7 個場地（營業項目不對）"
check "攤位清單寫不進去：每包一行標出數量" has "攤位清單新增 10、換新版 0（寫不進去 3）"
check "攤位清單寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261211-recruit","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "recruitments":{"created":0,"unchanged":0,"deleted":0,
                   "errors":[{"group":1,"index":2,"kind":"找不到場地"},{"group":2,"index":null,"kind":"資料來源不對"},
                             {"group":3,"index":1,"kind":"招商中沒有結束日"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$recruit_dir"
check "招商寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "招商寫不進去：第幾份公告第幾個場地與原因類別（整份公告的問題不寫第幾個）" \
  has "第 1 份招商公告的第 2 個場地（找不到場地）、第 2 份招商公告（資料來源不對）、第 3 份招商公告的第 1 個場地（招商中沒有結束日）"
check "招商寫不進去：每包一行標出數量" has "招商新增 0（寫不進去 3）"
check "招商寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261227-closures","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "recruitments":{"created":0,"unchanged":0,"deleted":0,"errors":[{"group":1,"index":2,"kind":"找不到場地"}]},
   "closures":{"created":31,"venues":1,"unchanged":0,"overlapping":1,"past":0,"deleted":0,
               "overlaps":[{"group":1,"index":1,"periods":[2]}],
               "errors":[{"group":1,"index":4,"period":null,"kind":"找不到場地"},{"group":2,"index":null,"period":3,"kind":"兩段日期重疊"},
                         {"group":3,"index":null,"period":null,"kind":"資料來源不對"}]},
   "closed_venues":{"closed":0,"already":0,"confirmed":0,"draft":0,"deleted":0,"errors":[{"index":1,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$closures_dir"
check "休市寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "休市寫不進去：第幾組第幾個場地或第幾段與原因類別（整組的問題都不寫；照寫入順序：招商→休市→歇業註記）" \
  has "第 1 份招商公告的第 2 個場地（找不到場地）、第 1 組休市的第 4 個場地（找不到場地）、第 2 組休市的第 3 段（兩段日期重疊）、第 3 組休市（資料來源不對）、第 1 個歇業註記（找不到場地）"
check "休市寫不進去：每包一行標出數量" has "休市新增 31 段（1 個場地）（和現有的休市重疊、不寫 1）（寫不進去 3）；歇業註記 0（寫不進去 1）"
check "休市寫不進去：不說已寫入、也不叫人去取消休市（這次什麼都沒寫）" bash -c "! grep -qE '已寫入。|段休市沒有寫' '$tmp/stdout'"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261224-closed","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "recruitments":{"created":0,"unchanged":0,"deleted":0,"errors":[{"group":1,"index":2,"kind":"找不到場地"}]},
   "closed_venues":{"closed":1,"already":0,"confirmed":0,"draft":0,"deleted":0,
                    "errors":[{"index":2,"kind":"找不到場地"},{"index":3,"kind":"資料來源不對"}]},
   "districts":{"changed":0,"already":0,"kept":0,"deleted":0,"errors":[{"index":1,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$closed_dir"
check "歇業註記寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "歇業註記寫不進去：第幾個與原因類別（照寫入順序：招商→歇業註記→行政區指定）" \
  has "第 1 份招商公告的第 2 個場地（找不到場地）、第 2 個歇業註記（找不到場地）、第 3 個歇業註記（資料來源不對）、第 1 個行政區指定（找不到場地）"
check "歇業註記寫不進去：每包一行標出數量" has "招商新增 0（寫不進去 1）；歇業註記 1（寫不進去 2）；行政區指定 0（寫不進去 1）"
check "歇業註記寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20261225-contacts","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},"files":[],
   "aliases":{"changed":0,"already":0,"deleted":0,"added":0,"errors":[{"index":1,"kind":"找不到場地"}]},
   "contacts":{"filled":3,"already":0,"kept":0,"deleted":0,"phones":2,
               "errors":[{"index":2,"kind":"找不到場地"},{"index":4,"kind":"管理單位或電話不對"}]},
   "stall_lists":{"created":0,"replaced":0,"unchanged":0,"deleted":0,"errors":[{"group":1,"index":3,"kind":"找不到場地"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$contacts_dir"
check "管理單位與電話寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "管理單位與電話寫不進去：第幾個與原因類別（照寫入順序：別名→管理單位與電話→攤位清單）" \
  has "第 1 個別名補充（找不到場地）、第 2 個管理單位與電話（找不到場地）、第 4 個管理單位與電話（管理單位或電話不對）、第 1 組攤位清單的第 3 個場地（找不到場地）"
check "管理單位與電話寫不進去：每包一行標出數量" has "補管理單位與電話 3 個場地（有補電話 2）（寫不進去 2）；攤位清單新增 0"
check "管理單位與電話寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[
  {"id":"20270105-fee-end","ok":false,"reason":"row_errors","replace":{"replaced":0,"kept":{},"not_found":0},
   "session_removals":{"removed":0,"already":0,"deleted":0,"errors":[{"index":1,"kind":"找不到這個時段"}]},
   "fee_ends":{"ended":3,"removed":0,"already":0,"deleted":0,
               "errors":[{"index":2,"kind":"找不到這個方案"},{"index":5,"kind":"創辦人確認或改過這個方案"}]},
   "files":[{"entity_type":"stall_fee_plans","rows":4,"sent":4,"created":3,"duplicates":0,"skipped_deleted":0,
             "errors":[{"row_no":4,"kind":"找不到場地"}],"status":"failed"}],
   "recruitments":{"created":0,"replaced":1,"unchanged":0,"deleted":0,"errors":[{"group":1,"index":2,"kind":"找不到要換的招商"}]}}]}'
FAKE_OUT="$(printf '%s' "$FAKE_OUT" | jq -c .)"
run apply "$fee_end_dir"
check "攤位費方案結束寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "攤位費方案結束寫不進去：第幾個與原因類別（照寫入順序：營業時段刪除→方案結束→檔案→招商）" \
  has "第 1 個營業時段刪除（找不到這個時段）、第 2 個攤位費方案結束（找不到這個方案）、第 5 個攤位費方案結束（創辦人確認或改過這個方案）、第 4 列（找不到場地）、第 1 份招商公告的第 2 個場地（找不到要換的招商）"
check "攤位費方案結束寫不進去：每包一行標出數量" has "攤位費方案結束 3（結束不了 2）；攤位費方案新增 3（寫不進去 1）；招商新增 0、換新版 1（寫不進去 1）"
check "攤位費方案結束寫不進去：不說已寫入" lacks "已寫入。"

FAKE_OUT='{"ok":false,"apply":true,"reason":"bundle_failed","bundles":[{"ok":false,"reason":"invalid","detail":"格式版本不是 1"}]}'
run apply
check "伺服器說格式不對：結束碼 1" [ "$code" -eq 1 ]
check "伺服器說格式不對：說明" has "- 寫入包格式不對：格式版本不是 1"
check "伺服器說格式不對：標題" has "寫入包 （代碼不明） 格式不對"

# ---- 任何情況都不印密碼 ----
for f in "$tmp/stdout" "$tmp/summary.md"; do
  check "不印密碼（$(basename "$f")）" bash -c "! grep -qF '$SECRET' '$f'"
done

echo "apply-bundles.sh 離線測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
