#!/usr/bin/env bash
# 直接寫入正式資料庫（ADR-0017）：把 supabase/data/ 的寫入包寫進去，試跑或正式寫入。
# 由 Supabase Deploy 的 data-dry-run／data-apply 模式執行（GitHub Actions）；Claude 產生寫入包、推上 GitHub、
# 先試跑看數字對不對，再正式寫入。創辦人不用做任何事，重新打開 App 就看得到。
#
# 做法：全部寫入包合成一個 JSON 陣列，交給 apply-bundles.sql（psql，同一個交易）。SQL 只呼叫 App「CSV 匯入」
#   同一組 RPC，規則見 apply-bundles.sql 檔頭。這支只負責：找寫入包、先用 jq 擋掉格式不對的、執行、把結果翻成中文。
# 公開紀錄：Actions 紀錄人人看得到，只印數字、列號、原因類別與寫入包代碼；不印 id、名稱、錯誤全文、連線資訊。
#
# 用法：bash scripts/data/apply-bundles.sh <連線檔> <dry-run|apply> [寫入包資料夾，預設 supabase/data]
#   連線檔由 scripts/supabase/pooler-db-url.sh 產生（裡面有密碼，所以用檔案傳）
# 結束碼：0＝成功（或沒有寫入包）；1＝沒有寫入、要處理（::error 寫明下一步）
# 自我測試：bash scripts/data/apply-bundles.test.sh（離線、假的 psql）、
#           bash scripts/data/apply-bundles.db-test.sh（本機 PostGIS 實際寫入，CI 的 database job）
set -uo pipefail

url_file="${1:?用法：apply-bundles.sh <連線檔> <dry-run|apply> [寫入包資料夾]}"
mode="${2:?用法：apply-bundles.sh <連線檔> <dry-run|apply> [寫入包資料夾]}"
here="$(cd "$(dirname "$0")" && pwd)"
dir="${3:-$here/../../supabase/data}"
ask_claude='請把這次的 Actions 紀錄給 Claude 看（紀錄裡沒有密碼與帳號資料）。'

case "$mode" in
  dry-run) apply=false ;;
  apply) apply=true ;;
  *)
    echo "::error title=模式不對::只能是 dry-run（試跑）或 apply（寫入）。"
    exit 1
    ;;
esac
if [ ! -s "$url_file" ]; then
  echo "::error title=沒有資料庫連線::找不到連線設定，請確認前面「準備資料庫連線」那一步有成功。"
  exit 1
fi
if ! command -v psql >/dev/null 2>&1; then
  echo "::error title=沒有 psql::這台機器沒有安裝 PostgreSQL 用戶端（psql），前面「安裝 psql」那一步可能失敗了。$ask_claude"
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
summary() { # 同時寫到 Actions 的摘要頁（手機上比紀錄好讀）
  echo "$1"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "$1" >>"$GITHUB_STEP_SUMMARY"; fi
}

# ---- 1. 找寫入包（檔名排序＝寫入順序；代碼開頭是日期） ----
shopt -s nullglob
files=()
while IFS= read -r f; do files+=("$f"); done < <(printf '%s\n' "$dir"/*.json | LC_ALL=C sort)
if [ "${#files[@]}" -eq 0 ] || [ ! -e "${files[0]}" ]; then
  echo "::notice title=沒有寫入包::$dir 裡沒有寫入包（.json），沒有要寫入的資料。"
  exit 0
fi
for f in "${files[@]}"; do
  base="$(basename "$f" .json)"
  # 至少要有一個檔案、位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、
  # 休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束（只有後十四種的寫入包 files 是空陣列）
  if ! jq -e --arg base "$base" '
      type == "object" and .format == 1 and (.id | type == "string")
      and (.id | test("^20[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)*$")) and .id == $base
      and (.files | type == "array")
      and ((has("locations") | not) or (.locations | type == "array"))
      and ((has("legal_bases") | not) or (.legal_bases | type == "array"))
      and ((has("venue_kinds") | not) or (.venue_kinds | type == "array"))
      and ((has("districts") | not) or (.districts | type == "array"))
      and ((has("session_removals") | not) or (.session_removals | type == "array"))
      and ((has("aliases") | not) or (.aliases | type == "array"))
      and ((has("descriptions") | not) or (.descriptions | type == "array"))
      and ((has("stall_lists") | not) or (.stall_lists | type == "array"))
      and ((has("recruitments") | not) or (.recruitments | type == "array"))
      and ((has("closures") | not) or (.closures | type == "array"))
      and ((has("addresses") | not) or (.addresses | type == "array"))
      and ((has("closed_venues") | not) or (.closed_venues | type == "array"))
      and ((has("contacts") | not) or (.contacts | type == "array"))
      and ((has("fee_ends") | not) or (.fee_ends | type == "array"))
      and ((.files | length) + ((.locations // []) | length) + ((.legal_bases // []) | length) + ((.venue_kinds // []) | length) + ((.districts // []) | length) + ((.session_removals // []) | length) + ((.aliases // []) | length) + ((.descriptions // []) | length) + ((.stall_lists // []) | length) + ((.recruitments // []) | length) + ((.closures // []) | length) + ((.addresses // []) | length) + ((.closed_venues // []) | length) + ((.contacts // []) | length) + ((.fee_ends // []) | length) > 0)' "$f" >/dev/null 2>&1; then
    echo "::error title=寫入包格式不對::$(basename "$f") 不是正確的寫入包（JSON 壞了、format 不是 1、代碼和檔名不同，或沒有任何資料），這次什麼都沒有寫入。$ask_claude"
    exit 1
  fi
done
if ! jq -s -c '.' "${files[@]}" >"$tmp/bundles.json" 2>/dev/null; then
  echo "::error title=寫入包讀不進來::合併寫入包時失敗，這次什麼都沒有寫入。$ask_claude"
  exit 1
fi

if [ "$apply" = true ]; then
  summary "### 寫入正式資料庫（${#files[@]} 包）"
else
  summary "### 試跑：寫入正式資料庫（${#files[@]} 包；最後全部退回，不會改動）"
fi

# ---- 2. 執行（同一個交易；試跑最後 rollback） ----
# 只接受加密連線（呼叫端沒指定時）；連線逾時 15 秒；資料庫端看得到是誰在連（pg_stat_activity）
PGSSLMODE="${PGSSLMODE:-require}" PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-15}" PGAPPNAME=vl-data-sync \
  psql -X -q -At -v ON_ERROR_STOP=1 -v bundles_file="$tmp/bundles.json" -v apply="$apply" \
  -d "$(cat "$url_file")" -f "$here/apply-bundles.sql" >"$tmp/out" 2>"$tmp/err"
code=$?
case "$code" in
  0) ;;
  2)
    echo "::error title=連不上資料庫::這次什麼都沒有寫入。Supabase Deploy 的 dry-run 連得上的話，可能是暫時的網路問題，等幾分鐘再跑一次；連 dry-run 也連不上，請照它的錯誤說明處理。"
    exit 1
    ;;
  *)
    # SQL 執行到一半出錯：交易沒有提交，整個退回。只印錯誤的第一行（截斷），不印連線資訊
    err_line="$(grep -m 1 -E 'ERROR:' "$tmp/err" | sed -E 's/^.*ERROR: +//' | cut -c1-200)"
    echo "::error title=寫入途中出錯，全部退回::正式資料庫沒有改動。錯誤：${err_line:-（沒有錯誤訊息，結束碼 $code）}。$ask_claude"
    exit 1
    ;;
esac

result="$(tail -n 1 "$tmp/out")"
if ! printf '%s' "$result" | jq -e 'type == "object" and (.ok | type == "boolean")' >/dev/null 2>&1; then
  echo "::error title=看不懂寫入結果::資料庫回傳的不是預期的格式（交易已退回，正式資料庫沒有改動）。$ask_claude"
  exit 1
fi
printf '%s' "$result" >"$tmp/result.json"
j() { jq -r "$1" "$tmp/result.json"; }

# ---- 3. 每一包的結果 ----
# 一包一行，同一種資料加總、各段用「；」分開：
#   「場地新增 66（已經有 1）、營業時段新增 50；發佈 45（位置要確認、留在草稿 21）」
#   「位置確認 21（改位置 19、位置沒錯 2）；發佈 21」（只有位置確認的寫入包沒有檔案那一段）
#   「分類調整 11」「類型調整 11」（只有分類／類型調整的寫入包：只換分類、不發佈，所以沒有發佈那一段）
#   「行政區指定 3」（只有行政區指定的寫入包：只換場地歸哪一區、不發佈，所以也沒有發佈那一段）
#   「營業時段刪除 5；營業時段新增 6；…；別名補充 28 個場地（加了 40 個別名）」（時段刪除在檔案之前做，所以排最前面）
#   「簡介更新 16」（只有簡介更新的寫入包：只換場地頁名稱下方的說明、不發佈；接在別名補充後面、補管理單位與電話前面＝
#    寫入的順序。公開紀錄只印數量，不印簡介）
#   「攤位清單新增 35、換新版 0」（只有攤位清單的寫入包：不發佈；接在別名補充後面、行政區指定前面＝寫入的順序）
#   「招商新增 3」（只有招商的寫入包：不發佈；接在攤位清單後面、行政區指定前面＝寫入的順序）
#   「休市新增 930 段（30 個場地）」（只有休市的寫入包：不發佈；接在招商後面、歇業註記前面＝寫入的順序。和場地現有的休市
#    重疊、沒有寫的，最後另外用黃色提醒寫是第幾組第幾個場地的第幾段）
#   「位置確認 2（改位置 2、位置沒錯 0）；地址改正 2」（搬家的場地：先改位置與區、再用新的區找場地改地址；
#    地址改正接在類型調整後面、別名補充前面＝寫入的順序）
#   「歇業註記 1」（只有歇業註記的寫入包：只把場地收起來、不發佈；接在招商、休市後面、行政區指定前面＝寫入的順序）
#   「歇業註記 3、暫停營業 3、恢復營業 1」（同一段的三種狀態；沒有的不寫，三種都是 0 時只寫「歇業註記 0」）
#   「攤位費方案結束 18；攤位費方案新增 20；…；招商新增 1、換新版 12」（空攤表換新版：舊方案在檔案之前結束，所以排在
#    檔案前面；招商換新版是把舊公告寫的那一筆換成新內容，不是多加一筆）
#   「補管理單位與電話 47 個場地（有補電話 38）」（只有管理單位與電話的寫入包：不發佈；接在別名補充後面、攤位清單前面＝
#    寫入的順序。公開紀錄只印數量，不印電話）
kind_label='{"venues":"場地","venue_sessions":"營業時段","stall_fee_plans":"攤位費方案"}'
while IFS= read -r line; do summary "$line"; done < <(jq -r --argjson kl "$kind_label" '
  .bundles[]? as $b
  | if $b.status == "already" then "- \($b.id)：之前已經寫入過，這次略過"
    elif ($b.ok | not) and $b.reason == "invalid" then "- 寫入包格式不對：\($b.detail)"
    else
      ("- \($b.id)："
        + ([(if $b.session_removals != null then
               ($b.session_removals | "營業時段刪除 \(.removed)"
                 + (if .already > 0 then "（已經刪掉、不動 \(.already)）" else "" end)
                 + (if .deleted > 0 then "（場地刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（刪不掉 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.fee_ends != null then
               ($b.fee_ends | "攤位費方案結束 \(.ended + .removed)"
                 + (if .removed > 0 then "（其中 \(.removed) 個還沒生效過、直接刪掉）" else "" end)
                 + (if .already > 0 then "（已經結束、不動 \(.already)）" else "" end)
                 + (if .deleted > 0 then "（場地刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（結束不了 \(.errors | length)）" else "" end))
             else "" end),
            ([($b.files // []) | group_by(.entity_type)
                | sort_by(.[0].entity_type as $t | ["venues", "venue_sessions", "stall_fee_plans"] | index($t))[]
                | {t: .[0].entity_type, c: (map(.created) | add), d: (map(.duplicates) | add),
                   s: (map(.skipped_deleted) | add), e: (map(.errors | length) | add)}
                | "\($kl[.t])新增 \(.c)"
                  + (if .d > 0 then "（已經有 \(.d)）" else "" end)
                  + (if .s > 0 then "（刪除過、不重建 \(.s)）" else "" end)
                  + (if .e > 0 then "（寫不進去 \(.e)）" else "" end)]
             | join("、")),
            (if $b.locations != null then
               ($b.locations | "位置確認 \(.moved + .accepted)（改位置 \(.moved)、位置沒錯 \(.accepted)）"
                 + (if .already > 0 then "（已經確認過、不動 \(.already)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.legal_bases != null then
               ($b.legal_bases | "分類調整 \(.changed)"
                 + (if .already > 0 then "（已經是新的分類、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（創辦人改成別的分類、不動 \(.kept)）" else "" end)
                 + (if (.verified // 0) > 0 then "（已經有人查證過、不動 \(.verified)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.venue_kinds != null then
               ($b.venue_kinds | "類型調整 \(.changed)"
                 + (if .already > 0 then "（已經是新的類型、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（創辦人改成別的類型、不動 \(.kept)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.addresses != null then
               ($b.addresses | "地址改正 \(.changed)"
                 + (if .already > 0 then "（已經是新的地址、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（地址被改過或沒有地址、不動 \(.kept)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.aliases != null then
               ($b.aliases | "別名補充 \(.changed) 個場地（加了 \(.added) 個別名）"
                 + (if .already > 0 then "（別名都已經有了、不動 \(.already)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.descriptions != null then
               ($b.descriptions | "簡介更新 \(.changed)"
                 + (if .already > 0 then "（已經是新的簡介、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（有人寫過別的簡介、不動 \(.kept)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.contacts != null then
               ($b.contacts | "補管理單位與電話 \(.filled) 個場地（有補電話 \(.phones)）"
                 + (if .corrected > 0 then "、改正寫錯的電話 \(.corrected)" else "" end)
                 + (if .already > 0 then "（已經有了、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（有人查證過、已歇業或已經有不同的、不動 \(.kept)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.stall_lists != null then
               ($b.stall_lists | "攤位清單新增 \(.created)、換新版 \(.replaced)"
                 + (if .unchanged > 0 then "（內容一樣、不動 \(.unchanged)）" else "" end)
                 + (if .deleted > 0 then "（場地刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.recruitments != null then
               ($b.recruitments | "招商新增 \(.created)"
                 + (if (.replaced // 0) > 0 then "、換新版 \(.replaced)" else "" end)
                 + (if .unchanged > 0 then "（內容一樣、不動 \(.unchanged)）" else "" end)
                 + (if .deleted > 0 then "（場地刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.closures != null then
               ($b.closures | "休市新增 \(.created) 段"
                 + (if .created > 0 then "（\(.venues) 個場地）" else "" end)
                 + (if .unchanged > 0 then "（已經有了、不動 \(.unchanged)）" else "" end)
                 + (if .overlapping > 0 then "（和現有的休市重疊、不寫 \(.overlapping)）" else "" end)
                 + (if .past > 0 then "（已經過了、不寫 \(.past)）" else "" end)
                 + (if .deleted > 0 then "（場地刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.closed_venues != null then
               ($b.closed_venues
                 | ([(if .closed > 0 or ((.paused // 0) + (.resumed // 0)) == 0 then "歇業註記 \(.closed)" else empty end),
                     (if (.paused // 0) > 0 then "暫停營業 \(.paused)" else empty end),
                     (if (.resumed // 0) > 0 then "恢復營業 \(.resumed)" else empty end)] | join("、"))
                 + (if .already > 0 then "（已經是這個狀態、不動 \(.already)）" else "" end)
                 + (if .confirmed > 0 then "（有人查證過、不動 \(.confirmed)）" else "" end)
                 + (if .draft > 0 then "（還是草稿、不動 \(.draft)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if $b.districts != null then
               ($b.districts | "行政區指定 \(.changed)"
                 + (if .already > 0 then "（已經在新的區、不動 \(.already)）" else "" end)
                 + (if .kept > 0 then "（創辦人指定過現在的區、不動 \(.kept)）" else "" end)
                 + (if .deleted > 0 then "（刪除了、不動 \(.deleted)）" else "" end)
                 + (if (.errors | length) > 0 then "（寫不進去 \(.errors | length)）" else "" end))
             else "" end),
            (if ($b.replace.replaced // 0) > 0 then "換掉來源不對的舊草稿 \($b.replace.replaced)" else "" end),
            (if $b.publish != null then
               "發佈 \($b.publish.published)"
               + (if $b.publish.kept_estimated > 0 then "（位置要確認、留在草稿 \($b.publish.kept_estimated)）" else "" end)
             else "" end)]
           | map(select(. != "")) | join("；")))
    end' "$tmp/result.json")

if [ "$(j '.ok')" != true ]; then
  case "$(j '.reason')" in
    not_deployed)
      echo "::error title=資料庫還沒更新::正式資料庫缺少寫入要用的功能（migration 還沒套用）。請先跑 Supabase Deploy 的 apply，再寫入資料。這次什麼都沒有寫入。"
      ;;
    no_admin)
      echo "::error title=還沒有管理員::寫入要用管理員的權限，正式資料庫還沒有管理員。請先跑 Supabase Deploy 的 grant-first-admin。這次什麼都沒有寫入。"
      ;;
    no_bundles)
      echo "::error title=沒有寫入包::沒有收到任何寫入包。$ask_claude"
      ;;
    bundle_failed)
      failed_id="$(jq -r '[.bundles[] | select(.ok | not)][0] | (.id // "（代碼不明）")' "$tmp/result.json")"
      rows="$(jq -r '[.bundles[] | select(.ok | not)][0]
        | [(.session_removals.errors[]? | "第 \(.index) 個營業時段刪除（\(.kind)）"),
           (.fee_ends.errors[]? | "第 \(.index) 個攤位費方案結束（\(.kind)）"),
           (.files[]?.errors[]? | "第 \(.row_no) 列（\(.kind)）"), (.locations.errors[]? | "第 \(.index) 個位置確認（\(.kind)）"),
           (.legal_bases.errors[]? | "第 \(.index) 個分類調整（\(.kind)）"),
           (.venue_kinds.errors[]? | "第 \(.index) 個類型調整（\(.kind)）"),
           (.addresses.errors[]? | "第 \(.index) 個地址改正（\(.kind)）"),
           (.aliases.errors[]? | "第 \(.index) 個別名補充（\(.kind)）"),
           (.descriptions.errors[]? | "第 \(.index) 個簡介更新（\(.kind)）"),
           (.contacts.errors[]? | "第 \(.index) 個管理單位與電話（\(.kind)）"),
           (.stall_lists.errors[]? | if .index == null then "第 \(.group) 組攤位清單（\(.kind)）"
                                     else "第 \(.group) 組攤位清單的第 \(.index) 個場地（\(.kind)）" end),
           (.recruitments.errors[]? | if .index == null then "第 \(.group) 份招商公告（\(.kind)）"
                                      else "第 \(.group) 份招商公告的第 \(.index) 個場地（\(.kind)）" end),
           (.closures.errors[]? | "第 \(.group) 組休市"
             + (if .index != null then "的第 \(.index) 個場地" elif .period != null then "的第 \(.period) 段" else "" end)
             + "（\(.kind)）"),
           (.closed_venues.errors[]? | "第 \(.index) 個歇業註記（\(.kind)）"),
           (.districts.errors[]? | "第 \(.index) 個行政區指定（\(.kind)）")]
        | .[:20] | join("、")' "$tmp/result.json")"
      if [ "$(jq -r '[.bundles[] | select(.ok | not)][0].reason' "$tmp/result.json")" = invalid ]; then
        echo "::error title=寫入包 $failed_id 格式不對::這次什麼都沒有寫入（全部退回）。$ask_claude"
      else
        echo "::error title=寫入包 $failed_id 有資料寫不進去::整包沒有寫入（全部退回）。寫不進去的：${rows:-（不明）}。$ask_claude"
      fi
      ;;
    *)
      echo "::error title=沒有寫入::$(j '.reason // "原因不明"')。$ask_claude"
      ;;
  esac
  exit 1
fi

# ---- 4. 要留意的（寫入成功，但有東西沒照預期） ----
publish_failed="$(jq '[.bundles[]?.publish.failed? // 0] | add // 0' "$tmp/result.json")"
if [ "$publish_failed" -gt 0 ]; then
  kinds="$(jq -r '[.bundles[]?.publish.failed_kinds? // {} | to_entries[] | "\(.key) \(.value)"] | join("、")' "$tmp/result.json")"
  echo "::warning title=有 $publish_failed 個場地沒有發佈::資料已經寫入，這些場地留在草稿（錯誤代碼：$kinds）。$ask_claude"
fi
kept="$(jq -r '[.bundles[]?.replace.kept? // {} | to_entries[] | "\(.key) \(.value)"] | join("、")' "$tmp/result.json")"
if [ -n "$kept" ]; then
  echo "::warning title=有舊草稿沒有換掉::它們不符合自動換掉的條件，所以沒有動（$kept）；可能會和新寫入的場地重複，請到 App 的場地清單看一下。"
fi

# 休市：和場地現有的重疊、日期又不一樣的那幾段沒有寫（先登錄的可能是打電話問到的）。要有人看哪一邊才對，所以寫出位置
clashes="$(jq -r '[.bundles[]? | .id as $id | .closures.overlaps[]?
  | "\($id) 第 \(.group) 組第 \(.index) 個場地的第 \(.periods | map(tostring) | join("、")) 段"] | .[:20] | join("；")' "$tmp/result.json")"
if [ -n "$clashes" ]; then
  n="$(jq '[.bundles[]?.closures.overlapping? // 0] | add // 0' "$tmp/result.json")"
  echo "::warning title=有 $n 段休市沒有寫::和場地現有的休市重疊、日期又不一樣，現有的可能是打電話問到的，所以沒有動：$clashes。要改成公告寫的日期，請先到 App 的場地管理頁取消那一段休市。"
fi

summary "$(jq -r '.totals | "正式資料庫\(if $ap then "現在" else "（試跑後的樣子）" end)：公開 \(.published)、草稿 \(.draft)（位置要確認 \(.draft_estimated)）、暫停或歇業 \(.closed)、營業時段 \(.sessions)、攤位清單 \(.stall_lists // 0) 份、招商 \(.recruitments // 0) 筆、休市 \(.closures // 0) 段"' \
  --argjson ap "$apply" "$tmp/result.json")"
if [ "$apply" = true ]; then
  summary "✓ 已寫入。創辦人重新打開 App（Expo Go）就看得到。"
else
  summary "試跑結束：以上都已退回，正式資料庫沒有改動。數字對的話，選 data-apply 正式寫入。"
fi
exit 0
