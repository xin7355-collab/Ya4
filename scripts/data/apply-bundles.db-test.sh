#!/usr/bin/env bash
# 直接寫入（apply-bundles.sh＋apply-bundles.sql）的資料庫測試：在本機 PostGIS 建「像正式環境」的資料庫
# （migration＋01／02 種子、沒有示意資料、一位管理員），用真的 psql 跑 repo 裡的寫入包與測試用寫入包。
# CI 的 database job 會跑（.github/workflows/ci.yml）；本機：
#   PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres bash scripts/data/apply-bundles.db-test.sh
# 注意：會 DROP 並重建 vl_sync_* 資料庫，切勿指向正式資料庫。
#
# 驗證的事（任何一項不對就失敗）：
#   1. repo 的寫入包：試跑什麼都不留下；正式寫入的數字＝寫入包的列數（場地、營業時段、發佈＝位置確切的場地＋
#      位置確認過的場地）；公開的場地 anon 看得到、草稿看不到；開放資料的出處有授權標示、官方網頁與主辦單位公告的
#      出處只引用事實（ADR-0017 補充二）；可信度是待驗證；匯入紀錄的檔名以
#      「Claude 寫入：」開頭；位置確認的稽核紀錄有原本的座標與依據；再跑一次「已經寫入過」、什麼都沒多。
#      同名的場地（新北市新莊區、瑞芳區都有「第一公有市場」）營業時段照行政區欄接到各自的場地。
#   2. 正式資料庫目前的狀況（2026-12-06 來源選錯的 2 個草稿）：寫入時換掉（軟刪除＋原因），新建的出處正確。
#   3. 換掉舊草稿的條件：有營業時段的、匯入後改過的不換；刪除過的場地不重建；同名就近的算「已經有」。
#      合法性未查證的場地（寫明 unknown 或沒寫）照樣發佈、anon 看得到（2026-12-12 起，ADR-0021）。
#   4. 有一列寫不進去（找不到場地）：整包不寫、結束碼 1、說得出列號；資料庫沒有任何改動。
#   5. 還沒部署（含分類調整還是 20261211000001 之前的舊版、攤位清單的 20261211000002、招商的 20261211000003、
#      歇業註記的 20261224000001（暫停與恢復營業的 20261226000007）、管理單位與電話的 20261225000001、結束攤位費方案的 20261225000002、
#      休市的 20261226000005、新聞報導當攤位費與時段來源的 20261226000009、合法性未查證可以發佈的 20261212000002 還沒套用）、
#      沒有管理員、寫入包格式不對：
#      結束碼 1，資料庫沒有改動。
#   6. 位置確認：估計的位置改到新位置（地圖選點、只修正標記）／座標一樣＝位置沒錯，兩者都發佈；創辦人改過的、
#      刪掉的不動；找不到場地、行政區對不上：整包不寫（連已經改好的也退回）；公開紀錄不印名稱與依據。
#   7. 分類調整：私人場地改成民有市場（只改分類：來源、可信度、確認時間、狀態都不動，版本 +1）；已經是新的分類、
#      創辦人改成別的分類、刪掉的不動；找不到場地（含名稱對、行政區不對）：整包不寫；稽核紀錄有每一項的結果與依據；
#      公開紀錄不印名稱與依據；再跑一次什麼都沒變。待驗證的公有市場改成民有市場（還是待驗證），創辦人查證過的
#      公有市場不動、只回報數量（ADR-0018 補充二）。
#   8. 類型調整：其他改成民有市場（只改類型：來源、可信度、確認時間、狀態、合法性都不動，版本 +1）；已經是新的類型、
#      創辦人改成別的類型、刪掉的不動；找不到場地：整包不寫；稽核紀錄有每一項的結果、原本的類型與依據；公開紀錄不印
#      名稱與依據；再跑一次什麼都沒變；同一包先改分類、再改同一個場地的類型，兩個都改好（第二個讀到新的版本號）。
#      repo 的寫入包另外核對：民有市場類型的數量、每一項類型調整的稽核紀錄。
#   9. 行政區指定：交界處被判到隔壁區的場地改成指定的區（走 App「改行政區」的 admin_set_venue_district：人工指定，
#      位置、來源、可信度、確認時間、狀態都不動，版本 +1）；已經在新的區、創辦人指定過現在的區、刪掉的不動；
#      找不到場地（含名稱對、現在的區不對）、離場地太遠的區、那一區已經有同名的場地：整包不寫；稽核紀錄有每一項的
#      結果、原本的判定方式與依據；公開紀錄不印名稱與依據；再跑一次什麼都沒變；同一包先改類型、再改同一個場地的區，
#      兩個都改好。repo 的寫入包另外核對：每一項行政區指定都改到新的區、是人工指定。
#  10. 營業時段刪除：Claude 寫入後沒動過的時段軟刪除、寫原因（走 App「刪除（建錯了）」的 admin_delete_fact：內容、
#      來源、確認時間都不動），同一包再寫入對的時段；營業日用固定寫法比對（每週七天＝每天）；已經刪掉的、場地刪掉的
#      不動；找不到這個時段、創辦人確認過、創辦人自己建的、同樣的時段不只一個、找不到場地：整包不寫；稽核紀錄有每一項的
#      結果與原因；anon 看不到刪掉的時段；公開紀錄不印名稱與原因；再跑一次什麼都沒變。
#  11. 別名補充：原本的別名後面接上沒有的（臺／台當成一樣；簡介、來源、可信度、確認時間、狀態都不動，版本 +1）；
#      全部都有了、刪掉的不動；找不到場地、加完超過 20 個：整包不寫；加上的別名搜尋找得到（search_venues）；
#      稽核紀錄有原本的別名、加了哪些與依據；公開紀錄不印名稱與依據；再跑一次什麼都沒變。
#      repo 的寫入包另外核對：每一項營業時段刪除都刪掉了、每一項別名補充都加上了。
#  12. 攤位清單：每組（一份資料集）的場地用行政區＋名稱找到，走 admin_put_stall_lists 寫入（待驗證、出處有授權標示）；
#      同一份資料集已經有的：內容一樣不動（營業項目順序不同也算一樣）、不一樣整份換掉；不同資料集並存；刪掉的場地不動；
#      找不到場地（含名稱對、行政區不對）、伺服器擋下的（攤數、資料日期、營業項目、來源）：整包不寫，說得出第幾組
#      第幾個場地（伺服器只拿到找得到的場地，第幾筆要換回那一組的第幾個）與原因類別；同一份資料集分兩組、同一組
#      同一個場地兩次：格式不對；「我要賣什麼」查得到；稽核紀錄有每個場地的結果與清單代碼；公開紀錄不印名稱、
#      營業項目與資料名稱；再跑一次什麼都沒變；總數有攤位清單幾份。repo 的寫入包另外核對：每一份都寫進去了。
#  13. 招商：每組（一份公告）的場地用行政區＋名稱找到，走 admin_put_recruitments 寫入（待驗證、沒有確認時間、出處
#      只引用事實、附網址）；同一個場地可以有不同公告的招商；內容一樣的不動（換一份公告也一樣、不建資料來源），不一樣的
#      新增；刪掉的場地不動；找不到場地（含名稱對、行政區不對）、伺服器擋下的（招商中沒有結束日、報名網址、名額、狀態、
#      日期、應備文件、報名方式、文字長度、多的欄位、來源）：整包不寫，說得出第幾份公告第幾個場地與原因類別；同一份
#      公告分兩組、同一組同一個場地兩次、招商內容不是物件、來源沒有網址：格式不對；anon 看得到招商與場地的實際狀態
#      （招商中但報名期限已過＝已截止）；稽核紀錄有每個場地的結果與招商代碼；公開紀錄不印名稱與招商內容；再跑一次
#      什麼都沒變；總數有招商幾筆。repo 的寫入包另外核對：每一筆都寫進去了。
#      換掉舊公告的（replaces）：同一筆換成新內容與新來源（不是多一筆，總數不變）、可以和新增放在同一份公告；找不到那份
#      公告寫的招商、不只一筆、已經有另一筆一樣的、創辦人確認或改過的、刪掉的：整包不寫（不會改成新增）。
#  14. 地址改正：地址還是 from 的場地改成 to（走 App「只改錯字（不算重新確認）」的 admin_fix_venue_typo：名稱、
#      管理單位、來源、可信度、確認時間、狀態都不動，版本 +1）；已經是新的地址（臺／台當成一樣）、創辦人改成別的地址、
#      沒有地址、刪掉的不動；找不到場地（含名稱對、行政區不對）：整包不寫；同一包先改位置把場地搬到別區，再用新的區
#      找到、改好地址；稽核紀錄有原本的地址與依據；公開紀錄不印名稱、地址與依據；再跑一次什麼都沒變。
#      repo 的寫入包另外核對：每一項地址改正都改好了。
#  15. 歇業註記：整個場地結束營業的標成「已歇業」（走寫入包專用的 admin_mark_venue_closed：只改狀態、資料來源，版本 +1；
#      可信度還是待驗證、沒有確認時間；名稱、位置、分類、營業時段都不動），地圖、搜尋、找攤位、縣市件數不再列，舊連結還
#      打得開；已經歇業、還是草稿、有人查證過（電話、現場、官方公告）、刪掉的不動；找不到場地（含名稱對、行政區不對）、
#      來源不對（新聞沒寫媒體、網址不是 https）：整包不寫；每個場地各一筆資料來源；稽核紀錄有原本的狀態、來源與依據；
#      公開紀錄不印名稱、報導標題、媒體、網址與依據；再跑一次什麼都沒變。repo 的寫入包另外核對：每一項都改到狀態、
#      場地現在就是最後一項寫的樣子。
#  15b. 歇業註記的 to：暫停營業、恢復營業（走寫入包專用的 admin_mark_venue_paused，規則和歇業相同）：同一包先寫現況說明、
#      再標暫停；寫入包標過已歇業的能改成暫停；創辦人在 App 改過的兩個方向都不動；蓋好了恢復營業又列得出來、出處換成
#      說它又開了的那一筆；to 寫別的（含已歇業）：格式不對。
#  16. 管理單位與電話：空白的欄位補上（走寫入包專用的 admin_fill_venue_contact：可信度、確認時間、來源、狀態都不動，
#      版本 +1；已經有的字一個都不改），草稿也補；都已經有了、有人查證過、已歇業、已經有不同的管理單位或電話、刪掉的不動；
#      找不到場地（含名稱對、行政區不對）、手機、看不懂的電話：整包不寫；同一包新建的場地也找得到（電話在匯入之後補）；
#      稽核紀錄有原本的值、補了哪些、出處網址與依據；公開紀錄不印名稱、管理單位、電話、網址與依據；再跑一次什麼都沒變。
#      repo 的寫入包另外核對：每一項都補上了（場地現在的管理單位與電話＝寫入包寫的）。
#      之前寫入包寫錯的電話（from_phone）：走寫入包專用的 admin_correct_venue_phone 換成正確的，只改寫入包自己寫的、之後沒有
#      人動過的；有人改過、查證過、已歇業的不動
#  17. 攤位費方案結束：Claude 寫入後沒動過的方案有效到昨天、舊的留著當紀錄（走寫入包專用的 admin_end_fee_plan：內容、
#      費用項目、來源都不動），今天才開始的改成軟刪除；同一包的攤位費檔案再寫入同名的新方案（在檔案之前結束，不會被當成
#      重複而略過）；下個月再換一次也可以；已經結束的、場地刪掉的不動；找不到場地（含名稱對、行政區不對）、找不到方案
#      （含品項範圍不同）、同名的不只一個、創辦人確認過、自己建的、刪掉的：整包不寫；稽核紀錄有每一項的結果、有效到
#      哪一天與原因；anon 現行的方案只有新的；公開紀錄不印名稱、方案與原因；再跑一次什麼都沒變。
#      repo 的寫入包另外核對：每一項都結束了。
#  18. 簡介更新：簡介還是 from（沒有＝null）的場地換成 to（走 App「別名與簡介」的 admin_update_venue_about：別名照原本的送、
#      來源、可信度、確認時間、狀態都不動，版本 +1）；to 是 null＝拿掉簡介；已經是新的簡介、有人寫過別的、刪掉的不動；
#      找不到場地（含名稱對、行政區不對）：整包不寫；同一包新建的場地也找得到、同一包剛加的別名不會被洗掉；anon 看得到新的
#      簡介；稽核紀錄有原本的簡介、出處網址與依據；公開紀錄不印名稱、簡介、網址與依據；再跑一次什麼都沒變。
#      repo 的寫入包另外核對：每一項都換好了。
#  19. 休市：每組（同一份公告裡日期相同的幾個場地）用行政區＋名稱找到，走寫入包專用的 admin_put_closures 寫入，一組建一筆
#      資料來源；場地已經有同一段的不動、和現有休市重疊的不寫（黃色提醒說是第幾組第幾個場地的第幾段）、已經過了的不寫、
#      刪掉的場地不動；同一包新建的場地也找得到。找不到場地（含名稱對、行政區不對）、伺服器擋下的（日期、原因、公開說明、
#      兩段重疊、來源）：整包不寫，說得出第幾組的第幾個場地或第幾段與原因類別；同一組同一個場地兩次、欄位不對：格式不對。
#      anon 看得到公開場地的（草稿的看不到）、場地頁由近到遠；稽核紀錄有每個場地的結果與來源；公開紀錄不印名稱、說明與
#      公告名稱；再跑一次什麼都沒變；創辦人取消那一段重疊的休市之後，新的一包寫得進去。
#      repo 的寫入包另外核對：每一段都寫進去了（已經過了的不寫，所以照今天算）。
#  20. 新聞報導當營業時段、攤位費的來源（ADR-0017 補充四十三）：寫得進去、待驗證、只引用事實，anon 在場地頁看得到是哪一家媒體的
#      哪一篇；場地的來源還是原本的；場地檔用新聞報導、沒寫媒體、網址不是 https：整包不寫；公開紀錄不印媒體、標題與網址；
#      再跑一次什麼都沒變。repo 的寫入包另外核對：每一列都寫進去了、有媒體與網址。
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
here="$ROOT/scripts/data"
export PGHOST="${PGHOST:-/var/tmp/vl-pg}"
export PGPORT="${PGPORT:-54329}"
export PGUSER="${PGUSER:-postgres}"
export PGSSLMODE=disable
# 「資料庫不存在、略過」之類的 NOTICE 不印（CI 紀錄只留測試結果與真正的警告）
export PGOPTIONS="-c client_min_messages=warning"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
passed=0
failed=0
ADMIN=aaaaaaaa-0000-4000-8000-0000000000d5
TPL=vl_sync_tpl

q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
val() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$1" -c "$2"; } # val <資料庫> <SQL> → 一個值
check() { # check <說明> <條件成立時為 0 的指令…>
  local name="$1"
  shift
  if "$@"; then passed=$((passed + 1)); else
    failed=$((failed + 1))
    echo "✗ $name"
    sed 's/^/    | /' "$tmp/stdout" 2>/dev/null | head -20
  fi
}
eq() { [ "$1" = "$2" ] || { echo "    期望「$2」，實際「$1」" >&2; return 1; }; }
has() { grep -qF -- "$1" "$tmp/stdout"; }
lacks() { ! grep -qF -- "$1" "$tmp/stdout"; }
fresh() { # fresh <資料庫>：從範本複製一個乾淨的資料庫
  q -d postgres -c "drop database if exists $1 with (force)" -c "create database $1 template $TPL"
}
run() { # run <資料庫> <dry-run|apply> <寫入包資料夾> → 結束碼存在 $code，輸出在 $tmp/stdout
  printf 'postgresql://%s@localhost:%s/%s' "$PGUSER" "$PGPORT" "$1" >"$tmp/conn"
  # 本機用 Unix socket 時，連線字串裡的 host 會被 PGHOST 蓋掉，兩種環境都連得到
  bash "$here/apply-bundles.sh" "$tmp/conn" "$2" "$3" >"$tmp/stdout" 2>&1
  code=$?
}
footprint() { # 資料庫會被寫入的地方的列數（試跑、失敗之後要和之前一樣）
  # 查詢失敗時印出每次都不一樣的字：前後兩次都失敗（都是空字串）不會被當成「一樣」而默默通過
  val "$1" "select (select count(*) from public.venues) || '/' || (select count(*) from public.venue_sessions)
    || '/' || (select count(*) from public.stall_fee_plans)
    || '/' || (select count(*) from private.import_batches) || '/' || (select count(*) from public.data_sources)
    || '/' || (select count(*) from private.audit_log)" || echo "查詢失敗-$RANDOM$RANDOM"
}
as_admin_sql() { # as_admin_sql <資料庫> <SQL>：用管理員（aal2）的身分執行（模擬創辦人在 App 裡操作）
  q -d "$1" <<SQL >/dev/null
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$ADMIN', 'role', 'authenticated', 'aal', 'aal2')::text, true);
$2
commit;
SQL
}

# ---- 範本：像正式環境的資料庫（migration＋01／02 種子＋一位管理員） ----
echo "▶ 建立範本資料庫 $TPL（migration＋種子 01／02，沒有示意資料）"
q -d postgres -c "drop database if exists $TPL with (force)" -c "create database $TPL"
q -d postgres -c "alter database $TPL set search_path = \"\$user\", public, extensions"
q -d "$TPL" -f "$ROOT/supabase/tests/00_supabase_stubs.sql" >/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do q -d "$TPL" -f "$f" >/dev/null || exit 1; done
for f in "$ROOT"/supabase/seed/*.sql; do
  case "$(basename "$f")" in 03_demo*) ;; *) q -d "$TPL" -f "$f" >/dev/null || exit 1 ;; esac
done
q -d "$TPL" -c "insert into auth.users (id, email, raw_user_meta_data) values ('$ADMIN', 'admin@test.invalid', '{}')" \
  -c "insert into private.user_roles (user_id, role) values ('$ADMIN', 'admin')" >/dev/null

# ---- 1. repo 的寫入包 ----
data="$ROOT/supabase/data"
want_venues="$(jq -s '[.[].files[] | select(.entity_type == "venues") | .rows | length] | add // 0' "$data"/*.json)"
# 出處是政府開放資料的場地；其餘是官方網頁、主辦單位公告（只引用事實，ADR-0017 補充二）
want_open_venues="$(jq -s '[.[].files[] | select(.entity_type == "venues" and .source.kind == "gov_open_data") | .rows | length] | add // 0' "$data"/*.json)"
want_estimated="$(jq -s '[.[].files[] | select(.entity_type == "venues") | .rows[] | select(.raw.location_estimated == true)] | length' "$data"/*.json)"
want_sessions="$(jq -s '[.[].files[] | select(.entity_type == "venue_sessions") | .rows | length] | add // 0' "$data"/*.json)"
want_fees="$(jq -s '[.[].files[] | select(.entity_type == "stall_fee_plans") | .rows | length] | add // 0' "$data"/*.json)"
want_fee_items="$(jq -s '[.[].files[] | select(.entity_type == "stall_fee_plans") | .rows[] | .raw.components | length] | add // 0' "$data"/*.json)"
# 位置確認的場地都是前面的寫入包建立的（bundle.test.ts 檢查），全新的資料庫上每一個都會改好：
#   沒有 from＝估計的位置（草稿），改好就發佈；
#   有 from＝已經發佈、但座標是錯的（開放資料原本就錯，或前面的包確認錯了），from 等於當時的座標，改成新位置、公開數不變
# 一個場地可能確認過又改正（五福黃昏攤集場、善化夜市、新同安夜市），所以場地數另外算不重複的
want_located="$(jq -s '[.[].locations[]?] | length' "$data"/*.json)"
want_located_venues="$(jq -s '[.[].locations[]? | [.district_code, .name]] | unique | length' "$data"/*.json)"
want_located_fix="$(jq -s '[.[].locations[]? | select(has("from"))] | length' "$data"/*.json)"
want_located_est=$((want_located - want_located_fix))
# 分類調整的場地都是前面的寫入包建立的、當時的分類是 from（bundle.test.ts 檢查），全新的資料庫上每一個都會改
want_reclassified="$(jq -s '[.[].legal_bases[]?] | length' "$data"/*.json)"
want_private_market="$(jq -s '([.[].files[] | select(.entity_type == "venues") | .rows[] | select(.raw.legal_basis == "private_market")] | length)
  + ([.[].legal_bases[]? | select(.to == "private_market")] | length) - ([.[].legal_bases[]? | select(.from == "private_market")] | length)' "$data"/*.json)"
# 類型調整也一樣（bundle.test.ts 檢查當時的類型是 from；CSV 沒填類型＝資料庫預設的 other）
want_rekinded="$(jq -s '[.[].venue_kinds[]?] | length' "$data"/*.json)"
want_private_market_kind="$(jq -s '([.[].files[] | select(.entity_type == "venues") | .rows[] | select(.raw.venue_kind == "private_market")] | length)
  + ([.[].venue_kinds[]? | select(.to == "private_market")] | length) - ([.[].venue_kinds[]? | select(.from == "private_market")] | length)' "$data"/*.json)"
# 行政區指定的場地都是前面的寫入包建立的、地址在 to 那一區（bundle.test.ts 檢查）；全新的資料庫用同一份區界與座標，
# 自動判定的區和正式資料庫相同，每一個都會改
want_districts="$(jq -s '[.[].districts[]?] | length' "$data"/*.json)"
# 營業時段刪除的時段都是前面的寫入包建立的、還沒刪過（bundle.test.ts 檢查），全新的資料庫上每一個都會刪掉
want_removed="$(jq -s '[.[].session_removals[]?] | length' "$data"/*.json)"
# 別名補充要加的別名之前都沒有（bundle.test.ts 檢查），全新的資料庫上每一項都會加上
want_alias_venues="$(jq -s '[.[].aliases[]?] | length' "$data"/*.json)"
want_alias_added="$(jq -s '[.[].aliases[]?.add | length] | add // 0' "$data"/*.json)"
# 簡介更新的場地都是前面的寫入包建立的、當時的簡介是 from（bundle.test.ts 檢查），全新的資料庫上每一項都會換
want_descriptions="$(jq -s '[.[].descriptions[]?] | length' "$data"/*.json)"
# 攤位清單的場地都是前面的寫入包建立的（bundle.test.ts 檢查），全新的資料庫上每一份都會寫入；後面的包又寫同一份資料集
# （網址）、同一個場地＝新版（換掉，不會多一份），所以用（網址、行政區、名稱）不重複的數量
want_stall_lists="$(jq -s '[.[].stall_lists[]? | .source.url as $u | .venues[] | [$u, .district_code, .name]] | unique | length' "$data"/*.json)"
# 招商的場地也都是前面的寫入包建立的（bundle.test.ts 檢查），全新的資料庫上每一筆都會寫入。照寫入順序走一遍：
# 同一個場地內容完全一樣的＝不動（不會多一筆）；有 replaces 的＝把那份公告寫的那一筆換掉（也不會多一筆）
want_recruitments="$(jq -s 'reduce (.[] | .recruitments[]? | .source.url as $u | .venues[] | . + {url: $u}) as $v ({};
    ([$v.district_code, $v.name] | tojson) as $k
    | (.[$k] // []) as $old
    | if $v.replaces then .[$k] = ($old | map(if .url == $v.replaces then {url: $v.url, r: $v.recruitment} else . end))
      elif any($old[]; .r == $v.recruitment) then .
      else .[$k] = $old + [{url: $v.url, r: $v.recruitment}] end)
  | [.[] | length] | add // 0' "$data"/*.json)"
# 休市的場地也都是前面的寫入包建立的、同一個場地的休市不會互相重疊（bundle.test.ts 檢查）。寫入時已經過了的段不寫
# （admin_put_closures），所以照今天（台灣日期）算：這支測試之後每天都會跑，過了幾天就會少幾段
want_closures="$(jq -s --arg today "$(TZ=Asia/Taipei date +%F)" '[.[].closures[]? | .periods as $ps | .venues[] | . as $v
    | $ps[] | select(.last_day >= $today) | [$v.district_code, $v.name, .first_day, .last_day]] | unique | length' "$data"/*.json)"
# 攤位費方案結束的方案都是前面的寫入包建立的、還沒結束過（bundle.test.ts 檢查）；全新的資料庫上全部的包同一天寫入，
# 要結束的方案都是「今天才開始」：每一個都會軟刪除，現行的方案數＝列數－結束的
want_fee_ends="$(jq -s '[.[].fee_ends[]?] | length' "$data"/*.json)"
# 地址改正的場地都是前面的寫入包建立的、當時的地址是 from（bundle.test.ts 檢查），全新的資料庫上每一項都會改
want_addresses="$(jq -s '[.[].addresses[]?] | length' "$data"/*.json)"
# 歇業註記的場地都是前面的寫入包建立的、每一項都真的會改到狀態（bundle.test.ts 檢查），全新的資料庫上每一項都會改。
# 同一個場地可以先暫停、之後再恢復營業，所以最後的樣子看每個場地的最後一項：最後不是營業中的，公開的就少了，
# anon 用連結還讀得到（RLS）
want_status_changes="$(jq -s '[.[].closed_venues[]?] | length' "$data"/*.json)"
want_status_last="$(jq -s -c '[.[].closed_venues[]? | {key: (.district_code + "|" + .name), to: (.to // "permanently_closed")}]
  | group_by(.key) | map(last.to)' "$data"/*.json)"
want_status_venues="$(jq 'length' <<<"$want_status_last")"
want_closed="$(jq 'map(select(. != "published")) | length' <<<"$want_status_last")"
want_paused="$(jq 'map(select(. == "temporarily_closed")) | length' <<<"$want_status_last")"
want_published=$((want_venues - want_estimated + want_located_est - want_closed))
# 管理單位與電話的場地都是前面的寫入包建立的、有要補的（bundle.test.ts 檢查），全新的資料庫上每一項都會補上；
# 有 from_phone 的是改正之前寫錯的電話，另外算
want_contacts="$(jq -s '[.[].contacts[]? | select(has("from_phone") | not)] | length' "$data"/*.json)"
want_contact_phones="$(jq -s '[.[].contacts[]? | select((has("from_phone") | not) and .contact_phone != null)] | length' "$data"/*.json)"
want_corrected="$(jq -s '[.[].contacts[]? | select(has("from_phone"))] | length' "$data"/*.json)"
want_bundles="$(ls "$data"/*.json | wc -l | tr -d ' ')"
echo "▶ repo 的寫入包：$want_bundles 包，場地 $want_venues（估計的位置 $want_estimated，其中確認位置 $want_located_est；改正已經發佈的座標 $want_located_fix）、營業時段 $want_sessions、攤位費方案 $want_fees、分類調整 $want_reclassified、類型調整 $want_rekinded、行政區指定 $want_districts、營業時段刪除 $want_removed、別名補充 $want_alias_venues 個場地（$want_alias_added 個別名）、簡介更新 $want_descriptions、攤位清單 $want_stall_lists 份、招商 $want_recruitments 筆、休市 $want_closures 段、地址改正 $want_addresses、歇業註記 $want_status_changes（最後暫停 $want_paused、暫停或歇業合計 $want_closed）、管理單位與電話 $want_contacts 個場地（有電話 $want_contact_phones）、改正寫錯的電話 $want_corrected、攤位費方案結束 $want_fee_ends"

DB=vl_sync_repo
fresh $DB
before="$(footprint $DB)"
run $DB dry-run "$data"
check "試跑：結束碼 0" [ "$code" -eq 0 ]
check "試跑：說明全部退回" has "試跑結束：以上都已退回"
check "試跑：預告的公開場地數" has "公開 $want_published、"
check "試跑：資料庫沒有任何改動" eq "$(footprint $DB)" "$before"

run $DB apply "$data"
check "寫入：結束碼 0" [ "$code" -eq 0 ]
check "寫入：說已寫入" has "✓ 已寫入"
check "寫入：場地數＝寫入包的列數" eq "$(val $DB "select count(*) from public.venues where deleted_at is null")" "$want_venues"
check "寫入：營業時段數＝寫入包的列數－刪掉的" eq "$(val $DB "select count(*) from public.venue_sessions where deleted_at is null")" \
  "$((want_sessions - want_removed))"
# 攤位費：同一個場地已經有同名（同品項範圍）的現行方案時，伺服器當成「重複」略過、不算錯誤，寫入照樣成功；
# 方案數、費用項目數都要等於寫入包的列數（含後面的包結束掉的），寫入包裡不小心重複的方案才不會默默少一個
check "寫入：攤位費方案數（含結束的）＝寫入包的列數" eq "$(val $DB "select count(*) from public.stall_fee_plans")" "$want_fees"
check "寫入：攤位費的費用項目數（含結束的）＝寫入包的項目數" eq \
  "$(val $DB "select count(*) from public.stall_fee_components")" "$want_fee_items"
check "寫入：現行的攤位費方案一律待驗證、從寫入那天起適用、出處附 https 網址" eq \
  "$(val $DB "select count(*) from public.stall_fee_plans p join public.data_sources s on s.id = p.source_id
              where p.deleted_at is null and p.verification_level = 'unverified' and p.verified_at is null
                and lower(p.valid_during) = public.taipei_today() and upper_inf(p.valid_during) and s.url like 'https://%'")" \
  "$((want_fees - want_fee_ends))"
want_news="$(jq -s '[.[].files[] | select(.source.kind == "news") | .rows | length] | add // 0' "$data"/*.json)"
check "寫入：新聞報導當來源的營業時段與攤位費（含結束的）每一列都寫進去了：有媒體與 https 網址、只引用事實" eq \
  "$(val $DB "select count(*) from (select source_id from public.stall_fee_plans union all select source_id from public.venue_sessions) as x
              join public.data_sources s on s.id = x.source_id
              where s.kind = 'news' and s.publisher is not null and s.url like 'https://%' and s.license = 'fact_only'
                and not s.may_redistribute and s.attribution_text is null")" "$want_news"
check "寫入：攤位費方案結束每一項都結束了，稽核紀錄有原因" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'fee_ends' -> 'log') as x, public.stall_fee_plans p
              where a.table_name = 'data_sync' and x ->> 'result' in ('ended', 'removed') and p.id = (x ->> 'plan_id')::uuid
                and p.plan_label = x ->> 'plan_label' and (p.deleted_at is not null or upper(p.valid_during) <= public.taipei_today())
                and length(x ->> 'reason') > 0")" \
  "$want_fee_ends"
# 同一個縣市有同名的場地（新北市新莊區、瑞芳區都有「第一公有市場」，第八十九包各寫一個營業時段）：伺服器要照
# 行政區欄把時段接到各自的場地。接錯（兩個都接到同一個）時總數照樣對，上面的數量檢查抓不到
check "寫入：同名場地的營業時段照行政區接到各自的場地（新莊區 04:00、瑞芳區 06:00 開）" eq \
  "$(val $DB "select count(*) filter (where v.district_code = '65000050' and s.opens_at = '04:00')
                || '/' || count(*) filter (where v.district_code = '65000120' and s.opens_at = '06:00')
                || '/' || count(*) filter (where v.district_code = '65000050' and s.opens_at = '06:00')
                || '/' || count(*) filter (where v.district_code = '65000120' and s.opens_at = '04:00')
              from public.venue_sessions s join public.venues v on v.id = s.venue_id
              where v.name = '第一公有市場' and s.deleted_at is null and v.deleted_at is null")" \
  "1/1/0/0"
check "寫入：位置確切的與確認了位置的都發佈了" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" "$want_published"
check "寫入：沒有確認位置的估計位置留在草稿、位置要確認" eq \
  "$(val $DB "select count(*) from public.venues where status = 'draft' and needs_review and location_method = 'geocode'")" \
  "$((want_estimated - want_located_est))"
# 改正座標的場地也改成地圖選點（pin），所以這裡是全部確認過位置的場地；後來標成暫停營業、已歇業的場地也是先發佈過的
check "寫入：確認了位置的場地（地圖選點或估計的位置沒錯）都發佈了、不用再確認" eq \
  "$(val $DB "select count(*) from public.venues where status in ('published', 'temporarily_closed', 'permanently_closed') and not needs_review
                and location_method in ('pin', 'geocode')")" \
  "$want_located_venues"
check "寫入：位置確認的稽核紀錄有原本的座標與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'locations' -> 'log') as x
              where a.table_name = 'data_sync' and x ->> 'result' in ('moved', 'accepted')
                and x ->> 'previous_lng' is not null and x ->> 'previous_lat' is not null and length(x ->> 'basis') > 0")" \
  "$want_located"
check "寫入：anon 看得到公開的與已歇業的、看不到草稿（RLS）" eq \
  "$(val $DB "set role anon; select count(*) from public.venues")" "$((want_published + want_closed))"
# 歇業註記會把場地的資料來源換成說它歇業、暫停或恢復營業的那一筆：核對「當初寫入時的出處」要用稽核紀錄裡
# 第一次改狀態之前的來源
FIRST_SOURCE="(select v.id, coalesce((select (x ->> 'previous_source_id')::uuid
                                      from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') as x
                                      where a.table_name = 'data_sync' and x ->> 'result' in ('closed', 'paused', 'resumed')
                                        and (x ->> 'venue_id')::uuid = v.id
                                      order by a.id limit 1), v.source_id) as source_id
               from public.venues v)"
check "寫入：開放資料的場地，出處有授權標示（政府資料開放授權條款）" eq \
  "$(val $DB "select count(*) from $FIRST_SOURCE v join public.data_sources s on s.id = v.source_id
              where s.kind = 'gov_open_data' and s.license = 'ogdl_tw_v1' and s.attribution_text like '%政府資料開放授權條款第1版%'")" \
  "$want_open_venues"
# 不是開放資料的不能標成開放授權（App 會顯示授權標示）、不能原樣轉載，而且一定附網址讓人點開查證。
# 兩項加起來＝全部場地：沒有出處、或出處是「其他」的場地都會讓數字對不上
check "寫入：官方網頁、主辦單位公告的場地，出處只引用事實（沒有授權標示、不能原樣轉載、有 https 網址）" eq \
  "$(val $DB "select count(*) from $FIRST_SOURCE v join public.data_sources s on s.id = v.source_id
              where s.kind in ('official_site', 'organizer_notice') and s.license = 'fact_only' and not s.may_redistribute
                and s.attribution_text is null and s.url like 'https://%'")" \
  "$((want_venues - want_open_venues))"
check "寫入：可信度一律是待驗證（電話確認後才升級）" eq \
  "$(val $DB "select count(*) from public.venues where verification_level <> 'unverified'")" 0
check "寫入：匯入紀錄的檔名都以「Claude 寫入：」開頭" eq \
  "$(val $DB "select count(*) from private.import_batches where file_name not like 'Claude 寫入：%'")" 0
check "寫入：稽核紀錄的操作者是管理員" eq \
  "$(val $DB "select count(distinct actor_id) || ':' || min(actor_id::text) from private.audit_log where table_name = 'venues'")" "1:$ADMIN"
check "寫入：每包一筆 data_sync 稽核紀錄" eq \
  "$(val $DB "select count(*) from private.audit_log where table_name = 'data_sync'")" "$want_bundles"
check "寫入：沒有留下沒處理完的匯入列" eq \
  "$(val $DB "select count(*) from private.import_rows where applied_at is null and error is null")" 0
check "寫入：民有市場的數量＝寫入包建立的＋分類調整改過去的" eq \
  "$(val $DB "select count(*) from public.venues where deleted_at is null and legal_basis = 'private_market'")" "$want_private_market"
check "寫入：分類調整每一項都改好了，稽核紀錄有原本的分類與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'legal_bases' -> 'log') as x
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed'
                and x ->> 'previous_legal_basis' = x ->> 'from' and length(x ->> 'basis') > 0")" \
  "$want_reclassified"
check "寫入：民有市場類型的數量＝寫入包建立的＋類型調整改過去的" eq \
  "$(val $DB "select count(*) from public.venues where deleted_at is null and venue_kind = 'private_market'")" "$want_private_market_kind"
check "寫入：類型調整每一項都改好了，稽核紀錄有原本的類型與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'venue_kinds' -> 'log') as x
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed'
                and x ->> 'previous_venue_kind' = x ->> 'from' and length(x ->> 'basis') > 0")" \
  "$want_rekinded"
check "寫入：行政區指定每一項都改到新的區、是人工指定，稽核紀錄有原本的判定方式與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'districts' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed' and v.id = (x ->> 'venue_id')::uuid
                and v.district_code = x ->> 'to' and v.district_source = 'manual'
                and x ->> 'previous_district_source' in ('auto', 'nearest') and length(x ->> 'basis') > 0")" \
  "$want_districts"
check "寫入：營業時段刪除每一項都刪掉了（軟刪除、寫了原因），稽核紀錄有原因" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'session_removals' -> 'log') as x,
                     public.venue_sessions s
              where a.table_name = 'data_sync' and x ->> 'result' = 'removed' and s.id = (x ->> 'session_id')::uuid
                and s.deleted_at is not null and s.deleted_reason = private.trim_ws(x ->> 'reason')")" \
  "$want_removed"
check "寫入：別名補充每一項都加上了，稽核紀錄有加了哪些與依據" eq \
  "$(val $DB "select count(*) || '/' || coalesce(sum(jsonb_array_length(x -> 'added')), 0)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'aliases' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed' and v.id = (x ->> 'venue_id')::uuid
                and v.aliases @> array(select jsonb_array_elements_text(x -> 'added')) and length(x ->> 'basis') > 0")" \
  "$want_alias_venues/$want_alias_added"
# 之後的包又換過的，現在的簡介是最後一次寫的
check "寫入：簡介更新每一項都換好了，稽核紀錄有原本的簡介、出處網址與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'descriptions' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed' and v.id = (x ->> 'venue_id')::uuid
                and x ->> 'previous_description' is not distinct from x ->> 'from'
                and (v.description is not distinct from x ->> 'to'
                     or exists (select 1 from private.audit_log a2, jsonb_array_elements(a2.diff -> 'descriptions' -> 'log') as y
                                where a2.table_name = 'data_sync' and a2.id > a.id and y ->> 'result' = 'changed'
                                  and y ->> 'venue_id' = x ->> 'venue_id'))
                and x ->> 'url' like 'https://%' and length(x ->> 'basis') > 0")" \
  "$want_descriptions"
check "寫入：攤位清單每一份都寫進去了（待驗證、出處的網址就是資料集網址）" eq \
  "$(val $DB "select count(*) from public.venue_stall_lists l join public.data_sources s on s.id = l.source_id
              where l.verification_level = 'unverified' and l.verified_at is null and s.url = l.dataset_url")" \
  "$want_stall_lists"
check "寫入：總數有攤位清單幾份" has "攤位清單 $want_stall_lists 份"
check "寫入：招商每一筆都寫進去了（待驗證、沒有確認時間、出處只引用事實、附 https 網址）" eq \
  "$(val $DB "select count(*) from public.recruitments r join public.data_sources s on s.id = r.source_id
              where r.deleted_at is null and r.verification_level = 'unverified' and r.verified_at is null
                and s.license = 'fact_only' and s.url like 'https://%'")" \
  "$want_recruitments"
check "寫入：總數有招商幾筆" has "招商 $want_recruitments 筆"
check "寫入：休市每一段都寫進去了（出處附 https 網址；已經過了的不寫）" eq \
  "$(val $DB "select count(*) from public.venue_closures c join public.data_sources s on s.id = c.source_id
              where s.url like 'https://%' and upper(c.during) > public.taipei_today()")" \
  "$want_closures"
check "寫入：總數有休市幾段" has "休市 $want_closures 段"
check "寫入：地址改正每一項都改好了（地址＝to），稽核紀錄有原本的地址與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'addresses' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'changed' and v.id = (x ->> 'venue_id')::uuid
                and v.address = x ->> 'to' and x ->> 'previous_address' = x ->> 'from' and length(x ->> 'basis') > 0")" \
  "$want_addresses"
check "寫入：歇業註記每一項都改到狀態（已歇業、暫停營業、恢復營業），稽核紀錄有原本的狀態與依據" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') as x
              where a.table_name = 'data_sync' and x ->> 'source_id' is not null and length(x ->> 'basis') > 0
                and x ->> 'previous_status' <> x ->> 'to'
                and x ->> 'result' = case x ->> 'to' when 'permanently_closed' then 'closed'
                                                     when 'temporarily_closed' then 'paused' when 'published' then 'resumed' end")" \
  "$want_status_changes"
check "寫入：歇業註記的場地現在就是最後一項寫的樣子（待驗證、沒有確認時間、出處是那一筆、附 https 網址）" eq \
  "$(val $DB "select count(*) from (select distinct on (x ->> 'venue_id') x
                                    from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') as x
                                    where a.table_name = 'data_sync' order by x ->> 'venue_id', a.id desc) t,
                     public.venues v join public.data_sources s on s.id = v.source_id
              where v.id = (x ->> 'venue_id')::uuid and v.status::text = x ->> 'to' and v.deleted_at is null
                and v.verification_level = 'unverified' and v.verified_at is null
                and s.id = (x ->> 'source_id')::uuid and s.url = x -> 'source' ->> 'url' and s.url like 'https://%'")" \
  "$want_status_venues"
check "寫入：總數有暫停或歇業的場地數" has "暫停或歇業 $want_closed、"
# 場地現在的值要和寫入包寫的一樣（已經有的管理單位、電話只差寫法時不改，所以用 normalize_zh 比單位、電話整個比）；
# 之後又被改正的（寫錯了），現在的電話是改正的那一支
check "寫入：管理單位與電話每一項都補上了，稽核紀錄有出處網址與依據" eq \
  "$(val $DB "select count(*) || '/' || count(*) filter (where x ->> 'contact_phone' is not null)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'contacts' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'filled' and v.id = (x ->> 'venue_id')::uuid
                and public.normalize_zh(v.manager_org) = public.normalize_zh(x ->> 'manager_org')
                and (x ->> 'contact_phone' is null or v.contact_phone = x ->> 'contact_phone'
                     or exists (select 1 from private.audit_log a2, jsonb_array_elements(a2.diff -> 'contacts' -> 'log') as y
                                where a2.table_name = 'data_sync' and a2.id > a.id and y ->> 'result' = 'corrected'
                                  and y ->> 'venue_id' = x ->> 'venue_id' and y ->> 'from_phone' = x ->> 'contact_phone'
                                  and y ->> 'contact_phone' = v.contact_phone))
                and v.verification_level = 'unverified' and x ->> 'url' like 'https://%' and length(x ->> 'basis') > 0")" \
  "$want_contacts/$want_contact_phones"
check "寫入：寫錯的電話每一項都改正了（現在的電話是正確的那一支），稽核紀錄有寫錯的那一支、出處網址與依據" eq \
  "$(val $DB "select count(*)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'contacts' -> 'log') as x, public.venues v
              where a.table_name = 'data_sync' and x ->> 'result' = 'corrected' and v.id = (x ->> 'venue_id')::uuid
                and v.contact_phone = x ->> 'contact_phone' and x ->> 'previous_contact_phone' = x ->> 'from_phone'
                and public.normalize_zh(v.manager_org) = public.normalize_zh(x ->> 'manager_org')
                and v.verification_level = 'unverified' and x ->> 'url' like 'https://%' and length(x ->> 'basis') > 0")" \
  "$want_corrected"
after="$(footprint $DB)"
run $DB apply "$data"
check "再跑一次：結束碼 0" [ "$code" -eq 0 ]
check "再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "再跑一次：什麼都沒多" eq "$(footprint $DB)" "$after"

# ---- 2. 正式資料庫目前的狀況：2026-12-06 用「管理或主辦單位提供」匯入的 2 個草稿（少了授權標示） ----
replace_names="$(jq -s -r '[.[].replace_drafts[]] | join("、")' "$data"/*.json)"
if [ -n "$replace_names" ]; then
  DB=vl_sync_prod
  fresh $DB
  rows="$(jq -s -c '[.[].files[] | select(.entity_type == "venues") | .rows[]
            | select(.raw.name as $n | ["'"${replace_names//、/\",\"}"'"] | index($n))]' "$data"/*.json)"
  as_admin_sql $DB "do \$\$ declare b uuid; begin
    b := (public.admin_start_import('venues', '臺中市公有市場委託經營清冊.csv',
          '{\"kind\":\"organizer_notice\",\"title\":\"臺中市公有市場委託經營清冊\",\"publisher\":null,\"url\":null}'::jsonb) ->> 'batch_id')::uuid;
    perform public.admin_import_rows(b, '$rows'::jsonb);
    perform public.admin_apply_import_batch(b, 200);
  end \$\$;"
  n_old="$(jq -n --argjson r "$rows" '$r | length')"
  check "正式狀況：先有 $n_old 個來源不對的草稿" eq \
    "$(val $DB "select count(*) from public.venues v join public.data_sources s on s.id = v.source_id where v.status = 'draft' and s.kind = 'organizer_notice'")" "$n_old"
  run $DB apply "$data"
  check "正式狀況：結束碼 0" [ "$code" -eq 0 ]
  check "正式狀況：說換掉了舊草稿" has "換掉來源不對的舊草稿 $n_old"
  check "正式狀況：舊草稿軟刪除、寫了原因" eq \
    "$(val $DB "select count(*) from public.venues where deleted_at is not null and deleted_reason like '改用政府開放資料重新寫入%'")" "$n_old"
  check "正式狀況：場地數＝寫入包的列數（沒有重複）" eq \
    "$(val $DB "select count(*) from public.venues where deleted_at is null")" "$want_venues"
  check "正式狀況：沒有警告" eval '! grep -q "::warning" "$tmp/stdout"'
fi

# ---- 3. 換掉舊草稿的條件、刪除過不重建、已經有的不重建（測試用寫入包） ----
DB=vl_sync_rules
fresh $DB
# 甲：來源不對、沒改過 → 換掉；乙：有營業時段 → 不換、新的算已經有；丙：刪除過 → 不重建；丁：匯入後改過 → 不換
venue_row() { # venue_row <列號> <名稱> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區測試路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
OLD="[$(venue_row 2 測試甲市場 120.68380 24.13940),$(venue_row 3 測試乙市場 120.67882 24.14236),$(venue_row 4 測試丙市場 120.68000 24.14000),$(venue_row 5 測試丁市場 120.68100 24.14100)]"
as_admin_sql $DB "do \$\$ declare b uuid; v record; begin
  b := (public.admin_start_import('venues', '舊的.csv', '{\"kind\":\"other\",\"title\":\"自己整理的名單\",\"publisher\":null,\"url\":null}'::jsonb) ->> 'batch_id')::uuid;
  perform public.admin_import_rows(b, '$OLD'::jsonb);
  perform public.admin_apply_import_batch(b, 200);
  b := (public.admin_start_import('venue_sessions', '舊的時段.csv', '{\"kind\":\"other\",\"title\":\"自己整理的時段\",\"publisher\":null,\"url\":null}'::jsonb) ->> 'batch_id')::uuid;
  perform public.admin_import_rows(b, '[{\"row_no\":2,\"raw\":{\"venue_name\":\"測試乙市場\",\"district_name\":\"中區\",\"session_type\":\"morning_market\",\"recurrence\":{\"kind\":\"daily\"},\"opens_at\":\"06:00\",\"closes_at\":\"12:00\"}}]'::jsonb);
  perform public.admin_apply_import_batch(b, 200);
  select id, version into v from public.venues where name = '測試丙市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
  select id, version into v from public.venues where name = '測試丁市場';
  perform public.admin_update_venue_about(v.id, v.version, array['丁市場'], null);
end \$\$;"
check "規則：乙有營業時段" eq "$(val $DB "select count(*) from public.venue_sessions s join public.venues v on v.id = s.venue_id where v.name = '測試乙市場'")" 1
check "規則：丁匯入後改過（版本 2）" eq "$(val $DB "select version from public.venues where name = '測試丁市場'")" 2
mkdir -p "$tmp/rules"
src='{"kind":"gov_open_data","title":"測試資料集","publisher":"測試機關","url":"https://data.gov.tw/dataset/1"}'
cat >"$tmp/rules/20990101-test-rules.json" <<JSON
{"format":1,"id":"20990101-test-rules","label":"測試：換掉舊草稿的條件","made_on":"2099-01-01","publish":true,
 "replace_drafts":["測試甲市場","測試乙市場","測試丙市場","測試丁市場"],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,"rows":$OLD},
          {"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
           "rows":[{"row_no":2,"raw":{"venue_name":"測試甲市場","district_name":"中區","session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"17:00","closes_at":"23:00"}}]}]}
JSON
run $DB apply "$tmp/rules"
check "規則：結束碼 0" [ "$code" -eq 0 ]
check "規則：只換掉甲（來源不對、沒改過、沒有附屬資料）" eq \
  "$(val $DB "select string_agg(name, ',' order by name) from public.venues where deleted_reason like '改用政府開放資料重新寫入%'")" "測試甲市場"
check "規則：新的甲已發佈、出處是開放資料" eq \
  "$(val $DB "select v.status || ':' || s.kind from public.venues v join public.data_sources s on s.id = v.source_id where v.name = '測試甲市場' and v.deleted_at is null")" "published:gov_open_data"
check "規則：乙、丁不換（舊的留著）、新的算已經有（沒有第二個）" eq \
  "$(val $DB "select count(*) from public.venues where name in ('測試乙市場', '測試丁市場') and deleted_at is null")" 2
check "規則：丙刪除過，不重建" eq "$(val $DB "select count(*) from public.venues where name = '測試丙市場' and deleted_at is null")" 0
check "規則：報告寫已經有與刪除過不重建" has "場地新增 1（已經有 2）（刪除過、不重建 1）"
check "規則：沒換掉的舊草稿要警告（說得出原因）" has "已經有營業時段等資料 1"
check "規則：匯入後改過的也在警告裡" has "匯入後改過 1"
check "規則：甲的營業時段接到新的甲" eq \
  "$(val $DB "select count(*) from public.venue_sessions s join public.venues v on v.id = s.venue_id where v.name = '測試甲市場' and v.deleted_at is null")" 1

# 全部都已經有 → 這個檔案不留匯入紀錄（不在「最近的匯入」留下空的紀錄），但寫入包記為寫過
mkdir -p "$tmp/dup"
jq '.id = "20990102-test-dup" | .replace_drafts = []' "$tmp/rules/20990101-test-rules.json" >"$tmp/dup/20990102-test-dup.json"
batches="$(val $DB "select count(*) from private.import_batches")"
run $DB apply "$tmp/dup"
check "全部已經有：結束碼 0" [ "$code" -eq 0 ]
check "全部已經有：沒有多出匯入紀錄" eq "$(val $DB "select count(*) from private.import_batches")" "$batches"
check "全部已經有：寫入包記為寫過" eq "$(val $DB "select count(*) from private.audit_log where table_name = 'data_sync' and diff ->> 'bundle' = '20990102-test-dup'")" 1

# 合法性未查證的場地照樣發佈（2026-12-12 起，ADR-0021／migration 20261212000002）：以前留在草稿，
# 現在發佈、卡片與場地頁標「合法性未查證」、find_venues 沒送 p_include_unknown_legal 時不列。寫明 unknown 的與沒寫合法性的（CSV 空白）都一樣。
mkdir -p "$tmp/unknown"
cat >"$tmp/unknown/20990104-test-unknown.json" <<JSON
{"format":1,"id":"20990104-test-unknown","label":"測試：合法性未查證照樣發佈","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
           "rows":[{"row_no":2,"raw":{"name":"測試未查證夜市","venue_kind":"other","legal_basis":"unknown","address":"臺中市中區測試路90號","lng":120.68200,"lat":24.14200}},
                   {"row_no":3,"raw":{"name":"測試沒寫合法性市集","venue_kind":"other","address":"臺中市中區測試路91號","lng":120.68250,"lat":24.14250}}]}]}
JSON
run $DB apply "$tmp/unknown"
check "未查證：結束碼 0" [ "$code" -eq 0 ]
check "未查證：兩個都發佈了、合法性還是未查證（沒有被改成別的類別）" eq \
  "$(val $DB "select string_agg(status || ':' || legal_basis, ',' order by name) from public.venues where name in ('測試未查證夜市', '測試沒寫合法性市集') and deleted_at is null")" \
  "published:unknown,published:unknown"
check "未查證：anon 看得到（地圖、清單、搜尋照常列出）" eq \
  "$(val $DB "set role anon; select count(*) from public.venues where name in ('測試未查證夜市', '測試沒寫合法性市集')")" 2
check "未查證：報告寫發佈 2、沒有「留在草稿」" has "發佈 2"
check "未查證：報告沒有合法性待查的說法" lacks "合法性待查"

# ---- 4. 有一列寫不進去 → 整包不寫 ----
DB=vl_sync_bad
fresh $DB
mkdir -p "$tmp/bad"
cat >"$tmp/bad/20990103-test-bad.json" <<JSON
{"format":1,"id":"20990103-test-bad","label":"測試：有一列寫不進去","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,"rows":[$(venue_row 2 測試戊市場 120.68380 24.13940)]},
          {"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
           "rows":[{"row_no":2,"raw":{"venue_name":"測試戊市場","district_name":"中區","session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"17:00","closes_at":"23:00"}},
                   {"row_no":3,"raw":{"venue_name":"不存在的市場","district_name":"中區","session_type":"night_market","recurrence":{"kind":"daily"},"opens_at":"17:00","closes_at":"23:00"}}]}]}
JSON
before="$(footprint $DB)"
run $DB apply "$tmp/bad"
check "寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "寫不進去：說得出列號與原因類別" has "第 3 列（找不到場地）"
check "寫不進去：整包沒有寫入" eq "$(footprint $DB)" "$before"

# ---- 5. 還沒部署、沒有管理員、格式不對 ----
DB=vl_sync_empty
q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
q -d $DB -f "$ROOT/supabase/tests/00_supabase_stubs.sql" >/dev/null
run $DB apply "$data"
check "還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"

# 分類調整還是舊版（20261211000001 還沒套用，認不得「待驗證的公有市場→民有市場」）：也算還沒部署，不是整包退回
DB=vl_sync_oldrpc
fresh $DB
q -d $DB -f "$ROOT/supabase/migrations/20261209000002_admin_reclassify_legal_basis.sql" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "分類調整還是舊版：結束碼 1" [ "$code" -eq 1 ]
check "分類調整還是舊版：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "分類調整還是舊版：資料庫沒有改動" eq "$(footprint $DB)" "$before"
# 分類調整是 20261211000001 那一版（20261212000003 還沒套用，認不得「待驗證的合法夜市→合法性未查證」）：也算還沒部署
DB=vl_sync_oldrpc2
fresh $DB
q -d $DB -f "$ROOT/supabase/migrations/20261211000001_reclassify_unverified_public_market.sql" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "分類調整是上一版：結束碼 1" [ "$code" -eq 1 ]
check "分類調整是上一版：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "分類調整是上一版：資料庫沒有改動" eq "$(footprint $DB)" "$before"
# 分類調整是 20261212000003 那一版（20261225000005 還沒套用，認不得「待驗證的攤販集中區→合法性未查證」）：也算還沒部署
DB=vl_sync_oldrpc3
fresh $DB
q -d $DB -f "$ROOT/supabase/migrations/20261212000003_reclassify_unverified_night_market.sql" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "分類調整認不得攤販集中區：結束碼 1" [ "$code" -eq 1 ]
check "分類調整認不得攤販集中區：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "分類調整認不得攤販集中區：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 攤位清單的 migration（20261211000002）還沒套用：也算還沒部署（不是整包退回、不寫一半）
DB=vl_sync_nostall
fresh $DB
q -d $DB -c "drop function public.admin_put_stall_lists(jsonb, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "攤位清單還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "攤位清單還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "攤位清單還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 招商的 migration（20261211000003）還沒套用：也算還沒部署
DB=vl_sync_norecruit
fresh $DB
q -d $DB -c "drop function public.admin_put_recruitments(jsonb, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "招商還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "招商還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "招商還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 休市的 migration（20261226000005）還沒套用：也算還沒部署
DB=vl_sync_noclosure
fresh $DB
q -d $DB -c "drop function public.admin_put_closures(jsonb, uuid[], jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "休市還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "休市還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "休市還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 歇業註記的 migration（20261224000001）還沒套用：也算還沒部署
DB=vl_sync_noclosed
fresh $DB
q -d $DB -c "drop function public.admin_mark_venue_closed(uuid, integer, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "歇業註記還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "歇業註記還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "歇業註記還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 暫停與恢復營業的 migration（20261226000007）還沒套用：也算還沒部署
DB=vl_sync_nopaused
fresh $DB
q -d $DB -c "drop function public.admin_mark_venue_paused(uuid, integer, boolean, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "暫停與恢復營業還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "暫停與恢復營業還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "暫停與恢復營業還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 管理單位與電話的 migration（20261225000001）還沒套用：也算還沒部署
DB=vl_sync_nocontact
fresh $DB
q -d $DB -c "drop function public.admin_fill_venue_contact(uuid, integer, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "管理單位與電話還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "管理單位與電話還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "管理單位與電話還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 改正寫錯的電話的 migration（20261225000004）還沒套用：也算還沒部署
DB=vl_sync_nocorrect
fresh $DB
q -d $DB -c "drop function public.admin_correct_venue_phone(uuid, integer, text, text)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "改正寫錯的電話還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "改正寫錯的電話還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "改正寫錯的電話還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 結束攤位費方案的 migration（20261225000002，招商的 replaces 也在同一支）還沒套用：也算還沒部署
DB=vl_sync_noend
fresh $DB
q -d $DB -c "drop function public.admin_end_fee_plan(uuid, integer)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "結束攤位費方案還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "結束攤位費方案還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "結束攤位費方案還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 新聞報導當營業時段、攤位費來源的 migration（20261226000009）還沒套用：也算還沒部署，不是整包退回
DB=vl_sync_nonews
fresh $DB
awk '/^create or replace function public\.admin_start_import\(/ { on = 1 } on { print } on && /^\$\$;$/ { exit }' \
  "$ROOT/supabase/migrations/20261203000014_admin_import_app.sql" >"$tmp/old_start_import.sql"
q -d $DB -f "$tmp/old_start_import.sql" >/dev/null
check "新聞來源還沒部署：換回的是舊版的開始匯入" eq \
  "$(val $DB "select strpos(pg_get_functiondef('public.admin_start_import(text,text,jsonb)'::regprocedure), '新聞報導')")" 0
before="$(footprint $DB)"
run $DB apply "$data"
check "新聞來源還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "新聞來源還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "新聞來源還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 地址改正走的「只改錯字」（20261203000011）不在：也算還沒部署（正式資料庫早就有，這裡確認檢查有接上）
DB=vl_sync_nofix
fresh $DB
q -d $DB -c "drop function public.admin_fix_venue_typo(uuid, integer, jsonb)" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "只改錯字還沒部署：結束碼 1" [ "$code" -eq 1 ]
check "只改錯字還沒部署：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "只改錯字還沒部署：資料庫沒有改動" eq "$(footprint $DB)" "$before"

# 合法性未查證可以發佈的 migration（20261212000002）還沒套用：也算還沒部署。舊版的發佈會擋下未查證的場地，
# 寫入包卻照樣記成寫過（不會再寫一次），那些場地就永遠留在草稿。用拿掉「ADR-0021」註解的同一支函式模擬舊版
DB=vl_sync_oldpublish
fresh $DB
q -d $DB -c "do \$\$ begin execute pg_catalog.replace(pg_catalog.pg_get_functiondef(
  'public.admin_set_venue_status(uuid,integer,text)'::regprocedure), 'ADR-0021', 'ADR-舊版'); end \$\$" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "未查證還不能發佈的舊版：結束碼 1" [ "$code" -eq 1 ]
check "未查證還不能發佈的舊版：叫人先跑 Supabase Deploy 的 apply" has "請先跑 Supabase Deploy 的 apply"
check "未查證還不能發佈的舊版：資料庫沒有改動" eq "$(footprint $DB)" "$before"

DB=vl_sync_noadmin
fresh $DB
q -d $DB -c "delete from private.user_roles" >/dev/null
before="$(footprint $DB)"
run $DB apply "$data"
check "沒有管理員：結束碼 1" [ "$code" -eq 1 ]
check "沒有管理員：叫人先跑 grant-first-admin" has "grant-first-admin"
check "沒有管理員：資料庫沒有改動" eq "$(footprint $DB)" "$before"

mkdir -p "$tmp/badformat"
jq '.format = 2' "$tmp/bad/20990103-test-bad.json" >"$tmp/badformat/20990103-test-bad.json"
run vl_sync_bad apply "$tmp/badformat"
check "格式不對：結束碼 1" [ "$code" -eq 1 ]
check "格式不對：說寫入包格式不對" has "寫入包格式不對"
jq '.files[0].source.kind = "unknown"' "$tmp/bad/20990103-test-bad.json" >"$tmp/badformat/20990103-test-bad.json"
run vl_sync_bad apply "$tmp/badformat"
check "來源類型不對：伺服器擋下、結束碼 1、說全部退回" has "全部退回"

# ---- 6. 位置確認（測試用寫入包） ----
DB=vl_sync_loc
fresh $DB
est_row() { # est_row <列號> <名稱> <經度> <緯度>：估計的位置（門牌對不到、用估計的位置匯入）
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區測試路%s號","location_estimated":true,"location_accuracy_m":300,"lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
loc() { # loc <名稱> <行政區代碼> <經度> <緯度>
  printf '{"name":"%s","district_code":"%s","lng":%s,"lat":%s,"basis":"測試：對照底圖"}' "$1" "$2" "$3" "$4"
}
# 全部在中區（66000010）：己要改位置、庚估計的就對了、辛創辦人改過、壬創辦人刪掉、癸用來測行政區對不上
mkdir -p "$tmp/est" "$tmp/pin" "$tmp/pinbad"
cat >"$tmp/est/20990201-test-est.json" <<JSON
{"format":1,"id":"20990201-test-est","label":"測試：估計的位置","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(est_row 2 測試己市場 120.68000 24.14000),$(est_row 3 測試庚市場 120.68380 24.13940),$(est_row 4 測試辛市場 120.67882 24.14236),$(est_row 5 測試壬市場 120.68100 24.14100),$(est_row 6 測試癸市場 120.68200 24.14200)]}]}
JSON
run $DB apply "$tmp/est"
check "位置確認前：5 個估計的位置都留在草稿" eq \
  "$(val $DB "select count(*) from public.venues where status = 'draft' and needs_review and location_method = 'geocode'")" 5
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試辛市場';
  perform public.admin_update_venue_location(v.id, v.version, 120.67900, 24.14250, 'pin', 'fix');
  select id, version into v from public.venues where name = '測試壬市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
locsum() { # 每個場地的位置、狀態（位置確認失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || extensions.st_astext(location::extensions.geometry) || needs_review || location_method || status
                                  || coalesce(deleted_at::text, ''), ',' order by id)) from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
verified_before="$(val $DB "select verification_level || ':' || coalesce(verified_at::text, '-') || ':' || source_id from public.venues where name = '測試己市場'")"

# 第 1 個改得好，第 2 個找不到、第 3 個行政區對不上 → 整包不寫（第 1 個也退回）
cat >"$tmp/pinbad/20990202-test-pin-bad.json" <<JSON
{"format":1,"id":"20990202-test-pin-bad","label":"測試：位置確認寫不進去","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[$(loc 測試己市場 66000010 120.68100 24.14050),$(loc 測試不存在市場 66000010 120.68000 24.14000),$(loc 測試癸市場 66000020 120.68250 24.14180)]}
JSON
before="$(footprint $DB)/$(locsum $DB)"
run $DB apply "$tmp/pinbad"
check "位置確認寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "位置確認寫不進去：說得出第幾個與原因類別" has "第 2 個位置確認（找不到場地）、第 3 個位置確認（行政區對不上）"
check "位置確認寫不進去：整包沒有寫入（連改得好的第 1 個也退回）" eq "$(footprint $DB)/$(locsum $DB)" "$before"

cat >"$tmp/pin/20990203-test-pin.json" <<JSON
{"format":1,"id":"20990203-test-pin","label":"測試：位置確認","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[$(loc 測試己市場 66000010 120.68100 24.14050),$(loc 測試庚市場 66000010 120.68380 24.13940),$(loc 測試辛市場 66000010 120.67950 24.14260),$(loc 測試壬市場 66000010 120.68100 24.14100)]}
JSON
loc_line="- 20990203-test-pin：位置確認 2（改位置 1、位置沒錯 1）（已經確認過、不動 1）（刪除了、不動 1）；發佈 2"
run $DB dry-run "$tmp/pin"
check "位置確認試跑：結束碼 0" [ "$code" -eq 0 ]
check "位置確認試跑：預告改幾個、不動幾個、發佈幾個" has "$loc_line"
check "位置確認試跑：資料庫沒有改動" eq "$(footprint $DB)/$(locsum $DB)" "$before"
run $DB apply "$tmp/pin"
check "位置確認：結束碼 0" [ "$code" -eq 0 ]
check "位置確認：報告" has "$loc_line"
check "位置確認：己改到新位置、地圖選點、不用再確認、已發佈、還在中區" eq \
  "$(val $DB "select round(extensions.st_x(location::extensions.geometry)::numeric, 5) || ',' || round(extensions.st_y(location::extensions.geometry)::numeric, 5) || ':'
              || location_method || ':' || needs_review || ':' || status || ':' || district_code || ':' || (location_accuracy_m is null)
              from public.venues where name = '測試己市場'")" \
  "120.68100,24.14050:pin:false:published:66000010:true"
check "位置確認：己只修正標記（可信度、確認時間、來源都不動）" eq \
  "$(val $DB "select verification_level || ':' || coalesce(verified_at::text, '-') || ':' || source_id from public.venues where name = '測試己市場'")" \
  "$verified_before"
check "位置確認：庚估計的位置沒錯（位置不變、不用再確認、已發佈）" eq \
  "$(val $DB "select round(extensions.st_x(location::extensions.geometry)::numeric, 5) || ',' || round(extensions.st_y(location::extensions.geometry)::numeric, 5) || ':'
              || location_method || ':' || needs_review || ':' || status from public.venues where name = '測試庚市場'")" \
  "120.68380,24.13940:geocode:false:published"
check "位置確認：辛是創辦人改過的，不動（還是創辦人的位置、留在草稿）" eq \
  "$(val $DB "select round(extensions.st_x(location::extensions.geometry)::numeric, 5) || ',' || round(extensions.st_y(location::extensions.geometry)::numeric, 5) || ':'
              || location_method || ':' || status from public.venues where name = '測試辛市場'")" \
  "120.67900,24.14250:pin:draft"
check "位置確認：壬刪掉了，不動（沒有長回來）" eq \
  "$(val $DB "select count(*) from public.venues where name = '測試壬市場' and deleted_at is null")" 0
check "位置確認：癸沒有列在這包，還是估計的位置" eq \
  "$(val $DB "select count(*) from public.venues where name = '測試癸市場' and needs_review and location_method = 'geocode' and status = 'draft'")" 1
check "位置確認：稽核紀錄有每一項的結果、原本的經度與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(round((x ->> 'previous_lng')::numeric, 5)::text, '-') || ':' || (x ->> 'basis'),
                                ',' order by (x ->> 'name') collate \"C\")
              from private.audit_log a, jsonb_array_elements(a.diff -> 'locations' -> 'log') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990203-test-pin'")" \
  "deleted:-:測試：對照底圖,moved:120.68000:測試：對照底圖,accepted:120.68380:測試：對照底圖,already:120.67900:測試：對照底圖"
check "位置確認：公開紀錄不印場地名稱" eval '! grep -q "測試己市場" "$tmp/stdout"'
check "位置確認：公開紀錄不印位置依據" eval '! grep -q "對照底圖" "$tmp/stdout"'
after="$(footprint $DB)/$(locsum $DB)"
run $DB apply "$tmp/pin"
check "位置確認再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "位置確認再跑一次：什麼都沒變" eq "$(footprint $DB)/$(locsum $DB)" "$after"

# ---- 6b. 位置確認：改正開放資料原本就錯的座標（from，ADR-0017 補充二十一） ----
# 開放資料本身的座標就錯、當初當成確切位置寫入（例：臺北市攤販集中場 121594 的建國假日玉市落在隔壁路段）。
# 沒有 from 的位置確認對確切位置一律不動；有 from 而且資料庫還是 from 才改，創辦人改過的不動。
DB=vl_sync_from
fresh $DB
exact_row() { # exact_row <列號> <名稱> <經度> <緯度>：開放資料給的座標（當成確切位置匯入）
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區測試路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
locf() { # locf <名稱> <行政區代碼> <經度> <緯度> <原本的經度> <原本的緯度>
  printf '{"name":"%s","district_code":"%s","lng":%s,"lat":%s,"basis":"測試：開放資料座標錯了","from":{"lng":%s,"lat":%s}}' \
    "$1" "$2" "$3" "$4" "$5" "$6"
}
# 全部在中區（66000010）：子要改正、丑創辦人改過、寅沒寫 from（確切位置不動）
mkdir -p "$tmp/exact" "$tmp/from" "$tmp/frombad" "$tmp/fromfmt"
cat >"$tmp/exact/20990204-test-exact.json" <<JSON
{"format":1,"id":"20990204-test-exact","label":"測試：開放資料的座標","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(exact_row 2 測試子市場 120.68000 24.14000),$(exact_row 3 測試丑市場 120.68380 24.13940),$(exact_row 4 測試寅市場 120.67882 24.14236)]}]}
JSON
run $DB apply "$tmp/exact"
check "改正座標前：3 個都是確切位置、已發佈" eq \
  "$(val $DB "select count(*) from public.venues where status = 'published' and not needs_review and location_method <> 'geocode'")" 3
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丑市場';
  perform public.admin_update_venue_location(v.id, v.version, 120.68300, 24.13990, 'pin', 'fix');
end \$\$;"
from_before="$(val $DB "select verification_level || ':' || coalesce(verified_at::text, '-') || ':' || source_id || ':' || status from public.venues where name = '測試子市場'")"
yin_before="$(val $DB "select extensions.st_astext(location::extensions.geometry) || ':' || location_method from public.venues where name = '測試寅市場'")"

# from 對、但新位置的行政區不是寫入包說的 → 整包不寫（和估計的位置同一套檢查）
cat >"$tmp/frombad/20990205-test-from-bad.json" <<JSON
{"format":1,"id":"20990205-test-from-bad","label":"測試：改正座標寫不進去","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[$(locf 測試子市場 66000020 120.68100 24.14050 120.68 24.14)]}
JSON
before="$(footprint $DB)/$(locsum $DB)"
run $DB apply "$tmp/frombad"
check "改正座標寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "改正座標寫不進去：說得出原因類別" has "第 1 個位置確認（行政區對不上）"
check "改正座標寫不進去：整包沒有寫入" eq "$(footprint $DB)/$(locsum $DB)" "$before"

# from 的格式不對：伺服器擋下（bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
for bad in '"from":{"lng":120.681,"lat":24.1405}|和新位置一樣' '"from":{"lng":120.68,"lat":24.14,"note":"x"}|要是 {lng, lat} 兩個數字' \
           '"from":"120.68,24.14"|要是 {lng, lat} 兩個數字' '"from":{"lng":"120.68","lat":24.14}|要是 {lng, lat} 兩個數字'; do
  cat >"$tmp/fromfmt/20990206-test-from-fmt.json" <<JSON
{"format":1,"id":"20990206-test-from-fmt","label":"測試：from 格式不對","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[{"name":"測試子市場","district_code":"66000010","lng":120.68100,"lat":24.14050,"basis":"測試",${bad%%|*}}]}
JSON
  run $DB apply "$tmp/fromfmt"
  check "from 格式不對（${bad%%|*}）：伺服器擋下、結束碼 1" [ "$code" -eq 1 ]
  check "from 格式不對（${bad%%|*}）：說原因" has "寫入包格式不對：位置確認的 from ${bad##*|}"
done
check "from 格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(locsum $DB)" "$before"

cat >"$tmp/from/20990207-test-from.json" <<JSON
{"format":1,"id":"20990207-test-from","label":"測試：改正開放資料的座標","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[$(locf 測試子市場 66000010 120.68100 24.14050 120.68 24.14),$(locf 測試丑市場 66000010 120.68350 24.13900 120.68380 24.1394),$(loc 測試寅市場 66000010 120.67900 24.14250)]}
JSON
from_line="- 20990207-test-from：位置確認 1（改位置 1、位置沒錯 0）（已經確認過、不動 2）；發佈 0"
run $DB dry-run "$tmp/from"
check "改正座標試跑：結束碼 0" [ "$code" -eq 0 ]
check "改正座標試跑：預告改 1 個、不動 2 個、已發佈的不重算" has "$from_line"
check "改正座標試跑：資料庫沒有改動" eq "$(footprint $DB)/$(locsum $DB)" "$before"
run $DB apply "$tmp/from"
check "改正座標：結束碼 0" [ "$code" -eq 0 ]
check "改正座標：報告" has "$from_line"
check "改正座標：子改到新位置、地圖選點、不用再確認、還在中區" eq \
  "$(val $DB "select round(extensions.st_x(location::extensions.geometry)::numeric, 5) || ',' || round(extensions.st_y(location::extensions.geometry)::numeric, 5) || ':'
              || location_method || ':' || needs_review || ':' || district_code
              from public.venues where name = '測試子市場'")" \
  "120.68100,24.14050:pin:false:66000010"
check "改正座標：子只修正標記（可信度、確認時間、來源、發佈狀態都不動）" eq \
  "$(val $DB "select verification_level || ':' || coalesce(verified_at::text, '-') || ':' || source_id || ':' || status from public.venues where name = '測試子市場'")" \
  "$from_before"
check "改正座標：丑是創辦人改過的（不是 from），不動" eq \
  "$(val $DB "select round(extensions.st_x(location::extensions.geometry)::numeric, 5) || ',' || round(extensions.st_y(location::extensions.geometry)::numeric, 5) || ':'
              || location_method from public.venues where name = '測試丑市場'")" \
  "120.68300,24.13990:pin"
check "改正座標：寅沒寫 from，確切位置不動" eq \
  "$(val $DB "select extensions.st_astext(location::extensions.geometry) || ':' || location_method from public.venues where name = '測試寅市場'")" \
  "$yin_before"
check "改正座標：稽核紀錄有結果、原本的經度、from 的經度" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(round((x ->> 'previous_lng')::numeric, 5)::text, '-') || ':'
                                || coalesce(x -> 'from' ->> 'lng', '-'), ',' order by (x ->> 'name') collate \"C\")
              from private.audit_log a, jsonb_array_elements(a.diff -> 'locations' -> 'log') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990207-test-from'")" \
  "already:120.68300:120.68380,moved:120.68000:120.68,already:120.67882:-"
check "改正座標：公開紀錄不印位置依據" eval '! grep -q "開放資料座標錯了" "$tmp/stdout"'
after="$(footprint $DB)/$(locsum $DB)"
run $DB apply "$tmp/from"
check "改正座標再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "改正座標再跑一次：什麼都沒變" eq "$(footprint $DB)/$(locsum $DB)" "$after"

# ---- 7. 分類調整（測試用寫入包） ----
DB=vl_sync_legal
fresh $DB
lb_row() { # lb_row <列號> <名稱> <合法性> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"other","legal_basis":"%s","address":"臺中市中區測試路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$3" "$1" "$4" "$5"
}
lb() { # lb <名稱> <行政區代碼>：私人場地 → 民有市場
  printf '{"name":"%s","district_code":"%s","from":"private_land","to":"private_market","basis":"測試：概況表列為民有市場"}' "$1" "$2"
}
# 全部在中區（66000010）：子要改、丑已經是民有市場、寅是公有市場（創辦人改成別的）、卯創辦人刪掉、辰是草稿（狀態不動）
mkdir -p "$tmp/lbase" "$tmp/lbad" "$tmp/lgood"
cat >"$tmp/lbase/20990301-test-legal-base.json" <<JSON
{"format":1,"id":"20990301-test-legal-base","label":"測試：分類調整前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(lb_row 2 測試子市場 private_land 120.68000 24.14000),$(lb_row 3 測試丑市場 private_market 120.68380 24.13940),$(lb_row 4 測試寅市場 public_market 120.67882 24.14236),$(lb_row 5 測試卯市場 private_land 120.68100 24.14100)]}]}
JSON
run $DB apply "$tmp/lbase"
check "分類調整前：4 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 4
check "分類調整前：民有市場可以從寫入包直接建立（CSV 匯入收新的分類）" eq \
  "$(val $DB "select legal_basis from public.venues where name = '測試丑市場'")" "private_market"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試卯市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
  select id, version into v from public.venues where name = '測試子市場';
  perform public.admin_update_venue_about(v.id, v.version, array['子市場'], null);
end \$\$;"
legalsum() { # 每個場地的分類、版本、狀態（分類調整失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || legal_basis || version || status || coalesce(deleted_at::text, ''), ',' order by id))
            from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
facts_before="$(val $DB "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':' || version
                         from public.venues where name = '測試子市場'")"
untouched() { # 丑、寅、卯的分類、版本、是否刪除（分類調整之後要和之前一樣）
  val "$1" "select string_agg(name || ':' || legal_basis || ':' || version || ':' || (deleted_at is not null), ',' order by name collate \"C\")
            from public.venues where name in ('測試丑市場', '測試寅市場', '測試卯市場')" || echo "查詢失敗-$RANDOM$RANDOM"
}
untouched_before="$(untouched $DB)"
check "分類調整前：丑是民有市場、寅是公有市場、卯刪掉了" eq \
  "$(echo "$untouched_before" | sed -E 's/:[0-9]+:/:/g')" "測試丑市場:private_market:false,測試卯市場:private_land:true,測試寅市場:public_market:false"

# 第 1 個改得好，第 2 個找不到、第 3 個名稱對但行政區不對 → 整包不寫（第 1 個也退回）
cat >"$tmp/lbad/20990302-test-legal-bad.json" <<JSON
{"format":1,"id":"20990302-test-legal-bad","label":"測試：分類調整寫不進去","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[$(lb 測試子市場 66000010),$(lb 測試不存在市場 66000010),$(lb 測試丑市場 66000020)]}
JSON
before="$(footprint $DB)/$(legalsum $DB)"
run $DB apply "$tmp/lbad"
check "分類調整寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "分類調整寫不進去：說得出第幾個與原因類別" has "第 2 個分類調整（找不到場地）、第 3 個分類調整（找不到場地）"
check "分類調整寫不進去：整包沒有寫入（連改得好的第 1 個也退回）" eq "$(footprint $DB)/$(legalsum $DB)" "$before"

cat >"$tmp/lgood/20990303-test-legal.json" <<JSON
{"format":1,"id":"20990303-test-legal","label":"測試：分類調整","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[$(lb 測試子市場 66000010),$(lb 測試丑市場 66000010),$(lb 測試寅市場 66000010),$(lb 測試卯市場 66000010)]}
JSON
legal_line="- 20990303-test-legal：分類調整 1（已經是新的分類、不動 1）（創辦人改成別的分類、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/lgood"
check "分類調整試跑：結束碼 0" [ "$code" -eq 0 ]
check "分類調整試跑：預告改幾個、不動幾個" has "$legal_line"
check "分類調整試跑：資料庫沒有改動" eq "$(footprint $DB)/$(legalsum $DB)" "$before"
run $DB apply "$tmp/lgood"
check "分類調整：結束碼 0" [ "$code" -eq 0 ]
check "分類調整：報告（只換分類、不發佈，沒有發佈那一段）" has "$legal_line"
check "分類調整：報告沒有發佈那一段" eval '! grep -q "20990303-test-legal：.*發佈" "$tmp/stdout"'
check "分類調整：子改成民有市場" eq "$(val $DB "select legal_basis from public.venues where name = '測試子市場'")" "private_market"
check "分類調整：子只改分類（來源、可信度、確認時間、狀態不動；版本 +1）" eq \
  "$(val $DB "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':' || (version - 1)
              from public.venues where name = '測試子市場'")" \
  "$facts_before"
check "分類調整：anon 看得到新的分類（RLS）" eq \
  "$(val $DB "set role anon; select legal_basis from public.venues where name = '測試子市場'")" "private_market"
check "分類調整：丑、寅、卯都沒動（分類、版本、刪除都和之前一樣）" eq "$(untouched $DB)" "$untouched_before"
# 依寫入包裡的順序（子、丑、寅、卯）
check "分類調整：稽核紀錄有每一項的結果、原本的分類與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_legal_basis', '-') || ':' || (x ->> 'basis'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'legal_bases' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990303-test-legal'")" \
  "changed:private_land:測試：概況表列為民有市場,already:private_market:測試：概況表列為民有市場,kept:public_market:測試：概況表列為民有市場,deleted:-:測試：概況表列為民有市場"
check "分類調整：場地本身的稽核紀錄只記分類與版本" eq \
  "$(val $DB "select string_agg(k, ',' order by k) from private.audit_log a, jsonb_object_keys(a.diff) as k
              where a.table_name = 'venues' and a.action = 'update'
                and a.row_id = (select id from public.venues where name = '測試子市場')
                and a.diff ? 'legal_basis'")" \
  "legal_basis,version"
check "分類調整：公開紀錄不印場地名稱" eval '! grep -q "測試子市場" "$tmp/stdout"'
check "分類調整：公開紀錄不印依據" eval '! grep -q "概況表列為民有市場" "$tmp/stdout"'
after="$(footprint $DB)/$(legalsum $DB)"
run $DB apply "$tmp/lgood"
check "分類調整再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "分類調整再跑一次：什麼都沒變" eq "$(footprint $DB)/$(legalsum $DB)" "$after"

# 公有市場 → 民有市場（20261211000001，ADR-0018 補充二）：只限待驗證的場地
#   寅是寫入包建的（待驗證）→ 改；辰是創辦人在 App 新增、電話確認過的（本站查證）→ 不動，只回報數量
as_admin_sql $DB "select public.admin_create_venue('{\"name\":\"測試辰市場\",\"venue_kind\":\"public_market\",\"legal_basis\":\"public_market\",\"address\":\"臺中市中區測試路9號\",\"lng\":120.68250,\"lat\":24.14050}', 'phone');"
check "公有市場改民有市場前：寅待驗證、辰本站查證" eq \
  "$(val $DB "select string_agg(name || ':' || legal_basis || ':' || verification_level, ',' order by name collate \"C\")
              from public.venues where name in ('測試寅市場', '測試辰市場')")" \
  "測試寅市場:public_market:unverified,測試辰市場:public_market:staff_verified"
lbp() { # lbp <名稱> <行政區代碼>：公有市場 → 民有市場
  printf '{"name":"%s","district_code":"%s","from":"public_market","to":"private_market","basis":"測試：公廁資料寫民有市場"}' "$1" "$2"
}
mkdir -p "$tmp/lpublic"
cat >"$tmp/lpublic/20990304-test-legal-public.json" <<JSON
{"format":1,"id":"20990304-test-legal-public","label":"測試：公有市場改成民有市場","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[$(lbp 測試寅市場 66000010),$(lbp 測試辰市場 66000010)]}
JSON
yin_facts() { # yin_facts <資料庫> <版本號的位移>：寅的來源、可信度、確認時間、狀態、版本（改完之後版本 -1 要和改之前一樣）
  val "$1" "select coalesce(source_id::text, '-') || ':' || verification_level || ':' || coalesce(verified_at::text, '-')
                   || ':' || status || ':' || (version - $2) from public.venues where name = '測試寅市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
chen_facts() { # 辰的整列（不動＝完全一樣）
  val "$1" "select md5(to_jsonb(v)::text) from public.venues v where name = '測試辰市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
yin_before="$(yin_facts $DB 0)"
chen_before="$(chen_facts $DB)"
before="$(footprint $DB)/$(legalsum $DB)"
public_line="- 20990304-test-legal-public：分類調整 1（已經有人查證過、不動 1）"
run $DB dry-run "$tmp/lpublic"
check "公有市場改民有市場試跑：結束碼 0" [ "$code" -eq 0 ]
check "公有市場改民有市場試跑：預告改 1 個、查證過的不動 1 個" has "$public_line"
check "公有市場改民有市場試跑：資料庫沒有改動" eq "$(footprint $DB)/$(legalsum $DB)" "$before"
run $DB apply "$tmp/lpublic"
check "公有市場改民有市場：結束碼 0" [ "$code" -eq 0 ]
check "公有市場改民有市場：報告" has "$public_line"
check "公有市場改民有市場：寅改成民有市場" eq "$(val $DB "select legal_basis from public.venues where name = '測試寅市場'")" "private_market"
check "公有市場改民有市場：寅只改分類（還是待驗證；來源、確認時間、狀態不動；版本 +1）" eq "$(yin_facts $DB 1)" "$yin_before"
check "公有市場改民有市場：辰（本站查證過）整列都沒動" eq "$(chen_facts $DB)" "$chen_before"
check "公有市場改民有市場：稽核紀錄有每一項的結果與原本的分類" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_legal_basis', '-'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'legal_bases' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990304-test-legal-public'")" \
  "changed:public_market,verified:public_market"
check "公有市場改民有市場：公開紀錄不印依據" eval '! grep -q "公廁資料寫民有市場" "$tmp/stdout"'

# 合法夜市 → 合法性未查證（20261212000003，ADR-0021 補充一）：只限待驗證的場地；已發佈的改完還是已發佈
#   巳是寫入包建的（經濟部夜市清單照抄成合法夜市：待驗證、已發佈）→ 改；
#   午是創辦人在 App 新增、電話確認過的合法夜市（本站查證）→ 不動，只回報數量
mkdir -p "$tmp/lnbase" "$tmp/lnight"
cat >"$tmp/lnbase/20990305-test-legal-night-base.json" <<JSON
{"format":1,"id":"20990305-test-legal-night-base","label":"測試：照抄成合法夜市的夜市","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(lb_row 6 測試巳夜市 licensed_night_market 120.68050 24.14050)]}]}
JSON
run $DB apply "$tmp/lnbase"
check "合法夜市改未查證前：巳寫入、發佈（待驗證）" eq \
  "$(val $DB "select legal_basis || ':' || verification_level || ':' || status from public.venues where name = '測試巳夜市'")" \
  "licensed_night_market:unverified:published"
as_admin_sql $DB "select public.admin_create_venue('{\"name\":\"測試午夜市\",\"venue_kind\":\"other\",\"legal_basis\":\"licensed_night_market\",\"address\":\"臺中市中區測試路10號\",\"lng\":120.68175,\"lat\":24.14075}', 'phone');"
check "合法夜市改未查證前：午是本站查證的合法夜市" eq \
  "$(val $DB "select legal_basis || ':' || verification_level from public.venues where name = '測試午夜市'")" \
  "licensed_night_market:staff_verified"
lbn() { # lbn <名稱> <行政區代碼>：合法夜市 → 合法性未查證
  printf '{"name":"%s","district_code":"%s","from":"licensed_night_market","to":"unknown","basis":"測試：夜市清單沒寫合不合法"}' "$1" "$2"
}
cat >"$tmp/lnight/20990306-test-legal-night.json" <<JSON
{"format":1,"id":"20990306-test-legal-night","label":"測試：合法夜市改成合法性未查證","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[$(lbn 測試巳夜市 66000010),$(lbn 測試午夜市 66000010)]}
JSON
si_facts() { # si_facts <資料庫> <版本號的位移>：巳的來源、可信度、確認時間、狀態、版本（改完之後版本 -1 要和改之前一樣）
  val "$1" "select coalesce(source_id::text, '-') || ':' || verification_level || ':' || coalesce(verified_at::text, '-')
                   || ':' || status || ':' || (version - $2) from public.venues where name = '測試巳夜市'" || echo "查詢失敗-$RANDOM$RANDOM"
}
wu_facts() { # 午的整列（不動＝完全一樣）
  val "$1" "select md5(to_jsonb(v)::text) from public.venues v where name = '測試午夜市'" || echo "查詢失敗-$RANDOM$RANDOM"
}
si_before="$(si_facts $DB 0)"
wu_before="$(wu_facts $DB)"
before="$(footprint $DB)/$(legalsum $DB)"
night_line="- 20990306-test-legal-night：分類調整 1（已經有人查證過、不動 1）"
run $DB dry-run "$tmp/lnight"
check "合法夜市改未查證試跑：結束碼 0" [ "$code" -eq 0 ]
check "合法夜市改未查證試跑：預告改 1 個、查證過的不動 1 個" has "$night_line"
check "合法夜市改未查證試跑：資料庫沒有改動" eq "$(footprint $DB)/$(legalsum $DB)" "$before"
run $DB apply "$tmp/lnight"
check "合法夜市改未查證：結束碼 0" [ "$code" -eq 0 ]
check "合法夜市改未查證：報告" has "$night_line"
check "合法夜市改未查證：巳改成合法性未查證" eq "$(val $DB "select legal_basis from public.venues where name = '測試巳夜市'")" "unknown"
check "合法夜市改未查證：巳只改分類（還是待驗證、還是已發佈；來源、確認時間不動；版本 +1）" eq "$(si_facts $DB 1)" "$si_before"
check "合法夜市改未查證：午（本站查證過）整列都沒動" eq "$(wu_facts $DB)" "$wu_before"
check "合法夜市改未查證：anon 看得到巳、分類是合法性未查證（RLS）" eq \
  "$(val $DB "set role anon; select legal_basis from public.venues where name = '測試巳夜市'")" "unknown"
check "合法夜市改未查證：find_venues 沒送 p_include_unknown_legal 時不列巳，送 true 才列" eq \
  "$(val $DB "set role anon;
              select (select count(*) from public.find_venues(p_district_code => '66000010', p_limit => 50) f
                      where f.name = '測試巳夜市')
                     || ':' || (select count(*) from public.find_venues(p_district_code => '66000010',
                                                                       p_include_unknown_legal => true, p_limit => 50) f
                                where f.name = '測試巳夜市')")" \
  "0:1"
check "合法夜市改未查證：稽核紀錄有每一項的結果與原本的分類" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_legal_basis', '-'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'legal_bases' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990306-test-legal-night'")" \
  "changed:licensed_night_market,verified:licensed_night_market"
check "合法夜市改未查證：公開紀錄不印依據" eval '! grep -q "夜市清單沒寫合不合法" "$tmp/stdout"'

# 攤販集中區 → 合法性未查證（20261225000005，ADR-0021 補充十三）：和合法夜市那一種同一套規則
#   未是寫入包建的（開放資料把無證攤販聚集區也列在攤販集中場：待驗證、已發佈）→ 改；
#   申是創辦人在 App 新增、電話確認過的攤販集中區（本站查證）→ 不動，只回報數量
mkdir -p "$tmp/lzbase" "$tmp/lzone"
cat >"$tmp/lzbase/20990307-test-legal-zone-base.json" <<JSON
{"format":1,"id":"20990307-test-legal-zone-base","label":"測試：照抄成攤販集中區的聚集區","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(lb_row 7 測試未攤販聚集區 vendor_zone 120.68050 24.14060)]}]}
JSON
run $DB apply "$tmp/lzbase"
check "攤販集中區改未查證前：未寫入、發佈（待驗證）" eq \
  "$(val $DB "select legal_basis || ':' || verification_level || ':' || status from public.venues where name = '測試未攤販聚集區'")" \
  "vendor_zone:unverified:published"
as_admin_sql $DB "select public.admin_create_venue('{\"name\":\"測試申攤販集中區\",\"venue_kind\":\"other\",\"legal_basis\":\"vendor_zone\",\"address\":\"臺中市中區測試路11號\",\"lng\":120.68185,\"lat\":24.14085}', 'phone');"
check "攤販集中區改未查證前：申是本站查證的攤販集中區" eq \
  "$(val $DB "select legal_basis || ':' || verification_level from public.venues where name = '測試申攤販集中區'")" \
  "vendor_zone:staff_verified"
lbz() { # lbz <名稱> <行政區代碼>：攤販集中區 → 合法性未查證
  printf '{"name":"%s","district_code":"%s","from":"vendor_zone","to":"unknown","basis":"測試：市場處網頁寫無證攤販聚集區"}' "$1" "$2"
}
cat >"$tmp/lzone/20990308-test-legal-zone.json" <<JSON
{"format":1,"id":"20990308-test-legal-zone","label":"測試：攤販集中區改成合法性未查證","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[$(lbz 測試未攤販聚集區 66000010),$(lbz 測試申攤販集中區 66000010)]}
JSON
wei_facts() { # wei_facts <資料庫> <版本號的位移>：未的來源、可信度、確認時間、狀態、版本（改完之後版本 -1 要和改之前一樣）
  val "$1" "select coalesce(source_id::text, '-') || ':' || verification_level || ':' || coalesce(verified_at::text, '-')
                   || ':' || status || ':' || (version - $2) from public.venues where name = '測試未攤販聚集區'" || echo "查詢失敗-$RANDOM$RANDOM"
}
shen_facts() { # 申的整列（不動＝完全一樣）
  val "$1" "select md5(to_jsonb(v)::text) from public.venues v where name = '測試申攤販集中區'" || echo "查詢失敗-$RANDOM$RANDOM"
}
wei_before="$(wei_facts $DB 0)"
shen_before="$(shen_facts $DB)"
before="$(footprint $DB)/$(legalsum $DB)"
zone_line="- 20990308-test-legal-zone：分類調整 1（已經有人查證過、不動 1）"
run $DB dry-run "$tmp/lzone"
check "攤販集中區改未查證試跑：預告改 1 個、查證過的不動 1 個" has "$zone_line"
check "攤販集中區改未查證試跑：資料庫沒有改動" eq "$(footprint $DB)/$(legalsum $DB)" "$before"
run $DB apply "$tmp/lzone"
check "攤販集中區改未查證：結束碼 0" [ "$code" -eq 0 ]
check "攤販集中區改未查證：報告" has "$zone_line"
check "攤販集中區改未查證：未改成合法性未查證（anon 看得到）" eq \
  "$(val $DB "set role anon; select legal_basis from public.venues where name = '測試未攤販聚集區'")" "unknown"
check "攤販集中區改未查證：未只改分類（還是待驗證、還是已發佈；來源、確認時間不動；版本 +1）" eq "$(wei_facts $DB 1)" "$wei_before"
check "攤販集中區改未查證：申（本站查證過）整列都沒動" eq "$(shen_facts $DB)" "$shen_before"
check "攤販集中區改未查證：公開紀錄不印依據" eval '! grep -q "市場處網頁寫無證攤販聚集區" "$tmp/stdout"'

# ---- 8. 類型調整（測試用寫入包；規則和分類調整相同，只差改的是場地類型、任何兩個類型之間都可以） ----
DB=vl_sync_kind
fresh $DB
vk_row() { # vk_row <列號> <名稱> <類型> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"%s","legal_basis":"private_land","address":"臺中市中區類型路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$3" "$1" "$4" "$5"
}
vk() { # vk <名稱> <行政區代碼>：其他 → 民有市場
  printf '{"name":"%s","district_code":"%s","from":"other","to":"private_market","basis":"測試：概況表列為民有零售市場"}' "$1" "$2"
}
# 全部在中區（66000010）：甲要改、乙已經是民有市場、丙是夜市（創辦人改成別的）、丁創辦人刪掉
mkdir -p "$tmp/kbase" "$tmp/kbad" "$tmp/kgood" "$tmp/kboth"
cat >"$tmp/kbase/20990401-test-kind-base.json" <<JSON
{"format":1,"id":"20990401-test-kind-base","label":"測試：類型調整前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(vk_row 2 測試甲市場 other 120.68000 24.14000),$(vk_row 3 測試乙市場 private_market 120.68380 24.13940),$(vk_row 4 測試丙市場 night_market 120.67882 24.14236),$(vk_row 5 測試丁市場 other 120.68100 24.14100)]}]}
JSON
run $DB apply "$tmp/kbase"
check "類型調整前：4 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 4
check "類型調整前：民有市場類型可以從寫入包直接建立（CSV 匯入收新的類型）" eq \
  "$(val $DB "select venue_kind from public.venues where name = '測試乙市場'")" "private_market"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丁市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
kindsum() { # 每個場地的類型、合法性、版本、狀態（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || venue_kind || legal_basis || version || status || coalesce(deleted_at::text, ''), ',' order by id))
            from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
kind_facts_before="$(val $DB "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':' || legal_basis || ':' || version
                              from public.venues where name = '測試甲市場'")"
kind_untouched() { # 乙、丙、丁的類型、版本、是否刪除（類型調整之後要和之前一樣）
  val "$1" "select string_agg(name || ':' || venue_kind || ':' || version || ':' || (deleted_at is not null), ',' order by name collate \"C\")
            from public.venues where name in ('測試乙市場', '測試丙市場', '測試丁市場')" || echo "查詢失敗-$RANDOM$RANDOM"
}
kind_untouched_before="$(kind_untouched $DB)"

# 第 1 個改得好，第 2 個找不到 → 整包不寫（第 1 個也退回）
cat >"$tmp/kbad/20990402-test-kind-bad.json" <<JSON
{"format":1,"id":"20990402-test-kind-bad","label":"測試：類型調整寫不進去","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "venue_kinds":[$(vk 測試甲市場 66000010),$(vk 測試不存在市場 66000010)]}
JSON
before="$(footprint $DB)/$(kindsum $DB)"
run $DB apply "$tmp/kbad"
check "類型調整寫不進去：結束碼 1" [ "$code" -eq 1 ]
check "類型調整寫不進去：說得出第幾個與原因類別" has "第 2 個類型調整（找不到場地）"
check "類型調整寫不進去：整包沒有寫入（連改得好的第 1 個也退回）" eq "$(footprint $DB)/$(kindsum $DB)" "$before"

cat >"$tmp/kgood/20990403-test-kind.json" <<JSON
{"format":1,"id":"20990403-test-kind","label":"測試：類型調整","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "venue_kinds":[$(vk 測試甲市場 66000010),$(vk 測試乙市場 66000010),$(vk 測試丙市場 66000010),$(vk 測試丁市場 66000010)]}
JSON
kind_line="- 20990403-test-kind：類型調整 1（已經是新的類型、不動 1）（創辦人改成別的類型、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/kgood"
check "類型調整試跑：結束碼 0" [ "$code" -eq 0 ]
check "類型調整試跑：預告改幾個、不動幾個" has "$kind_line"
check "類型調整試跑：資料庫沒有改動" eq "$(footprint $DB)/$(kindsum $DB)" "$before"
run $DB apply "$tmp/kgood"
check "類型調整：結束碼 0" [ "$code" -eq 0 ]
check "類型調整：報告（只換類型、不發佈，沒有發佈那一段）" has "$kind_line"
check "類型調整：報告沒有發佈那一段" eval '! grep -q "20990403-test-kind：.*發佈" "$tmp/stdout"'
check "類型調整：甲改成民有市場" eq "$(val $DB "select venue_kind from public.venues where name = '測試甲市場'")" "private_market"
check "類型調整：甲只改類型（來源、可信度、確認時間、狀態、合法性不動；版本 +1）" eq \
  "$(val $DB "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':' || legal_basis || ':' || (version - 1)
              from public.venues where name = '測試甲市場'")" \
  "$kind_facts_before"
check "類型調整：anon 看得到新的類型（RLS）" eq \
  "$(val $DB "set role anon; select venue_kind from public.venues where name = '測試甲市場'")" "private_market"
check "類型調整：乙、丙、丁都沒動（類型、版本、刪除都和之前一樣）" eq "$(kind_untouched $DB)" "$kind_untouched_before"
check "類型調整：稽核紀錄有每一項的結果、原本的類型與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_venue_kind', '-') || ':' || (x ->> 'basis'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'venue_kinds' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990403-test-kind'")" \
  "changed:other:測試：概況表列為民有零售市場,already:private_market:測試：概況表列為民有零售市場,kept:night_market:測試：概況表列為民有零售市場,deleted:-:測試：概況表列為民有零售市場"
check "類型調整：場地本身的稽核紀錄只記類型與版本" eq \
  "$(val $DB "select string_agg(k, ',' order by k) from private.audit_log a, jsonb_object_keys(a.diff) as k
              where a.table_name = 'venues' and a.action = 'update'
                and a.row_id = (select id from public.venues where name = '測試甲市場')
                and a.diff ? 'venue_kind'")" \
  "venue_kind,version"
check "類型調整：公開紀錄不印場地名稱" eval '! grep -q "測試甲市場" "$tmp/stdout"'
check "類型調整：公開紀錄不印依據" eval '! grep -q "概況表列為民有零售市場" "$tmp/stdout"'
after="$(footprint $DB)/$(kindsum $DB)"
run $DB apply "$tmp/kgood"
check "類型調整再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "類型調整再跑一次：什麼都沒變" eq "$(footprint $DB)/$(kindsum $DB)" "$after"

# 同一包、同一個場地：先改分類、再改類型（第二個要讀到第一個改完的版本號，兩個都改好）
cat >"$tmp/kboth/20990404-test-kind-both.json" <<JSON
{"format":1,"id":"20990404-test-kind-both","label":"測試：分類與類型一起調整","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "legal_bases":[{"name":"測試丙市場","district_code":"66000010","from":"private_land","to":"private_market","basis":"測試：一起調整"}],
 "venue_kinds":[{"name":"測試丙市場","district_code":"66000010","from":"night_market","to":"private_market","basis":"測試：一起調整"}]}
JSON
ver_before="$(val $DB "select version from public.venues where name = '測試丙市場'")"
run $DB apply "$tmp/kboth"
check "分類＋類型同一包：結束碼 0" [ "$code" -eq 0 ]
check "分類＋類型同一包：報告兩段都有" has "- 20990404-test-kind-both：分類調整 1；類型調整 1"
check "分類＋類型同一包：兩個都改好、版本 +2" eq \
  "$(val $DB "select legal_basis || ':' || venue_kind || ':' || (version - $ver_before) from public.venues where name = '測試丙市場'")" \
  "private_market:private_market:2"

# ---- 9. 行政區指定（測試用寫入包；走 App「改行政區」的 admin_set_venue_district） ----
DB=vl_sync_district
fresh $DB
dc_row() { # dc_row <列號> <名稱> <經度> <緯度>（地址寫東區：門牌與地址是東區，座標在中區靠東區那一側）
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"other","legal_basis":"private_land","address":"臺中市東區交界路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
dc() { # dc <名稱> <現在的區> <要指定的區>
  printf '{"name":"%s","from":"%s","to":"%s","basis":"測試：門牌檔寫東區交界路"}' "$1" "$2" "$3"
}
# 座標都在中區（66000010），離東區（66000020）200–700 公尺、離和平區（66000290）約 19 公里；辰在東區另有一個同名的場地
# （離 2 公里，匯入不會當成同一個）。子要改、丑創辦人已經改到東區、寅創辦人指定過中區、卯創辦人刪掉、巳同一包也改類型
mkdir -p "$tmp/dbase" "$tmp/dbad" "$tmp/dfar" "$tmp/ddup" "$tmp/dgood" "$tmp/dboth"
cat >"$tmp/dbase/20990501-test-district-base.json" <<JSON
{"format":1,"id":"20990501-test-district-base","label":"測試：行政區指定前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(dc_row 2 測試子市場 120.68000 24.14000),$(dc_row 3 測試丑市場 120.68380 24.13940),$(dc_row 4 測試寅市場 120.67882 24.14236),$(dc_row 5 測試卯市場 120.68100 24.14100),$(dc_row 6 測試辰市場 120.68200 24.14200),$(dc_row 7 測試辰市場 120.70000 24.13500),$(dc_row 8 測試巳市場 120.67950 24.14150)]}]}
JSON
run $DB apply "$tmp/dbase"
check "行政區指定前：7 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 7
check "行政區指定前：依座標自動判定（中區 6 個、東區 1 個）" eq \
  "$(val $DB "select count(*) filter (where district_code = '66000010' and district_source = 'auto') || '/'
                     || count(*) filter (where district_code = '66000020' and district_source = 'auto') from public.venues")" \
  "6/1"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丑市場';
  perform public.admin_set_venue_district(v.id, v.version, '66000020');
  select id, version into v from public.venues where name = '測試寅市場';
  perform public.admin_set_venue_district(v.id, v.version, '66000020');
  select id, version into v from public.venues where name = '測試寅市場';
  perform public.admin_set_venue_district(v.id, v.version, '66000010');
  select id, version into v from public.venues where name = '測試卯市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
check "創辦人操作後：丑改到東區、寅指定回中區（人工）、卯刪掉" eq \
  "$(val $DB "select string_agg(name || ':' || district_code || ':' || district_source || ':' || (deleted_at is not null), ',' order by name collate \"C\")
              from public.venues where name in ('測試丑市場', '測試寅市場', '測試卯市場')")" \
  "測試丑市場:66000020:manual:false,測試卯市場:66000010:auto:true,測試寅市場:66000010:manual:false"
distsum() { # 每個場地的區、判定方式、位置要確認、版本、狀態（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || district_code || district_source || needs_review || version || status || coalesce(deleted_at::text, ''),
                                  ',' order by id))
            from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
dist_facts() { # 子除了區、判定方式、版本以外的事實（行政區指定之後要和之前一樣）
  val "$1" "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':'
                   || legal_basis || ':' || venue_kind || ':' || needs_review || ':' || extensions.st_astext(location) || ':' || location_method
            from public.venues where name = '測試子市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
dist_untouched() { # 丑、寅、卯的區、判定方式、版本、是否刪除（行政區指定之後要和之前一樣）
  val "$1" "select string_agg(name || ':' || district_code || ':' || district_source || ':' || version || ':' || (deleted_at is not null),
                              ',' order by name collate \"C\")
            from public.venues where name in ('測試丑市場', '測試寅市場', '測試卯市場')" || echo "查詢失敗-$RANDOM$RANDOM"
}
dist_facts_before="$(dist_facts $DB)"
dist_untouched_before="$(dist_untouched $DB)"
ver_before="$(val $DB "select version from public.venues where name = '測試子市場'")"

# 第 1 個改得好；第 2 個找不到；第 3 個名稱對、現在的區不對（也是找不到）→ 整包不寫（第 1 個也退回）
cat >"$tmp/dbad/20990502-test-district-bad.json" <<JSON
{"format":1,"id":"20990502-test-district-bad","label":"測試：行政區指定找不到場地","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "districts":[$(dc 測試子市場 66000010 66000020),$(dc 測試不存在市場 66000010 66000020),$(dc 測試子市場 66000040 66000030)]}
JSON
before="$(footprint $DB)/$(distsum $DB)"
run $DB apply "$tmp/dbad"
check "行政區指定找不到場地：結束碼 1" [ "$code" -eq 1 ]
check "行政區指定找不到場地：說得出第幾個與原因類別" has "第 2 個行政區指定（找不到場地）、第 3 個行政區指定（找不到場地）"
check "行政區指定找不到場地：整包沒有寫入（連改得好的第 1 個也退回）" eq "$(footprint $DB)/$(distsum $DB)" "$before"
check "行政區指定找不到場地：公開紀錄不印名稱" eval '! grep -q "測試子市場\|測試不存在市場" "$tmp/stdout"'

# 離場地的位置超過 2 公里的區：伺服器（admin_set_venue_district）擋下
cat >"$tmp/dfar/20990502-test-district-far.json" <<JSON
{"format":1,"id":"20990502-test-district-far","label":"測試：行政區指定太遠","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "districts":[$(dc 測試子市場 66000010 66000290)]}
JSON
run $DB apply "$tmp/dfar"
check "行政區指定太遠：結束碼 1" [ "$code" -eq 1 ]
check "行政區指定太遠：說得出第幾個與原因類別" has "第 1 個行政區指定（不能指定那一區）"
check "行政區指定太遠：整包沒有寫入" eq "$(footprint $DB)/$(distsum $DB)" "$before"

# 那一區已經有同名的場地（同區同名唯一）：伺服器擋下，不會變成兩個同名的場地
cat >"$tmp/ddup/20990502-test-district-dup.json" <<JSON
{"format":1,"id":"20990502-test-district-dup","label":"測試：行政區指定同名","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "districts":[$(dc 測試辰市場 66000010 66000020)]}
JSON
run $DB apply "$tmp/ddup"
check "行政區指定同名：結束碼 1" [ "$code" -eq 1 ]
check "行政區指定同名：說得出第幾個與原因類別" has "第 1 個行政區指定（那一區已經有同名的場地）"
check "行政區指定同名：整包沒有寫入" eq "$(footprint $DB)/$(distsum $DB)" "$before"

cat >"$tmp/dgood/20990503-test-district.json" <<JSON
{"format":1,"id":"20990503-test-district","label":"測試：行政區指定","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "districts":[$(dc 測試子市場 66000010 66000020),$(dc 測試丑市場 66000010 66000020),$(dc 測試寅市場 66000010 66000020),$(dc 測試卯市場 66000010 66000020)]}
JSON
dist_line="- 20990503-test-district：行政區指定 1（已經在新的區、不動 1）（創辦人指定過現在的區、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/dgood"
check "行政區指定試跑：結束碼 0" [ "$code" -eq 0 ]
check "行政區指定試跑：預告改幾個、不動幾個" has "$dist_line"
check "行政區指定試跑：資料庫沒有改動" eq "$(footprint $DB)/$(distsum $DB)" "$before"
run $DB apply "$tmp/dgood"
check "行政區指定：結束碼 0" [ "$code" -eq 0 ]
check "行政區指定：報告（只換區、不發佈，沒有發佈那一段）" has "$dist_line"
check "行政區指定：報告沒有發佈那一段" eval '! grep -q "20990503-test-district：.*發佈" "$tmp/stdout"'
check "行政區指定：子改到東區、是人工指定（之後改位置也不會自動換區）、版本 +1" eq \
  "$(val $DB "select district_code || ':' || district_source || ':' || (version - $ver_before) from public.venues where name = '測試子市場'")" \
  "66000020:manual:1"
check "行政區指定：子只改區（位置、來源、可信度、確認時間、狀態、分類、類型、位置要確認都不動）" eq \
  "$(dist_facts $DB)" "$dist_facts_before"
check "行政區指定：anon 看得到新的區（RLS）" eq \
  "$(val $DB "set role anon; select district_code from public.venues where name = '測試子市場'")" "66000020"
check "行政區指定：丑、寅、卯都沒動（區、判定方式、版本、刪除都和之前一樣）" eq "$(dist_untouched $DB)" "$dist_untouched_before"
check "行政區指定：稽核紀錄有每一項的結果、原本的判定方式與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_district_source', '-') || ':' || (x ->> 'basis'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'districts' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990503-test-district'")" \
  "changed:auto:測試：門牌檔寫東區交界路,already:-:測試：門牌檔寫東區交界路,kept:manual:測試：門牌檔寫東區交界路,deleted:-:測試：門牌檔寫東區交界路"
check "行政區指定：場地本身的稽核紀錄只記區、判定方式與版本" eq \
  "$(val $DB "select string_agg(k, ',' order by k) from private.audit_log a, jsonb_object_keys(a.diff) as k
              where a.table_name = 'venues' and a.action = 'update'
                and a.row_id = (select id from public.venues where name = '測試子市場')
                and a.diff ? 'district_code'")" \
  "district_code,district_source,version"
check "行政區指定：公開紀錄不印場地名稱" eval '! grep -q "測試子市場" "$tmp/stdout"'
check "行政區指定：公開紀錄不印依據" eval '! grep -q "門牌檔寫東區交界路" "$tmp/stdout"'
after="$(footprint $DB)/$(distsum $DB)"
run $DB apply "$tmp/dgood"
check "行政區指定再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "行政區指定再跑一次：什麼都沒變" eq "$(footprint $DB)/$(distsum $DB)" "$after"

# 同一包、同一個場地：先改類型、再改區（行政區指定最後做，讀到類型調整改完的版本號，兩個都改好）
cat >"$tmp/dboth/20990504-test-district-both.json" <<JSON
{"format":1,"id":"20990504-test-district-both","label":"測試：類型與行政區一起調整","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "venue_kinds":[{"name":"測試巳市場","district_code":"66000010","from":"other","to":"private_market","basis":"測試：一起調整"}],
 "districts":[$(dc 測試巳市場 66000010 66000020)]}
JSON
ver_before="$(val $DB "select version from public.venues where name = '測試巳市場'")"
run $DB apply "$tmp/dboth"
check "類型＋行政區同一包：結束碼 0" [ "$code" -eq 0 ]
check "類型＋行政區同一包：報告兩段都有" has "- 20990504-test-district-both：類型調整 1；行政區指定 1"
check "類型＋行政區同一包：兩個都改好、版本 +2" eq \
  "$(val $DB "select venue_kind || ':' || district_code || ':' || district_source || ':' || (version - $ver_before) from public.venues where name = '測試巳市場'")" \
  "private_market:66000020:manual:2"

# ---- 10. 營業時段刪除（測試用寫入包；走 App「刪除（建錯了）」的 admin_delete_fact） ----
DB=vl_sync_rmsession
fresh $DB
sv_row() { # sv_row <列號> <名稱> <經度> <緯度>（座標都在中區）
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"other","legal_basis":"vendor_zone","address":"臺中市中區時段路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
ss_row() { # ss_row <列號> <場地名稱> <時段類型> <營業日 JSON> <開始> <結束>
  printf '{"row_no":%s,"raw":{"venue_name":"%s","district_name":"中區","session_type":"%s","recurrence":%s,"opens_at":"%s","closes_at":"%s"}}' \
    "$1" "$2" "$3" "$4" "$5" "$6"
}
rm_item() { # rm_item <名稱> <時段類型> <營業日 JSON> <開始> <結束>
  printf '{"name":"%s","district_code":"66000010","session_type":"%s","recurrence":%s,"opens_at":"%s","closes_at":"%s","reason":"測試：早市標成夜市"}' \
    "$1" "$2" "$3" "$4" "$5"
}
NOMON='{"kind":"daily","except_byday":[1]}'
DAILY='{"kind":"daily"}'
# 子：要刪、同一包寫入對的（早市）；丑：創辦人按過「仍正確」；寅：創辦人自己匯入的時段；卯：創辦人已經刪掉；
# 辰：場地被刪掉；巳：同樣的時段有兩筆；午：營業日寫成每週七天（固定寫法＝每天）也要找得到
mkdir -p "$tmp/sbase" "$tmp/sbad" "$tmp/sgood"
cat >"$tmp/sbase/20990601-test-rmsession-base.json" <<JSON
{"format":1,"id":"20990601-test-rmsession-base","label":"測試：營業時段刪除前的場地與時段","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(sv_row 2 測試子時段場 120.68000 24.14000),$(sv_row 3 測試丑時段場 120.68380 24.13940),$(sv_row 4 測試寅時段場 120.67882 24.14236),$(sv_row 5 測試卯時段場 120.68100 24.14100),$(sv_row 6 測試辰時段場 120.68200 24.14200),$(sv_row 7 測試巳時段場 120.67950 24.14150),$(sv_row 8 測試午時段場 120.68050 24.14050)]},
  {"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
   "rows":[$(ss_row 2 測試子時段場 night_market "$NOMON" 06:00 13:00),$(ss_row 3 測試丑時段場 night_market "$DAILY" 10:00 22:00),$(ss_row 4 測試卯時段場 night_market "$DAILY" 10:00 22:00),$(ss_row 5 測試巳時段場 night_market "$DAILY" 17:00 23:00),$(ss_row 6 測試午時段場 morning_market "$DAILY" 08:00 17:00)]}]}
JSON
run $DB apply "$tmp/sbase"
check "時段刪除前：7 個場地、5 個時段都寫入" eq \
  "$(val $DB "select (select count(*) from public.venues where status = 'published') || '/' || (select count(*) from public.venue_sessions)")" "7/5"
as_admin_sql $DB "do \$\$ declare v record; b uuid; begin
  select s.id, s.version into v from public.venue_sessions s join public.venues x on x.id = s.venue_id where x.name = '測試丑時段場';
  perform public.admin_confirm_fact('venue_session', v.id, v.version, 'phone');
  b := (public.admin_start_import('venue_sessions', '自己的時段.csv', '{\"kind\":\"other\",\"title\":\"自己整理的時段\",\"publisher\":null,\"url\":null}'::jsonb) ->> 'batch_id')::uuid;
  perform public.admin_import_rows(b, '[$(ss_row 2 測試寅時段場 night_market "$DAILY" 08:00 17:00)]'::jsonb);
  perform public.admin_apply_import_batch(b, 200);
  select s.id, s.version into v from public.venue_sessions s join public.venues x on x.id = s.venue_id where x.name = '測試卯時段場';
  perform public.admin_delete_fact('venue_session', v.id, v.version, '測試：創辦人自己刪的');
  select id, version into v from public.venues where name = '測試辰時段場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
# 同樣的時段兩筆（匯入的重複檢查會擋，只能直接寫；模擬以前留下的重複資料）
q -d $DB -c "insert into public.venue_sessions (venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during, source_id,
                                                 verification_level)
             select venue_id, session_type, recurrence, opens_at, closes_at, closes_next_day, valid_during, source_id, verification_level
             from public.venue_sessions s where s.venue_id = (select id from public.venues where name = '測試巳時段場')" >/dev/null
check "創辦人操作後：丑版本 2、寅有自己的時段、卯的時段刪掉、辰場地刪掉、巳有兩筆一樣的" eq \
  "$(val $DB "select (select s.version from public.venue_sessions s join public.venues x on x.id = s.venue_id where x.name = '測試丑時段場')
              || '/' || (select count(*) from public.venue_sessions s join public.venues x on x.id = s.venue_id where x.name = '測試寅時段場')
              || '/' || (select count(*) from public.venue_sessions s join public.venues x on x.id = s.venue_id
                         where x.name = '測試卯時段場' and s.deleted_at is not null)
              || '/' || (select count(*) from public.venues where name = '測試辰時段場' and deleted_at is not null)
              || '/' || (select count(*) from public.venue_sessions s join public.venues x on x.id = s.venue_id where x.name = '測試巳時段場')")" \
  "2/1/1/1/2"
sesssum() { # 每個時段的類型、版本、刪除、來源（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(session_type::text || version::text || coalesce(deleted_at::text, '') || coalesce(deleted_reason, '')
                                  || source_id::text, ',' order by id))
            from public.venue_sessions" || echo "查詢失敗-$RANDOM$RANDOM"
}
zi_before="$(val $DB "select s.source_id || ':' || coalesce(s.verified_at::text, '-') || ':' || s.verification_level from public.venue_sessions s
                      join public.venues x on x.id = s.venue_id where x.name = '測試子時段場'")"

# 第 1 個（午）刪得掉；其他都有問題 → 整包不寫（午也退回）
cat >"$tmp/sbad/20990602-test-rmsession-bad.json" <<JSON
{"format":1,"id":"20990602-test-rmsession-bad","label":"測試：營業時段刪除有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "session_removals":[$(rm_item 測試午時段場 morning_market "$DAILY" 08:00 17:00),$(rm_item 測試子時段場 night_market "$NOMON" 06:00 12:00),$(rm_item 測試丑時段場 night_market "$DAILY" 10:00 22:00),$(rm_item 測試寅時段場 night_market "$DAILY" 08:00 17:00),$(rm_item 測試巳時段場 night_market "$DAILY" 17:00 23:00),$(rm_item 測試不存在時段場 night_market "$DAILY" 10:00 22:00)]}
JSON
before="$(footprint $DB)/$(sesssum $DB)"
run $DB apply "$tmp/sbad"
check "時段刪除有問題：結束碼 1" [ "$code" -eq 1 ]
check "時段刪除有問題：說得出第幾個與原因類別" \
  has "第 2 個營業時段刪除（找不到這個時段）、第 3 個營業時段刪除（創辦人確認或改過這個時段）、第 4 個營業時段刪除（不是 Claude 寫入的時段）、第 5 個營業時段刪除（同樣的時段不只一個）、第 6 個營業時段刪除（找不到場地）"
check "時段刪除有問題：整包沒有寫入（連刪得掉的第 1 個也退回）" eq "$(footprint $DB)/$(sesssum $DB)" "$before"
check "時段刪除有問題：公開紀錄不印名稱與原因" eval '! grep -q "測試午時段場\|測試子時段場\|早市標成夜市" "$tmp/stdout"'

# 子刪掉＋同一包寫入對的（早市）；卯已經刪掉、辰場地刪掉：不動；午用每週七天的寫法也找得到
cat >"$tmp/sgood/20990603-test-rmsession.json" <<JSON
{"format":1,"id":"20990603-test-rmsession","label":"測試：營業時段刪除","made_on":"2099-01-01","publish":false,"replace_drafts":[],
 "files":[{"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
   "rows":[$(ss_row 2 測試子時段場 morning_market "$NOMON" 06:00 13:00)]}],
 "session_removals":[$(rm_item 測試子時段場 night_market '{"except_byday":[1],"kind":"daily"}' 06:00 13:00),$(rm_item 測試卯時段場 night_market "$DAILY" 10:00 22:00),$(rm_item 測試辰時段場 night_market "$DAILY" 10:00 22:00),$(rm_item 測試午時段場 morning_market '{"kind":"weekly","byday":[7,6,5,4,3,2,1]}' 08:00 17:00)]}
JSON
rm_line="- 20990603-test-rmsession：營業時段刪除 2（已經刪掉、不動 1）（場地刪除了、不動 1）；營業時段新增 1"
run $DB dry-run "$tmp/sgood"
check "時段刪除試跑：結束碼 0" [ "$code" -eq 0 ]
check "時段刪除試跑：預告刪幾個、不動幾個、新增幾個" has "$rm_line"
check "時段刪除試跑：資料庫沒有改動" eq "$(footprint $DB)/$(sesssum $DB)" "$before"
run $DB apply "$tmp/sgood"
check "時段刪除：結束碼 0" [ "$code" -eq 0 ]
check "時段刪除：報告（刪除排最前面、沒有發佈那一段）" has "$rm_line"
check "時段刪除：子只剩對的早市時段" eq \
  "$(val $DB "select string_agg(s.session_type::text, ',') from public.venue_sessions s join public.venues x on x.id = s.venue_id
              where x.name = '測試子時段場' and s.deleted_at is null")" "morning_market"
check "時段刪除：子建錯的時段軟刪除、寫了原因，來源、可信度、確認時間都不動（版本 +1）" eq \
  "$(val $DB "select s.source_id || ':' || coalesce(s.verified_at::text, '-') || ':' || s.verification_level || '/' || s.deleted_reason || '/' || s.version
              from public.venue_sessions s join public.venues x on x.id = s.venue_id
              where x.name = '測試子時段場' and s.session_type = 'night_market'")" "$zi_before/測試：早市標成夜市/2"
check "時段刪除：午（每週七天＝每天）刪掉了" eq \
  "$(val $DB "select count(*) from public.venue_sessions s join public.venues x on x.id = s.venue_id
              where x.name = '測試午時段場' and s.deleted_at is null")" 0
check "時段刪除：丑、寅、巳沒動" eq \
  "$(val $DB "select string_agg(x.name || ':' || s.version || ':' || (s.deleted_at is not null), ',' order by x.name collate \"C\", s.id)
              from public.venue_sessions s join public.venues x on x.id = s.venue_id
              where x.name in ('測試丑時段場', '測試寅時段場', '測試巳時段場')")" \
  "測試丑時段場:2:false,測試寅時段場:1:false,測試巳時段場:1:false,測試巳時段場:1:false"
check "時段刪除：anon 看不到刪掉的時段（RLS）" eq \
  "$(val $DB "set role anon; select count(*) from public.venue_sessions s join public.venues x on x.id = s.venue_id
              where x.name in ('測試子時段場', '測試午時段場')")" 1
check "時段刪除：稽核紀錄有每一項的結果與原因" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || (x ->> 'reason'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'session_removals' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990603-test-rmsession'")" \
  "removed:測試：早市標成夜市,already:測試：早市標成夜市,deleted:測試：早市標成夜市,removed:測試：早市標成夜市"
check "時段刪除：公開紀錄不印名稱與原因" eval '! grep -q "測試子時段場\|早市標成夜市" "$tmp/stdout"'
after="$(footprint $DB)/$(sesssum $DB)"
run $DB apply "$tmp/sgood"
check "時段刪除再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "時段刪除再跑一次：什麼都沒變" eq "$(footprint $DB)/$(sesssum $DB)" "$after"

# ---- 11. 別名補充（測試用寫入包；走 App「別名與簡介」的 admin_update_venue_about） ----
DB=vl_sync_alias
fresh $DB
al_row() { # al_row <列號> <名稱> <經度> <緯度> <別名 JSON 陣列>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"night_market","legal_basis":"vendor_zone","address":"臺中市中區別名路%s號","aliases":%s,"lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$5" "$3" "$4"
}
al_item() { # al_item <名稱> <要加的別名 JSON 陣列>
  printf '{"name":"%s","district_code":"66000010","add":%s,"basis":"測試：經濟部夜市資料的市集特色"}' "$1" "$2"
}
many="$(jq -c -n '[range(19) | "辰別名\(.)"]')"
# 子：沒有別名、有簡介（簡介要留著）；丑：原本有一個、要加的有一個已經有了；寅：創辦人已經加過（寫「台」）；卯：刪掉；
# 辰：已經有 19 個，再加 2 個會超過 20 個
mkdir -p "$tmp/abase" "$tmp/abad" "$tmp/agood"
cat >"$tmp/abase/20990701-test-alias-base.json" <<JSON
{"format":1,"id":"20990701-test-alias-base","label":"測試：別名補充前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(al_row 2 測試子夜市 120.68000 24.14000 '[]'),$(al_row 3 測試丑夜市 120.68380 24.13940 '["丑夜市"]'),$(al_row 4 測試寅夜市 120.67882 24.14236 '[]'),$(al_row 5 測試卯夜市 120.68100 24.14100 '[]'),$(al_row 6 測試辰夜市 120.68200 24.14200 "$many")]}]}
JSON
run $DB apply "$tmp/abase"
check "別名補充前：5 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 5
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試子夜市';
  perform public.admin_update_venue_about(v.id, v.version, '{}', '測試簡介：週末人最多');
  select id, version into v from public.venues where name = '測試寅夜市';
  perform public.admin_update_venue_about(v.id, v.version, array['台寅觀光夜市'], null);
  select id, version into v from public.venues where name = '測試卯夜市';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
aliassum() { # 每個場地的別名、簡介、版本（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || coalesce(array_to_string(aliases, '|'), '') || coalesce(description, '') || version
                                  || coalesce(deleted_at::text, ''), ',' order by id))
            from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
alias_facts() { # 子除了別名、版本以外的事實（別名補充之後要和之前一樣）
  val "$1" "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':'
                   || coalesce(description, '-') || ':' || legal_basis || ':' || venue_kind || ':' || district_code
            from public.venues where name = '測試子夜市'" || echo "查詢失敗-$RANDOM$RANDOM"
}
alias_facts_before="$(alias_facts $DB)"
ver_before="$(val $DB "select version from public.venues where name = '測試子夜市'")"

# 第 1 個加得上；第 2 個找不到；第 3 個加完超過 20 個 → 整包不寫（第 1 個也退回）
cat >"$tmp/abad/20990702-test-alias-bad.json" <<JSON
{"format":1,"id":"20990702-test-alias-bad","label":"測試：別名補充有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "aliases":[$(al_item 測試子夜市 '["子觀光夜市"]'),$(al_item 測試不存在夜市 '["不存在觀光夜市"]'),$(al_item 測試辰夜市 '["辰觀光夜市","辰夜市美食街"]')]}
JSON
before="$(footprint $DB)/$(aliassum $DB)"
run $DB apply "$tmp/abad"
check "別名補充有問題：結束碼 1" [ "$code" -eq 1 ]
check "別名補充有問題：說得出第幾個與原因類別" has "第 2 個別名補充（找不到場地）、第 3 個別名補充（加完超過 20 個別名）"
check "別名補充有問題：整包沒有寫入（連加得上的第 1 個也退回）" eq "$(footprint $DB)/$(aliassum $DB)" "$before"

cat >"$tmp/agood/20990703-test-alias.json" <<JSON
{"format":1,"id":"20990703-test-alias","label":"測試：別名補充","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "aliases":[$(al_item 測試子夜市 '["子觀光夜市","子夜市美食街"]'),$(al_item 測試丑夜市 '["丑夜市","臺丑觀光夜市"]'),$(al_item 測試寅夜市 '["臺寅觀光夜市"]'),$(al_item 測試卯夜市 '["卯觀光夜市"]'),$(al_item 測試辰夜市 '["辰觀光夜市"]')]}
JSON
alias_line="- 20990703-test-alias：別名補充 3 個場地（加了 4 個別名）（別名都已經有了、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/agood"
check "別名補充試跑：結束碼 0" [ "$code" -eq 0 ]
check "別名補充試跑：預告加幾個、不動幾個" has "$alias_line"
check "別名補充試跑：資料庫沒有改動" eq "$(footprint $DB)/$(aliassum $DB)" "$before"
run $DB apply "$tmp/agood"
check "別名補充：結束碼 0" [ "$code" -eq 0 ]
check "別名補充：報告（不發佈，沒有發佈那一段）" has "$alias_line"
check "別名補充：子加上兩個、丑只加沒有的（原本的在前面）、辰剛好 20 個" eq \
  "$(val $DB "select string_agg(name || '=' || array_to_string(aliases, '|'), ',' order by name collate \"C\")
              from public.venues where name in ('測試子夜市', '測試丑夜市')")
$(val $DB "select cardinality(aliases) from public.venues where name = '測試辰夜市'")" \
  "測試丑夜市=丑夜市|臺丑觀光夜市,測試子夜市=子觀光夜市|子夜市美食街
20"
check "別名補充：子只改別名（簡介、來源、可信度、確認時間、狀態、分類、類型、行政區都不動），版本 +1" eq \
  "$(alias_facts $DB)/$(val $DB "select version - $ver_before from public.venues where name = '測試子夜市'")" "$alias_facts_before/1"
check "別名補充：寅（創辦人寫「台」）沒有重複加「臺」" eq \
  "$(val $DB "select array_to_string(aliases, '|') from public.venues where name = '測試寅夜市'")" "台寅觀光夜市"
check "別名補充：搜尋新的別名找得到（anon、search_venues）" eq \
  "$(val $DB "set role anon; select title from public.search_venues('子觀光夜市')")" "測試子夜市"
check "別名補充：稽核紀錄有每一項的結果、原本的別名、加了哪些與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x -> 'previous_aliases', 'null'::jsonb)::text || ':'
                                || coalesce(x -> 'added', 'null'::jsonb)::text, ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'aliases' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990703-test-alias'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'aliases' -> 'log') as x
           where a.diff ->> 'bundle' = '20990703-test-alias' and x ->> 'basis' = '測試：經濟部夜市資料的市集特色'")" \
  'changed:[]:["子觀光夜市", "子夜市美食街"],changed:["丑夜市"]:["臺丑觀光夜市"],already:["台寅觀光夜市"]:[],deleted:null:null,changed:'"$(jq -c -n --argjson m "$many" '$m' | sed 's/","/", "/g')"':["辰觀光夜市"]
5'
check "別名補充：公開紀錄不印名稱與依據" eval '! grep -q "測試子夜市\|子觀光夜市\|經濟部夜市資料的市集特色" "$tmp/stdout"'
after="$(footprint $DB)/$(aliassum $DB)"
run $DB apply "$tmp/agood"
check "別名補充再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "別名補充再跑一次：什麼都沒變" eq "$(footprint $DB)/$(aliassum $DB)" "$after"

# ---- 12. 攤位清單（測試用寫入包；走 admin_put_stall_lists，ADR-0020） ----
DB=vl_sync_stall
fresh $DB
st_row() { # st_row <列號> <名稱> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"night_market","legal_basis":"vendor_zone","address":"臺中市中區攤位路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
st_venue() { # st_venue <名稱> <行政區代碼> <總攤數> <空攤數或 null> <營業項目 JSON 陣列>
  printf '{"name":"%s","district_code":"%s","total_stalls":%s,"vacant_stalls":%s,"items":%s}' "$1" "$2" "$3" "$4" "$5"
}
st_group() { # st_group <網址> <種類> <涵蓋整個場地> <資料日期> <場地（st_venue，逗號分隔）>
  printf '{"source":{"kind":"gov_open_data","title":"測試攤位清冊","publisher":"測試機關","url":"%s"},"kind":"%s","is_complete":%s,"as_of":"%s","venues":[%s]}' \
    "$1" "$2" "$3" "$4" "$5"
}
U1=https://data.gov.tw/dataset/990001 # 逐攤營業項目（完整）
U2=https://data.gov.tw/dataset/990002 # 分類攤數（不完整）
mkdir -p "$tmp/stbase" "$tmp/stbad" "$tmp/stinvalid" "$tmp/stgood" "$tmp/stnew"
# 甲、乙、丁：一般場地；丙：寫入後刪掉
cat >"$tmp/stbase/20990801-test-stall-base.json" <<JSON
{"format":1,"id":"20990801-test-stall-base","label":"測試：攤位清單前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(st_row 2 測試甲夜市 120.68000 24.14000),$(st_row 3 測試乙夜市 120.68380 24.13940),$(st_row 4 測試丙夜市 120.67882 24.14236),$(st_row 5 測試丁夜市 120.68100 24.14100)]}]}
JSON
run $DB apply "$tmp/stbase"
check "攤位清單前：4 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 4
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丙夜市';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
stallsum() { # 所有清單與營業項目（失敗、試跑之後要和之前一樣）
  val "$1" "select coalesce(md5(string_agg(l.id || l.dataset_url || l.kind || l.is_complete || l.as_of || l.total_stalls
                                        || coalesce(l.vacant_stalls::text, '-') || coalesce((
                                          select string_agg(i.label || i.stall_count, '|' order by i.label collate \"C\")
                                          from public.venue_stall_list_items i where i.list_id = l.id), ''),
                                        ',' order by l.id)), '沒有清單')
            from public.venue_stall_lists l" || echo "查詢失敗-$RANDOM$RANDOM"
}
stall_view() { # 每個場地的清單內容（看得懂的寫法）
  val "$1" "select string_agg(v.name || ':' || l.kind || ':' || l.is_complete || ':' || l.as_of || ':' || l.total_stalls || ':'
                            || coalesce(l.vacant_stalls::text, '-') || ':' || (
                              select string_agg(i.label || i.stall_count, '|' order by i.label collate \"C\")
                              from public.venue_stall_list_items i where i.list_id = l.id),
                            ',' order by v.name collate \"C\", l.dataset_url)
            from public.venue_stall_lists l join public.venues v on v.id = l.venue_id" || echo "查詢失敗-$RANDOM$RANDOM"
}
st_search() { # st_search <營業項目>：anon 查臺中市 → 有人賣/清冊上沒有/不知道/沒有清單的場地數
  val "$1" "set role anon; select (r -> 'sold' ->> 'total') || '/' || (r -> 'not_listed' ->> 'total') || '/'
                                  || (r -> 'unknown' ->> 'total') || '/' || (r ->> 'no_data')
            from (select public.search_stall_items('$2', '66000', 10) as r) as x" || echo "查詢失敗-$RANDOM$RANDOM"
}

# 第 1 組：甲對、甲的行政區不對（找不到）；第 2 組：不存在（找不到）、乙對、丁的總攤數≠加總（伺服器擋下：
# 第 2 筆清單→那一組的第 3 個場地）；第 3 組：網址不是 https（整組的來源問題）；第 4 組：資料日期在未來；
# 第 5 組：營業項目寫法只差台／臺（重複）→ 整包不寫（連寫得進去的第 1 組也退回）
cat >"$tmp/stbad/20990802-test-stall-bad.json" <<JSON
{"format":1,"id":"20990802-test-stall-bad","label":"測試：攤位清單有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "stall_lists":[
  $(st_group "$U1" items true 2025-12-31 "$(st_venue 測試甲夜市 66000010 3 null '[["地瓜球",2],["雞排",1]]'),$(st_venue 測試甲夜市 66000020 2 null '[["地瓜球",2]]')"),
  $(st_group "$U2" items true 2025-12-31 "$(st_venue 測試不存在夜市 66000010 1 null '[["雞排",1]]'),$(st_venue 測試乙夜市 66000010 1 null '[["雞排",1]]'),$(st_venue 測試丁夜市 66000010 5 null '[["地瓜球",3]]')"),
  $(st_group http://data.gov.tw/dataset/990003 items true 2025-12-31 "$(st_venue 測試甲夜市 66000010 1 null '[["雞排",1]]')"),
  $(st_group https://data.gov.tw/dataset/990004 items true 2099-01-01 "$(st_venue 測試乙夜市 66000010 1 null '[["雞排",1]]')"),
  $(st_group https://data.gov.tw/dataset/990005 items true 2025-12-31 "$(st_venue 測試丁夜市 66000010 2 null '[["臺灣小吃",1],["台灣小吃",1]]')")]}
JSON
before="$(footprint $DB)/$(stallsum $DB)"
run $DB apply "$tmp/stbad"
check "攤位清單有問題：結束碼 1" [ "$code" -eq 1 ]
check "攤位清單有問題：說得出第幾組第幾個場地與原因類別（伺服器擋下的換回那一組的第幾個）" has \
  "寫不進去的：第 1 組攤位清單的第 2 個場地（找不到場地）、第 2 組攤位清單的第 1 個場地（找不到場地）、第 2 組攤位清單的第 3 個場地（攤數不對）、第 3 組攤位清單（資料來源不對）、第 4 組攤位清單的第 1 個場地（資料日期不對）、第 5 組攤位清單的第 1 個場地（營業項目不對）。"
check "攤位清單有問題：整包沒有寫入（連寫得進去的第 1 組也退回）" eq "$(footprint $DB)/$(stallsum $DB)" "$before"
check "攤位清單有問題：公開紀錄不印名稱與營業項目" eval '! grep -q "測試甲夜市\|測試不存在夜市\|地瓜球\|台灣小吃" "$tmp/stdout"'

# 格式不對（伺服器的 vl_check_bundle）：同一份資料集分成兩組、同一組同一個場地兩次（名稱只差空白也算同一個）
jq '.id = "20990805-test-stall-invalid" | .stall_lists[1].source.url = .stall_lists[0].source.url' \
  "$tmp/stbad/20990802-test-stall-bad.json" >"$tmp/stinvalid/20990805-test-stall-invalid.json"
run $DB apply "$tmp/stinvalid"
check "攤位清單同一份資料集分兩組：格式不對、結束碼 1、說得出原因" eval \
  '[ "$code" -eq 1 ] && has "寫入包格式不對：攤位清單有兩組是同一份資料集（網址相同）"'
jq '.id = "20990805-test-stall-invalid" | .stall_lists = [.stall_lists[0] | .venues[1].district_code = "66000010" | .venues[1].name = "測試甲 夜市"]' \
  "$tmp/stbad/20990802-test-stall-bad.json" >"$tmp/stinvalid/20990805-test-stall-invalid.json"
run $DB apply "$tmp/stinvalid"
check "攤位清單同一組同一個場地兩次：格式不對、結束碼 1、說得出原因" eval \
  '[ "$code" -eq 1 ] && has "寫入包格式不對：攤位清單同一組有重複的場地"'
check "攤位清單格式不對：資料庫沒有改動" eq "$(footprint $DB)/$(stallsum $DB)" "$before"

# 第 1 組（逐攤、完整）：甲、乙新增，丙刪掉了不動；第 2 組（分類攤數、不完整、資料日期比第 1 組新）：甲新增（不同資料集並存）
cat >"$tmp/stgood/20990803-test-stall.json" <<JSON
{"format":1,"id":"20990803-test-stall","label":"測試：攤位清單","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "stall_lists":[
  $(st_group "$U1" items true 2025-12-31 "$(st_venue 測試甲夜市 66000010 3 1 '[["地瓜球",2],["雞排",1]]'),$(st_venue 測試乙夜市 66000010 2 null '[["珍珠奶茶",1],["雞排",1]]'),$(st_venue 測試丙夜市 66000010 1 null '[["雞排",1]]')"),
  $(st_group "$U2" categories false 2026-06-30 "$(st_venue 測試甲夜市 66000010 10 2 '[["蔬果",5],["小吃",3]]')")]}
JSON
stall_line="- 20990803-test-stall：攤位清單新增 3、換新版 0（場地刪除了、不動 1）"
run $DB dry-run "$tmp/stgood"
check "攤位清單試跑：結束碼 0" [ "$code" -eq 0 ]
check "攤位清單試跑：預告新增幾份、不動幾個" has "$stall_line"
check "攤位清單試跑：總數是試跑後的樣子" has "攤位清單 3 份"
check "攤位清單試跑：資料庫沒有改動" eq "$(footprint $DB)/$(stallsum $DB)" "$before"
run $DB apply "$tmp/stgood"
check "攤位清單：結束碼 0" [ "$code" -eq 0 ]
check "攤位清單：報告（不發佈，沒有發佈那一段）" has "$stall_line"
check "攤位清單：總數 3 份" has "攤位清單 3 份"
check "攤位清單：甲有兩份（不同資料集並存）、乙一份，內容照寫入包（營業項目、攤數、空攤數、資料日期）" eq "$(stall_view $DB)" \
  "測試乙夜市:items:true:2025-12-31:2:-:珍珠奶茶1|雞排1,測試甲夜市:items:true:2025-12-31:3:1:地瓜球2|雞排1,測試甲夜市:categories:false:2026-06-30:10:2:小吃3|蔬果5"
check "攤位清單：都是待驗證、沒有驗證時間，出處是開放資料、有授權標示、網址＝資料集網址" eq \
  "$(val $DB "select count(*) from public.venue_stall_lists l join public.data_sources s on s.id = l.source_id
              where l.verification_level = 'unverified' and l.verified_at is null and s.kind = 'gov_open_data'
                and s.license = 'ogdl_tw_v1' and s.attribution_text like '%政府資料開放授權條款第1版%' and s.url = l.dataset_url")" 3
check "攤位清單：anon 在場地頁看得到甲的兩份（逐攤清單在前）" eq \
  "$(val $DB "set role anon; select string_agg(x ->> 'kind', ',' order by n)
              from jsonb_array_elements(public.get_venue_stall_lists((select id from public.venues where name = '測試甲夜市')))
                   with ordinality as t(x, n)")" "items,categories"
# 甲的分類攤數比較新：查得到的以它為準；查不到（分類攤數判斷不了）就往舊的逐攤清單看
check "攤位清單：查地瓜球＝甲有人賣（較新的分類攤數判斷不了，看逐攤清單）、乙清冊上沒有、丁沒有清單（刪掉的丙不算）" eq \
  "$(st_search $DB 地瓜球)" "1/1/0/1"
check "攤位清單：查蔬果＝甲有人賣（較新的分類攤數）、乙清冊上沒有" eq "$(st_search $DB 蔬果)" "1/1/0/1"
check "攤位清單：稽核紀錄有每個場地的結果、清單代碼，與每組的來源、資料日期" eq \
  "$(val $DB "select string_agg((g ->> 'group') || ':' || (x ->> 'result') || ':' || (x ->> 'list_id' is not null)::text, ','
                                order by (g ->> 'group')::int, (x ->> 'index')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'stall_lists' -> 'log') as g,
                   jsonb_array_elements(g -> 'venues') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990803-test-stall'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'stall_lists' -> 'log') as g
           where a.diff ->> 'bundle' = '20990803-test-stall' and g -> 'source' ->> 'url' in ('$U1', '$U2')
             and g ->> 'as_of' in ('2025-12-31', '2026-06-30') and g ->> 'source_id' is not null")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'stall_lists' -> 'log') as g,
                  jsonb_array_elements(g -> 'venues') as x, public.venue_stall_lists l
           where a.diff ->> 'bundle' = '20990803-test-stall' and l.id = (x ->> 'list_id')::uuid
             and l.venue_id = (x ->> 'venue_id')::uuid")" \
  "1:created:true,1:created:true,1:deleted:false,2:created:true
2
3"
check "攤位清單：公開紀錄不印名稱、營業項目與資料名稱" eval '! grep -q "測試甲夜市\|地瓜球\|珍珠奶茶\|測試攤位清冊" "$tmp/stdout"'
after="$(footprint $DB)/$(stallsum $DB)"
run $DB apply "$tmp/stgood"
check "攤位清單再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "攤位清單再跑一次：什麼都沒變" eq "$(footprint $DB)/$(stallsum $DB)" "$after"

# 新的一包、同一份資料集（U1）：甲內容一樣（營業項目順序不同）→ 不動；乙改了 → 整份換掉；丁新增。U2 沒寫 → 甲的分類攤數留著
cat >"$tmp/stnew/20990804-test-stall-new.json" <<JSON
{"format":1,"id":"20990804-test-stall-new","label":"測試：攤位清單新版","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "stall_lists":[
  $(st_group "$U1" items true 2025-12-31 "$(st_venue 測試甲夜市 66000010 3 1 '[["雞排",1],["地瓜球",2]]'),$(st_venue 測試乙夜市 66000010 3 null '[["地瓜球",1],["珍珠奶茶",2]]'),$(st_venue 測試丁夜市 66000010 1 0 '[["雞排",1]]')")]}
JSON
list_a="$(val $DB "select l.id from public.venue_stall_lists l join public.venues v on v.id = l.venue_id where v.name = '測試甲夜市' and l.dataset_url = '$U1'")"
list_b="$(val $DB "select l.id from public.venue_stall_lists l join public.venues v on v.id = l.venue_id where v.name = '測試乙夜市'")"
run $DB apply "$tmp/stnew"
check "攤位清單新版：結束碼 0" [ "$code" -eq 0 ]
check "攤位清單新版：報告新增、換新版、內容一樣不動" has "- 20990804-test-stall-new：攤位清單新增 1、換新版 1（內容一樣、不動 1）"
check "攤位清單新版：總數 4 份" has "攤位清單 4 份"
check "攤位清單新版：乙整份換掉（舊的營業項目不留）、丁新增、甲兩份都不動" eq "$(stall_view $DB)" \
  "測試丁夜市:items:true:2025-12-31:1:0:雞排1,測試乙夜市:items:true:2025-12-31:3:-:地瓜球1|珍珠奶茶2,測試甲夜市:items:true:2025-12-31:3:1:地瓜球2|雞排1,測試甲夜市:categories:false:2026-06-30:10:2:小吃3|蔬果5"
check "攤位清單新版：甲的清單代碼沒變（不動）、乙的換成新的（舊的連營業項目一起刪掉）" eq \
  "$(val $DB "select count(*) from public.venue_stall_lists where id = '$list_a'")/$(val $DB "select count(*) from public.venue_stall_lists where id = '$list_b'")/$(val $DB "select count(*) from public.venue_stall_list_items where list_id = '$list_b'")" "1/0/0"
check "攤位清單新版：查地瓜球＝甲、乙有人賣，丁清冊上沒有" eq "$(st_search $DB 地瓜球)" "2/1/0/0"

# ---- 13. 招商（測試用寫入包；走 admin_put_recruitments，ADR-0017 補充二十） ----
DB=vl_sync_recruit
fresh $DB
rc_row() { # rc_row <列號> <名稱> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區招商路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
# 招商內容：預設招商中、報名到 2099-12-31、標租 4 攤；rc '<jq 物件>' 蓋掉其中幾個欄位
RC_BASE='{"status":"open","apply_start":"2026-12-04","apply_end":"2099-12-31","deadline_taipei":null,"result_announce_taipei":null,"apply_method":"other","apply_url":"https://www.example.org/apply","selection":"tender","quota":4,"goods_restrictions":"以百貨類為優","food_safety_req":null,"required_documents":["申請書","身分證影本"],"contact_note":"親送市場管理室"}'
rc() {
  local over="${1:-}"
  [ -n "$over" ] || over='{}'
  jq -cn --argjson base "$RC_BASE" "\$base + $over"
}
rc_venue() { # rc_venue <名稱> <行政區代碼> <招商內容>
  printf '{"name":"%s","district_code":"%s","recruitment":%s}' "$1" "$2" "$3"
}
rc_group() { # rc_group <來源類型> <網址> <場地（rc_venue，逗號分隔）>
  printf '{"source":{"kind":"%s","title":"測試招商公告","publisher":"測試市場處","url":"%s"},"venues":[%s]}' "$1" "$2" "$3"
}
R1=https://www.example.org/recruit/1 # 市場處的招商公告
R2=https://www.example.org/recruit/2 # 自治會的公告（同一個場地的另一次招商）
R3=https://www.example.org/recruit/3 # 新的公告、內容和之前一樣
mkdir -p "$tmp/rcbase" "$tmp/rcbad" "$tmp/rcinvalid" "$tmp/rcgood" "$tmp/rcnew"
# 甲、乙、丁：一般場地；丙：寫入後刪掉
cat >"$tmp/rcbase/20990901-test-recruit-base.json" <<JSON
{"format":1,"id":"20990901-test-recruit-base","label":"測試：招商前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(rc_row 2 測試甲市場 120.68000 24.14000),$(rc_row 3 測試乙市場 120.68380 24.13940),$(rc_row 4 測試丙市場 120.67882 24.14236),$(rc_row 5 測試丁市場 120.68100 24.14100)]}]}
JSON
run $DB apply "$tmp/rcbase"
check "招商前：4 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 4
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丙市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
recruitsum() { # 所有招商（失敗、試跑之後要和之前一樣）
  val "$1" "select coalesce(md5(string_agg(r::text, ',' order by r.id)), '沒有招商') from public.recruitments r" \
    || echo "查詢失敗-$RANDOM$RANDOM"
}
recruit_view() { # 每個場地的招商內容（看得懂的寫法；時間是台灣時間）
  val "$1" "select string_agg(v.name || ':' || r.status || ':' || coalesce(r.apply_window::text, '-') || ':'
                            || coalesce(to_char(r.deadline_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'), '-') || ':'
                            || coalesce(to_char(r.result_announce_at at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI'), '-') || ':'
                            || coalesce(r.apply_method::text, '-') || ':' || coalesce(r.selection::text, '-') || ':'
                            || coalesce(r.quota::text, '-') || ':' || coalesce(r.goods_restrictions, '-') || ':'
                            || array_to_string(r.required_documents, '|'),
                            ',' order by v.name collate \"C\", r.status, r.quota)
            from public.recruitments r join public.venues v on v.id = r.venue_id
            where r.deleted_at is null" || echo "查詢失敗-$RANDOM$RANDOM"
}
rc_cards() { # anon 看到的場地實際招商狀態（v_venue_cards：招商中但報名期限已過＝已截止）
  val "$1" "set role anon; select string_agg(name || ':' || coalesce(recruitment_status, '-'), ',' order by name collate \"C\")
            from public.v_venue_cards" || echo "查詢失敗-$RANDOM$RANDOM"
}

# 第 1 份：甲對、甲的行政區不對（找不到）；第 2 份：不存在（找不到）、乙對、丁招商中沒有結束日（伺服器擋下：第 2 筆
# 招商→那一份的第 3 個場地）；第 3 份：公告網址不是 https（整份的來源問題）；第 4–12 份：伺服器擋下的各種內容
# → 整包不寫（連寫得進去的第 1 份也退回）
cat >"$tmp/rcbad/20990902-test-recruit-bad.json" <<JSON
{"format":1,"id":"20990902-test-recruit-bad","label":"測試：招商有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[
  $(rc_group official_site "$R1" "$(rc_venue 測試甲市場 66000010 "$(rc)"),$(rc_venue 測試甲市場 66000020 "$(rc)")"),
  $(rc_group organizer_notice "$R2" "$(rc_venue 測試不存在市場 66000010 "$(rc)"),$(rc_venue 測試乙市場 66000010 "$(rc)"),$(rc_venue 測試丁市場 66000010 "$(rc '{apply_end:null}')")"),
  $(rc_group official_site http://www.example.org/recruit/3 "$(rc_venue 測試甲市場 66000010 "$(rc)")"),
  $(rc_group official_site https://www.example.org/recruit/4 "$(rc_venue 測試乙市場 66000010 "$(rc '{apply_url:"http://www.example.org/apply"}')")"),
  $(rc_group official_site https://www.example.org/recruit/5 "$(rc_venue 測試丁市場 66000010 "$(rc '{quota:0}')")"),
  $(rc_group official_site https://www.example.org/recruit/6 "$(rc_venue 測試甲市場 66000010 "$(rc '{status:"draft"}')")"),
  $(rc_group official_site https://www.example.org/recruit/7 "$(rc_venue 測試乙市場 66000010 "$(rc '{apply_start:"2026-13-01"}')")"),
  $(rc_group official_site https://www.example.org/recruit/8 "$(rc_venue 測試丁市場 66000010 "$(rc '{required_documents:["申請書","申請書\n切結書"]}')")"),
  $(rc_group official_site https://www.example.org/recruit/9 "$(rc_venue 測試甲市場 66000010 "$(rc '{apply_method:"mail"}')")"),
  $(rc_group official_site https://www.example.org/recruit/10 "$(rc_venue 測試乙市場 66000010 "$(rc '{contact_note:("字" * 501)}')")"),
  $(rc_group official_site https://www.example.org/recruit/11 "$(rc_venue 測試丁市場 66000010 "$(rc '{status:"always_open",apply_start:null}')")"),
  $(rc_group official_site https://www.example.org/recruit/12 "$(rc_venue 測試甲市場 66000010 "$(rc '{contact_person:"某小姐"}')")")]}
JSON
before="$(footprint $DB)/$(recruitsum $DB)"
run $DB apply "$tmp/rcbad"
check "招商有問題：結束碼 1" [ "$code" -eq 1 ]
check "招商有問題：報告寫不進去幾個" has "- 20990902-test-recruit-bad：招商新增 1（寫不進去 13）"
check "招商有問題：說得出第幾份公告第幾個場地與原因類別（伺服器擋下的換回那一份的第幾個）" has \
  "寫不進去的：第 1 份招商公告的第 2 個場地（找不到場地）、第 2 份招商公告的第 1 個場地（找不到場地）、第 2 份招商公告的第 3 個場地（招商中沒有結束日）、第 3 份招商公告（資料來源不對）、第 4 份招商公告的第 1 個場地（報名網址不對）、第 5 份招商公告的第 1 個場地（名額不對）、第 6 份招商公告的第 1 個場地（狀態不對）、第 7 份招商公告的第 1 個場地（日期不對）、第 8 份招商公告的第 1 個場地（應備文件不對）、第 9 份招商公告的第 1 個場地（報名或甄選方式不對）、第 10 份招商公告的第 1 個場地（文字欄位不對）、第 11 份招商公告的第 1 個場地（狀態不對）、第 12 份招商公告的第 1 個場地（欄位不對）。"
check "招商有問題：整包沒有寫入（連寫得進去的第 1 份也退回）" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"
check "招商有問題：公開紀錄不印名稱與招商內容" eval '! grep -q "測試甲市場\|測試不存在市場\|以百貨類為優\|親送市場管理室\|某小姐\|測試招商公告" "$tmp/stdout"'

# 格式不對（伺服器的 vl_check_bundle）：同一份公告分兩組、同一組同一個場地兩次（名稱只差空白也算同一個）、
# 招商內容不是物件、來源沒有網址
rc_invalid() { # rc_invalid <jq 改法> <期望的原因>
  jq --arg id 20990905-test-recruit-invalid ".id = \$id | $1" "$tmp/rcbad/20990902-test-recruit-bad.json" \
    >"$tmp/rcinvalid/20990905-test-recruit-invalid.json"
  run $DB apply "$tmp/rcinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "招商同一份公告分兩組：格式不對、結束碼 1、說得出原因" \
  rc_invalid '.recruitments[1].source.url = .recruitments[0].source.url' "招商有兩組是同一份公告（網址相同）"
check "招商同一組同一個場地兩次：格式不對、結束碼 1、說得出原因" \
  rc_invalid '.recruitments = [.recruitments[0] | .venues[1].district_code = "66000010" | .venues[1].name = "測試甲 市場"]' \
  "招商同一份公告有重複的場地"
check "招商內容不是物件：格式不對、結束碼 1、說得出原因" \
  rc_invalid '.recruitments = [.recruitments[0] | .venues[0].recruitment = "open"]' "招商的場地欄位不對"
check "招商來源沒有網址：格式不對、結束碼 1、說得出原因" \
  rc_invalid '.recruitments = [.recruitments[0] | .source.url = null]' "招商的資料來源欄位不對（一定要有網址）"
check "招商格式不對：資料庫沒有改動" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"

# 第 1 份（官方網站）：甲招商中（有截止時間）、乙已截止（有結果公告）、丙刪掉了不動、丁招商中但報名期限早就過了；
# 第 2 份（主辦單位公告）：甲常態招商（同一個場地的另一次招商）
cat >"$tmp/rcgood/20990903-test-recruit.json" <<JSON
{"format":1,"id":"20990903-test-recruit","label":"測試：招商","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[
  $(rc_group official_site "$R1" "$(rc_venue 測試甲市場 66000010 "$(rc '{deadline_taipei:"2099-12-31 17:00"}')"),$(rc_venue 測試乙市場 66000010 "$(rc '{status:"closed",apply_start:"2026-01-05",apply_end:"2026-01-20",deadline_taipei:"2026-01-20 12:00",result_announce_taipei:"2026-02-01 10:00",apply_method:"onsite",selection:"lottery",quota:null}')"),$(rc_venue 測試丙市場 66000010 "$(rc)"),$(rc_venue 測試丁市場 66000010 "$(rc '{apply_start:"2020-01-01",apply_end:"2020-01-31"}')")"),
  $(rc_group organizer_notice "$R2" "$(rc_venue 測試甲市場 66000010 "$(rc '{status:"always_open",apply_start:null,apply_end:null,apply_method:"phone",selection:"first_come",quota:null,goods_restrictions:null,required_documents:[],contact_note:null}')")")]}
JSON
rc_line="- 20990903-test-recruit：招商新增 4（場地刪除了、不動 1）"
run $DB dry-run "$tmp/rcgood"
check "招商試跑：結束碼 0" [ "$code" -eq 0 ]
check "招商試跑：預告新增幾筆、不動幾個" has "$rc_line"
check "招商試跑：總數是試跑後的樣子" has "招商 4 筆"
check "招商試跑：資料庫沒有改動" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB apply "$tmp/rcgood"
check "招商：結束碼 0" [ "$code" -eq 0 ]
check "招商：報告（不發佈，沒有發佈那一段）" has "$rc_line"
check "招商：總數 4 筆" has "招商 4 筆"
check "招商：內容照寫入包（狀態、報名期間、截止與結果公告的台灣時間、報名與甄選方式、名額、品項、應備文件）" eq "$(recruit_view $DB)" \
  "測試丁市場:open:[2020-01-01,2020-02-01):-:-:other:tender:4:以百貨類為優:申請書|身分證影本,測試乙市場:closed:[2026-01-05,2026-01-21):2026-01-20 12:00:2026-02-01 10:00:onsite:lottery:-:以百貨類為優:申請書|身分證影本,測試甲市場:open:[2026-12-04,2100-01-01):2099-12-31 17:00:-:other:tender:4:以百貨類為優:申請書|身分證影本,測試甲市場:always_open:-:-:-:phone:first_come:-:-:"
check "招商：都是待驗證、沒有確認時間；出處只引用事實（沒有授權標示、不能原樣轉載）、網址＝公告網址；一份公告一筆出處" eq \
  "$(val $DB "select count(*) || '/' || count(distinct r.source_id) || '/' || (select count(*) from public.data_sources) - $sources_before
              from public.recruitments r join public.data_sources s on s.id = r.source_id
              where r.verification_level = 'unverified' and r.verified_at is null and s.license = 'fact_only'
                and not s.may_redistribute and s.attribution_text is null and s.title = '測試招商公告'
                and ((s.kind = 'official_site' and s.url = '$R1') or (s.kind = 'organizer_notice' and s.url = '$R2'))")" "4/2/2"
check "招商：anon 看得到 4 筆；場地的實際狀態：甲招商中（優先於常態招商）、乙已截止、丁招商中但期限已過＝已截止" eq \
  "$(val $DB "set role anon; select count(id) from public.recruitments")/$(rc_cards $DB)" \
  "4/測試丁市場:closed,測試乙市場:closed,測試甲市場:open"
check "招商：稽核紀錄有每個場地的結果、招商代碼（是那個場地的招商），與每份公告的來源、來源代碼" eq \
  "$(val $DB "select string_agg((g ->> 'group') || ':' || (x ->> 'result') || ':' || (x ->> 'recruitment_id' is not null)::text, ','
                                order by (g ->> 'group')::int, (x ->> 'index')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g,
                   jsonb_array_elements(g -> 'venues') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990903-test-recruit'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g
           where a.diff ->> 'bundle' = '20990903-test-recruit' and g -> 'source' ->> 'url' in ('$R1', '$R2')
             and g ->> 'source_id' is not null")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g,
                  jsonb_array_elements(g -> 'venues') as x, public.recruitments r
           where a.diff ->> 'bundle' = '20990903-test-recruit' and r.id = (x ->> 'recruitment_id')::uuid
             and r.venue_id = (x ->> 'venue_id')::uuid")" \
  "1:created:true,1:created:true,1:deleted:false,1:created:true,2:created:true
2
4"
check "招商：公開紀錄不印名稱與招商內容" eval '! grep -q "測試甲市場\|以百貨類為優\|親送市場管理室\|測試招商公告\|申請書" "$tmp/stdout"'
after="$(footprint $DB)/$(recruitsum $DB)"
run $DB apply "$tmp/rcgood"
check "招商再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "招商再跑一次：什麼都沒變" eq "$(footprint $DB)/$(recruitsum $DB)" "$after"

# 新的一包：第 1 份（同一份公告 R1）甲內容一樣 → 不動、乙改成已額滿 → 新增（舊的已截止留著）；第 2 份（新的公告 R3）
# 丁內容和之前一樣 → 不動，這一份沒有寫入任何招商，不建資料來源
cat >"$tmp/rcnew/20990904-test-recruit-new.json" <<JSON
{"format":1,"id":"20990904-test-recruit-new","label":"測試：招商新版","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[
  $(rc_group official_site "$R1" "$(rc_venue 測試甲市場 66000010 "$(rc '{deadline_taipei:"2099-12-31 17:00"}')"),$(rc_venue 測試乙市場 66000010 "$(rc '{status:"full",apply_start:"2026-01-05",apply_end:"2026-01-20",quota:2}')")"),
  $(rc_group official_site "$R3" "$(rc_venue 測試丁市場 66000010 "$(rc '{apply_start:"2020-01-01",apply_end:"2020-01-31"}')")")]}
JSON
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB apply "$tmp/rcnew"
check "招商新版：結束碼 0" [ "$code" -eq 0 ]
check "招商新版：報告新增、內容一樣不動" has "- 20990904-test-recruit-new：招商新增 1（內容一樣、不動 2）"
check "招商新版：總數 5 筆" has "招商 5 筆"
check "招商新版：乙多一筆已額滿（已截止的留著）、場地的狀態變成已額滿；只建了 1 筆資料來源（內容一樣的那份不建）" eq \
  "$(val $DB "select string_agg(r.status::text || ':' || coalesce(r.quota::text, '-'), ',' order by r.status)
              from public.recruitments r join public.venues v on v.id = r.venue_id where v.name = '測試乙市場'")/$(rc_cards $DB)/$(($(val $DB "select count(*) from public.data_sources") - sources_before))" \
  "closed:-,full:2/測試丁市場:closed,測試乙市場:full,測試甲市場:open/1"
check "招商新版：稽核紀錄有每個場地的結果；內容一樣的那份公告沒有來源代碼" eq \
  "$(val $DB "select string_agg((g ->> 'group') || ':' || (x ->> 'result') || ':' || (x ->> 'recruitment_id' is not null)::text, ','
                                order by (g ->> 'group')::int, (x ->> 'index')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g,
                   jsonb_array_elements(g -> 'venues') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990904-test-recruit-new'")/$(val $DB "select string_agg((g ->> 'group') || ':' || (g ->> 'source_id' is not null)::text, ',' order by (g ->> 'group')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990904-test-recruit-new'")" \
  "1:unchanged:false,1:created:true,2:unchanged:false/1:true,2:false"

# 換掉舊公告的（replaces，ADR-0017 補充三十）：現在甲有招商中（R1）與常態招商（R2）、乙有已截止與已額滿（都是 R1）、
# 丁有招商中（R1）。R4 是新的公告；丁的公告網址沒變（同一頁每月更新）也能換
R4="https://www.example.org/vacant/3"
rc_swap() { # rc_swap <名稱> <行政區代碼> <招商內容 JSON> <要換掉的舊公告網址>
  jq -c -n --arg n "$1" --arg d "$2" --argjson r "$3" --arg u "$4" '{name: $n, district_code: $d, recruitment: $r, replaces: $u}'
}
rc_rows() { # 沒刪除的招商：場地:狀態:名額:版本:出處網址的最後一段
  val "$1" "select string_agg(v.name || ':' || r.status || ':' || coalesce(r.quota::text, '-') || ':' || r.version || ':'
                              || regexp_replace(s.url, '^.*/', ''), ',' order by v.name collate \"C\", r.status, s.url collate \"C\")
            from public.recruitments r join public.venues v on v.id = r.venue_id join public.data_sources s on s.id = r.source_id
            where r.deleted_at is null" || echo "查詢失敗-$RANDOM$RANDOM"
}
full_rc="$(rc '{status:"full",apply_start:null,apply_end:null,deadline_taipei:null,apply_method:null,apply_url:null,selection:null,quota:null,goods_restrictions:null,required_documents:[],contact_note:"測試：新版的空攤表沒有這座市場了"}')"
always_rc="$(rc '{status:"always_open",apply_start:null,apply_end:null,quota:2}')"
mkdir -p "$tmp/rcswapbad" "$tmp/rcswap"
# 第 1 份：甲換得掉、乙那份公告寫過兩筆、丁從那份公告（R3）沒有寫過招商、找不到場地；
# 第 2 份：甲把另一筆換成和第 1 份剛換好的一樣 → 整包不寫（換得掉的也退回）
cat >"$tmp/rcswapbad/20990905-test-recruit-swap-bad.json" <<JSON
{"format":1,"id":"20990905-test-recruit-swap-bad","label":"測試：招商換新版有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[
  $(rc_group official_site "$R4" "$(rc_swap 測試甲市場 66000010 "$always_rc" "$R2"),$(rc_swap 測試乙市場 66000010 "$full_rc" "$R1"),$(rc_swap 測試丁市場 66000010 "$full_rc" "$R3"),$(rc_swap 測試不存在市場 66000010 "$full_rc" "$R1")"),
  $(rc_group official_site "$R3" "$(rc_swap 測試甲市場 66000010 "$always_rc" "$R1")")]}
JSON
before="$(footprint $DB)/$(recruitsum $DB)"
run $DB apply "$tmp/rcswapbad"
check "招商換新版有問題：結束碼 1" [ "$code" -eq 1 ]
check "招商換新版有問題：說得出第幾份公告第幾個場地與原因類別" has \
  "第 1 份招商公告的第 2 個場地（要換的招商不只一筆）、第 1 份招商公告的第 3 個場地（找不到要換的招商）、第 1 份招商公告的第 4 個場地（找不到場地）、第 2 份招商公告的第 1 個場地（已經有另一筆一樣的招商）"
check "招商換新版有問題：整包沒有寫入（換得掉的也退回）" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"
for bad in '"http://www.example.org/vacant/1"' 'null' '""' '{"id":"x"}'; do
  jq --argjson u "$bad" '.recruitments = [.recruitments[0] | .venues = [.venues[0] | .replaces = $u]]' \
    "$tmp/rcswapbad/20990905-test-recruit-swap-bad.json" >"$tmp/rcswapbad.json"
  mkdir -p "$tmp/rcswapinvalid" && mv "$tmp/rcswapbad.json" "$tmp/rcswapinvalid/20990905-test-recruit-swap-bad.json"
  run $DB apply "$tmp/rcswapinvalid"
  check "招商換新版的舊公告不是 https 網址（$bad）：格式不對、說原因" \
    eval '[ "$code" -eq 1 ] && has "寫入包格式不對：招商要換掉的舊公告要寫 https 網址"'
done
check "招商換新版格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"

# 第 1 份（公告網址沒變）：丁換成常態招商、丙的場地刪了不動；第 2 份（新公告）：甲的常態招商換成已額滿、乙新增一筆尚未公告
cat >"$tmp/rcswap/20990906-test-recruit-swap.json" <<JSON
{"format":1,"id":"20990906-test-recruit-swap","label":"測試：招商換新版","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[
  $(rc_group official_site "$R1" "$(rc_swap 測試丁市場 66000010 "$always_rc" "$R1"),$(rc_swap 測試丙市場 66000010 "$always_rc" "$R1")"),
  $(rc_group official_site "$R4" "$(rc_swap 測試甲市場 66000010 "$full_rc" "$R2"),$(rc_venue 測試乙市場 66000010 "$(rc '{status:"not_announced",apply_start:null,apply_end:null,quota:null}')")")]}
JSON
swap_line="- 20990906-test-recruit-swap：招商新增 1、換新版 2（場地刪除了、不動 1）"
swap_ids="$(val $DB "select string_agg(r.id::text, ',' order by r.id) from public.recruitments r")"
run $DB dry-run "$tmp/rcswap"
check "招商換新版試跑：預告新增、換掉、不動幾筆；總數只多新增的那筆" eval 'has "$swap_line" && has "招商 6 筆"'
check "招商換新版試跑：資料庫沒有改動" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"
run $DB apply "$tmp/rcswap"
check "招商換新版：結束碼 0" [ "$code" -eq 0 ]
check "招商換新版：報告" has "$swap_line"
check "招商換新版：換掉的是同一筆（版本 +1、出處換成新公告、名額照新的），其他不動" eq "$(rc_rows $DB)" \
  "測試丁市場:always_open:2:2:1,測試乙市場:not_announced:-:1:3,測試乙市場:closed:-:1:1,測試乙市場:full:2:1:1,測試甲市場:open:4:1:1,測試甲市場:full:-:2:3"
check "招商換新版：原本的招商代碼都還在、照舊待驗證沒有確認時間" eq \
  "$(val $DB "select count(*) from public.recruitments r where r.id = any (string_to_array('$swap_ids', ',')::uuid[])
              and r.deleted_at is null and r.verification_level = 'unverified' and r.verified_at is null")" 5
check "招商換新版：場地的實際狀態跟著變（丁已截止→常態招商；乙多了尚未公告，優先於已額滿）" eq "$(rc_cards $DB)" \
  "測試丁市場:always_open,測試乙市場:not_announced,測試甲市場:open"
check "招商換新版：稽核紀錄有每個場地的結果、換掉的是哪一份舊公告" eq \
  "$(val $DB "select string_agg((g ->> 'group') || ':' || (x ->> 'result') || ':' || coalesce(regexp_replace(x ->> 'replaces', '^.*/', ''), '-'), ','
                                order by (g ->> 'group')::int, (x ->> 'index')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'recruitments' -> 'log') as g,
                   jsonb_array_elements(g -> 'venues') as x
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20990906-test-recruit-swap'")" \
  "1:replaced:1,1:deleted:1,2:replaced:2,2:created:-"
check "招商換新版：公開紀錄不印名稱、網址與招商內容" eval '! grep -q "測試甲市場\|測試丁市場\|example.org\|空攤表沒有這座" "$tmp/stdout"'
after="$(footprint $DB)/$(recruitsum $DB)"
run $DB apply "$tmp/rcswap"
check "招商換新版再跑一次：略過、什麼都沒變" eval 'has "之前已經寫入過，這次略過" && eq "$(footprint $DB)/$(recruitsum $DB)" "$after"'

# 創辦人在 App 更新過丁的招商、刪掉甲的已額滿：都以創辦人的為準，整包不寫（刪掉的不會又長回來）
as_admin_sql $DB "do \$\$ declare v record; begin
  select r.id, r.version into v from public.recruitments r join public.venues ve on ve.id = r.venue_id where ve.name = '測試丁市場';
  perform public.admin_update_recruitment(v.id, v.version, '{\"status\":\"always_open\",\"quota\":1}', 'phone', null);
  select r.id, r.version into v from public.recruitments r join public.venues ve on ve.id = r.venue_id
  where ve.name = '測試甲市場' and r.status = 'full';
  perform public.admin_delete_fact('recruitment', v.id, v.version, '測試：寫錯場地');
end \$\$;"
R1_PHONE="$(val $DB "select count(*) from public.recruitments r join public.data_sources s on s.id = r.source_id
                     join public.venues v on v.id = r.venue_id where v.name = '測試丁市場' and s.url is null")"
check "招商換新版：創辦人更新後，丁的來源是電話（沒有網址）" eq "$R1_PHONE" 1
cat >"$tmp/rcswapbad/20990905-test-recruit-swap-bad.json" <<JSON
{"format":1,"id":"20990905-test-recruit-swap-bad","label":"測試：招商換新版遇到創辦人改過的","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[$(rc_group official_site "$R4" "$(rc_swap 測試丁市場 66000010 "$full_rc" "$R1"),$(rc_swap 測試甲市場 66000010 "$full_rc" "$R4")")]}
JSON
before="$(footprint $DB)/$(recruitsum $DB)"
run $DB apply "$tmp/rcswapbad"
check "招商換新版：創辦人更新過（來源換成電話）、刪掉的 → 都找不到要換的，不會改成新增" eval \
  '[ "$code" -eq 1 ] && has "第 1 份招商公告的第 1 個場地（找不到要換的招商）、第 1 份招商公告的第 2 個場地（找不到要換的招商）"'
check "招商換新版：創辦人改過的整包沒有寫入" eq "$(footprint $DB)/$(recruitsum $DB)" "$before"
# 創辦人用同一則公告確認過（可信度變官方確認、網址一樣）：說是創辦人確認過的
as_admin_sql $DB "do \$\$ declare v record; begin
  select r.id, r.version into v from public.recruitments r join public.venues ve on ve.id = r.venue_id
  where ve.name = '測試乙市場' and r.status = 'not_announced';
  perform public.admin_update_recruitment(v.id, v.version, '{\"status\":\"always_open\",\"quota\":9}', 'official_notice', '$R4');
end \$\$;"
cat >"$tmp/rcswapbad/20990905-test-recruit-swap-bad.json" <<JSON
{"format":1,"id":"20990905-test-recruit-swap-bad","label":"測試：招商換新版遇到創辦人確認過的","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "recruitments":[$(rc_group official_site "$R4" "$(rc_swap 測試乙市場 66000010 "$full_rc" "$R4")")]}
JSON
run $DB apply "$tmp/rcswapbad"
check "招商換新版：創辦人用同一則公告確認過的 → 以創辦人的為準，整包不寫" eval \
  '[ "$code" -eq 1 ] && has "第 1 份招商公告的第 1 個場地（創辦人確認或改過這筆招商）"'

# ---- 14. 地址改正（測試用寫入包；走 App「只改錯字（不算重新確認）」的 admin_fix_venue_typo，ADR-0017 補充二十三） ----
DB=vl_sync_address
fresh $DB
ad_row() { # ad_row <列號> <名稱> <經度> <緯度> <地址>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"%s","manager_org":"測試市場管理處","lng":%s,"lat":%s}}' \
    "$1" "$2" "$5" "$3" "$4"
}
ad_item() { # ad_item <名稱> <行政區代碼> <from> <to>
  printf '{"name":"%s","district_code":"%s","from":"%s","to":"%s","basis":"測試：觀光署寫的地址"}' "$1" "$2" "$3" "$4"
}
# 全部在中區（66000010）：子要改；丑創辦人已經改成新的地址（寫「台」）；寅創辦人改成別的地址；卯沒有地址（只改錯字
# 不能從沒有改成有）；辰刪掉；巳搬家到東區（同一包先改位置與區、再用新的區找場地）
mkdir -p "$tmp/adbase" "$tmp/adbad" "$tmp/adgood" "$tmp/admove"
ad_noaddr='{"row_no":5,"raw":{"name":"測試卯市場","venue_kind":"public_market","legal_basis":"public_market","lng":120.68100,"lat":24.14100}}'
cat >"$tmp/adbase/20991001-test-address-base.json" <<JSON
{"format":1,"id":"20991001-test-address-base","label":"測試：地址改正前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(ad_row 2 測試子市場 120.68000 24.14000 臺中市中區甲路1號),$(ad_row 3 測試丑市場 120.68380 24.13940 臺中市中區甲路3號),$(ad_row 4 測試寅市場 120.67882 24.14236 臺中市中區甲路4號),$ad_noaddr,$(ad_row 6 測試辰市場 120.68200 24.14200 臺中市中區甲路6號),$(ad_row 7 測試巳市場 120.68250 24.14050 臺中市中區甲路7號)]}]}
JSON
run $DB apply "$tmp/adbase"
check "地址改正前：6 個場地都寫入、發佈；卯沒有地址" eq \
  "$(val $DB "select count(*) filter (where status = 'published') || '/' || count(*) filter (where address is null) from public.venues")" "6/1"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version, name, manager_org into v from public.venues where name = '測試丑市場';
  perform public.admin_fix_venue_typo(v.id, v.version,
    jsonb_build_object('name', v.name, 'address', '台中市中區乙路3號', 'manager_org', v.manager_org));
  select id, version, name, manager_org into v from public.venues where name = '測試寅市場';
  perform public.admin_fix_venue_typo(v.id, v.version,
    jsonb_build_object('name', v.name, 'address', '臺中市中區丙路4號', 'manager_org', v.manager_org));
  select id, version into v from public.venues where name = '測試辰市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
addrsum() { # 每個場地的名稱、地址、管理單位、區、版本（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(name || coalesce(address, '-') || coalesce(manager_org, '-') || district_code || version
                                  || coalesce(deleted_at::text, ''), ',' order by id))
            from public.venues" || echo "查詢失敗-$RANDOM$RANDOM"
}
address_facts() { # 子除了地址、版本以外的事實（地址改正之後要和之前一樣）
  val "$1" "select name || ':' || coalesce(manager_org, '-') || ':' || source_id || ':' || verification_level || ':'
                   || coalesce(verified_at::text, '-') || ':' || status || ':' || legal_basis || ':' || venue_kind || ':'
                   || district_code || ':' || location_method || ':' || extensions.st_astext(location::extensions.geometry)
            from public.venues where name = '測試子市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
address_facts_before="$(address_facts $DB)"
ad_ver_before="$(val $DB "select version from public.venues where name = '測試子市場'")"

# 第 1 個改得了；第 2 個找不到；第 3 個名稱對、行政區不對（巳還在中區）→ 整包不寫（第 1 個也退回）
cat >"$tmp/adbad/20991002-test-address-bad.json" <<JSON
{"format":1,"id":"20991002-test-address-bad","label":"測試：地址改正有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "addresses":[$(ad_item 測試子市場 66000010 臺中市中區甲路1號 臺中市中區乙路1號),$(ad_item 測試不存在市場 66000010 臺中市中區甲路9號 臺中市中區乙路9號),$(ad_item 測試巳市場 66000020 臺中市中區甲路7號 臺中市東區乙路7號)]}
JSON
before="$(footprint $DB)/$(addrsum $DB)"
run $DB apply "$tmp/adbad"
check "地址改正有問題：結束碼 1" [ "$code" -eq 1 ]
check "地址改正有問題：說得出第幾個與原因類別" has "第 2 個地址改正（找不到場地）、第 3 個地址改正（找不到場地）"
check "地址改正有問題：整包沒有寫入（連改得了的第 1 個也退回）" eq "$(footprint $DB)/$(addrsum $DB)" "$before"

# from 和 to 一樣、多一個欄位、to 有換行：伺服器擋下（bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
for bad in '"from":"臺中市中區甲路1號","to":"台中市中區甲路1號"|from 和 to 一樣' \
           '"from":"臺中市中區甲路1號","to":"臺中市中區乙路1號","note":"x"|欄位不對' \
           '"from":"臺中市中區甲路1號","to":"臺中市中區\n乙路1號"|要是 1–200 字的地址' \
           '"from":"","to":"臺中市中區乙路1號"|要是 1–200 字的地址'; do
  cat >"$tmp/adbad/20991002-test-address-bad.json" <<JSON
{"format":1,"id":"20991002-test-address-bad","label":"測試：地址改正格式不對","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "addresses":[{"name":"測試子市場","district_code":"66000010",${bad%%|*},"basis":"測試"}]}
JSON
  run $DB apply "$tmp/adbad"
  check "地址改正格式不對（${bad%%|*}）：伺服器擋下、結束碼 1" [ "$code" -eq 1 ]
  check "地址改正格式不對（${bad%%|*}）：說原因" has "寫入包格式不對：地址改正的"
  check "地址改正格式不對（${bad%%|*}）：原因對" has "${bad##*|}"
done
check "地址改正格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(addrsum $DB)" "$before"

cat >"$tmp/adgood/20991003-test-address.json" <<JSON
{"format":1,"id":"20991003-test-address","label":"測試：地址改正","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "addresses":[$(ad_item 測試子市場 66000010 臺中市中區甲路1號 臺中市中區乙路1號),$(ad_item 測試丑市場 66000010 臺中市中區甲路3號 臺中市中區乙路3號),$(ad_item 測試寅市場 66000010 臺中市中區甲路4號 臺中市中區乙路4號),$(ad_item 測試卯市場 66000010 臺中市中區甲路5號 臺中市中區乙路5號),$(ad_item 測試辰市場 66000010 臺中市中區甲路6號 臺中市中區乙路6號)]}
JSON
ad_line="- 20991003-test-address：地址改正 1（已經是新的地址、不動 1）（地址被改過或沒有地址、不動 2）（刪除了、不動 1）"
run $DB dry-run "$tmp/adgood"
check "地址改正試跑：結束碼 0" [ "$code" -eq 0 ]
check "地址改正試跑：預告改幾個、不動幾個" has "$ad_line"
check "地址改正試跑：資料庫沒有改動" eq "$(footprint $DB)/$(addrsum $DB)" "$before"
run $DB apply "$tmp/adgood"
check "地址改正：結束碼 0" [ "$code" -eq 0 ]
check "地址改正：報告（不發佈，沒有發佈那一段）" has "$ad_line"
check "地址改正：子改成新的地址；丑（創辦人寫「台」）、寅（創辦人改的）、卯（沒有地址）不動" eq \
  "$(val $DB "select string_agg(name || '=' || coalesce(address, '-'), ',' order by name collate \"C\")
              from public.venues where deleted_at is null and name in ('測試子市場', '測試丑市場', '測試寅市場', '測試卯市場')")" \
  "測試丑市場=台中市中區乙路3號,測試卯市場=-,測試子市場=臺中市中區乙路1號,測試寅市場=臺中市中區丙路4號"
check "地址改正：子只改地址（名稱、管理單位、來源、可信度、確認時間、狀態、分類、類型、區、位置都不動），版本 +1" eq \
  "$(address_facts $DB)/$(val $DB "select version - $ad_ver_before from public.venues where name = '測試子市場'")" "$address_facts_before/1"
check "地址改正：anon 看得到新的地址" eq \
  "$(val $DB "set role anon; select count(*) from public.venues where name = '測試子市場' and address = '臺中市中區乙路1號'")" 1
check "地址改正：稽核紀錄有每一項的結果、原本的地址與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_address', '-'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'addresses' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991003-test-address'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'addresses' -> 'log') as x
           where a.diff ->> 'bundle' = '20991003-test-address' and x ->> 'basis' = '測試：觀光署寫的地址'")" \
  "changed:臺中市中區甲路1號,already:台中市中區乙路3號,kept:臺中市中區丙路4號,kept:-,deleted:-
5"
check "地址改正：公開紀錄不印名稱、地址與依據" eval '! grep -q "測試子市場\|乙路1號\|甲路1號\|觀光署寫的地址" "$tmp/stdout"'
after="$(footprint $DB)/$(addrsum $DB)"
run $DB apply "$tmp/adgood"
check "地址改正再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "地址改正再跑一次：什麼都沒變" eq "$(footprint $DB)/$(addrsum $DB)" "$after"

# 搬家到別區：同一包先用位置確認（from）把巳搬到東區，地址改正再用新的區（東區）找到、改好地址
cat >"$tmp/admove/20991004-test-address-move.json" <<JSON
{"format":1,"id":"20991004-test-address-move","label":"測試：搬家到別區","made_on":"2099-01-01","publish":true,"replace_drafts":[],"files":[],
 "locations":[{"name":"測試巳市場","district_code":"66000020","lng":120.69000,"lat":24.14000,"basis":"測試：搬到新大樓","from":{"lng":120.6825,"lat":24.1405}}],
 "addresses":[$(ad_item 測試巳市場 66000020 臺中市中區甲路7號 臺中市東區乙路7號)]}
JSON
run $DB apply "$tmp/admove"
check "搬家到別區：結束碼 0" [ "$code" -eq 0 ]
check "搬家到別區：報告位置確認與地址改正" has "- 20991004-test-address-move：位置確認 1（改位置 1、位置沒錯 0）；地址改正 1；發佈 0"
check "搬家到別區：巳在東區的新位置、地址是新的、還是公開的" eq \
  "$(val $DB "select district_code || ':' || address || ':' || status || ':'
                     || round(extensions.st_x(location::extensions.geometry)::numeric, 5)
              from public.venues where name = '測試巳市場'")" \
  "66000020:臺中市東區乙路7號:published:120.69000"

# ---- 15. 歇業註記（測試用寫入包；走寫入包專用的 admin_mark_venue_closed，ADR-0017 補充二十六） ----
DB=vl_sync_closed
fresh $DB
cv_row() { # cv_row <列號> <名稱> <經度> <緯度> [多的欄位]
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"night_market","legal_basis":"licensed_night_market","address":"臺中市中區歇業路%s號","manager_org":"測試夜市管理會","lng":%s,"lat":%s%s}}' \
    "$1" "$2" "$1" "$3" "$4" "${5:-}"
}
cv_item() { # cv_item <名稱> <行政區代碼> <來源（JSON）>
  printf '{"name":"%s","district_code":"%s","source":%s,"basis":"測試歇業依據：報導寫三月底結束營業"}' "$1" "$2" "$3"
}
CV_NEWS='{"kind":"news","title":"測試歇業報導","publisher":"測試日報","url":"https://news.example.org/closed/1"}'
CV_SITE='{"kind":"official_site","title":"測試停業公告","publisher":null,"url":"https://www.example.gov.tw/closed"}'
# 全部在中區（66000010）：子要標歇業（有營業時段）；丑也要標（來源是官方網站）；寅創辦人打電話確認過、暫停營業；
# 卯創辦人到現場確認過還在營業；辰創辦人在 App 標成已歇業；巳是估計的位置、還是草稿；午刪掉；未不在這一包（對照）
mkdir -p "$tmp/cvbase" "$tmp/cvbad" "$tmp/cvgood"
cat >"$tmp/cvbase/20991101-test-closed-base.json" <<JSON
{"format":1,"id":"20991101-test-closed-base","label":"測試：歇業註記前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(cv_row 2 測試子歇業夜市 120.68000 24.14000),$(cv_row 3 測試丑歇業夜市 120.68380 24.13940),$(cv_row 4 測試寅歇業夜市 120.67882 24.14236),$(cv_row 5 測試卯歇業夜市 120.68100 24.14100),$(cv_row 6 測試辰歇業夜市 120.68200 24.14200),$(cv_row 7 測試巳歇業夜市 120.68250 24.14050 ',"location_estimated":true,"location_accuracy_m":300'),$(cv_row 8 測試午歇業夜市 120.68050 24.14050),$(cv_row 9 測試未歇業夜市 120.68150 24.14150)]},
  {"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
   "rows":[{"row_no":2,"raw":{"venue_name":"測試子歇業夜市","district_name":"中區","session_type":"night_market","recurrence":{"kind":"weekly","byday":[3,6]},"opens_at":"17:00","closes_at":"23:30"}}]}]}
JSON
run $DB apply "$tmp/cvbase"
check "歇業註記前：8 個場地都寫入，7 個發佈、1 個留在草稿，1 個營業時段" eq \
  "$(val $DB "select count(*) || '/' || count(*) filter (where status = 'published') || '/' || count(*) filter (where status = 'draft')
              from public.venues")/$(val $DB "select count(*) from public.venue_sessions")" "8/7/1/1"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試寅歇業夜市';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'temporarily_closed', 'phone');
  select id, version into v from public.venues where name = '測試卯歇業夜市';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'temporarily_closed', 'phone');
  select id, version into v from public.venues where name = '測試卯歇業夜市';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'published', 'onsite');
  select id, version into v from public.venues where name = '測試辰歇業夜市';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'permanently_closed', 'official_notice', 'https://www.example.gov.tw/notice');
  select id, version into v from public.venues where name = '測試午歇業夜市';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
closedsum() { # 每個場地的整列、每個營業時段的整列（失敗、試跑之後要和之前一樣）
  val "$1" "select md5((select string_agg(v::text, ',' order by v.id) from public.venues v)
                       || (select string_agg(s::text, ',' order by s.id) from public.venue_sessions s))" \
    || echo "查詢失敗-$RANDOM$RANDOM"
}
closed_facts() { # 子除了狀態、資料來源、版本、更新時間以外的整列，加上它的營業時段（標歇業之後要和之前一樣）
  val "$1" "select md5((to_jsonb(v) - 'status' - 'source_id' - 'version' - 'updated_at')::text)
                   || ':' || (select md5(string_agg(s::text, ',' order by s.id)) from public.venue_sessions s where s.venue_id = v.id)
            from public.venues v where v.name = '測試子歇業夜市'" || echo "查詢失敗-$RANDOM$RANDOM"
}
listed() { # 名字裡有「歇業夜市」、anon 還查得到的場地數：找攤位／地圖範圍／搜尋／縣市件數（全部是中區的場地）
  val "$1" "set role anon;
    select (select count(*) from public.find_venues(p_lng => 120.681, p_lat => 24.141, p_radius_km => 20,
                                                    p_include_unknown_legal => true, p_limit => 50))
      || '/' || (select count(*) from public.venues_in_bbox(120.60, 24.10, 120.75, 24.20))
      || '/' || (select count(*) from public.search_venues('歇業夜市'))
      || '/' || (select coalesce(sum(venue_count), 0) from public.v_county_venue_counts)" || echo "查詢失敗-$RANDOM$RANDOM"
}
closed_facts_before="$(closed_facts $DB)"
cv_ver_before="$(val $DB "select version from public.venues where name = '測試子歇業夜市'")"
# 還在營業的：子、丑、卯、未（寅暫停、辰已歇業、巳草稿、午刪掉）
check "歇業註記前：找攤位、地圖、搜尋、縣市件數都列出 4 個營業中的" eq "$(listed $DB)" "4/4/4/4"

# 第 1 個標得了；第 2 個找不到；第 3 個名稱對、行政區不對；第 4 個新聞沒寫是哪一家媒體；第 5 個網址不是 https
# → 整包不寫（連標得了的第 1 個也退回）
cat >"$tmp/cvbad/20991102-test-closed-bad.json" <<JSON
{"format":1,"id":"20991102-test-closed-bad","label":"測試：歇業註記有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closed_venues":[$(cv_item 測試子歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試不存在夜市 66000010 "$CV_NEWS"),$(cv_item 測試丑歇業夜市 66000020 "$CV_NEWS"),$(cv_item 測試丑歇業夜市 66000010 "$(jq -c '.publisher = null' <<<"$CV_NEWS")"),$(cv_item 測試未歇業夜市 66000010 "$(jq -c '.url = "http://news.example.org/closed/1"' <<<"$CV_NEWS")")]}
JSON
before="$(footprint $DB)/$(closedsum $DB)"
run $DB apply "$tmp/cvbad"
check "歇業註記有問題：結束碼 1" [ "$code" -eq 1 ]
check "歇業註記有問題：報告寫不進去幾個" has "- 20991102-test-closed-bad：歇業註記 1（寫不進去 4）"
check "歇業註記有問題：說得出第幾個與原因類別" has \
  "第 2 個歇業註記（找不到場地）、第 3 個歇業註記（找不到場地）、第 4 個歇業註記（資料來源不對）、第 5 個歇業註記（資料來源不對）"
check "歇業註記有問題：整包沒有寫入（連標得了的第 1 個也退回）" eq "$(footprint $DB)/$(closedsum $DB)" "$before"

# 格式不對（伺服器的 vl_check_bundle；bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
cv_invalid() { # cv_invalid <jq 改法> <期望的原因>
  jq --arg id 20991102-test-closed-bad ".id = \$id | .closed_venues = [.closed_venues[0]] | $1" \
    "$tmp/cvbad/20991102-test-closed-bad.json" >"$tmp/cvinvalid.json"
  mkdir -p "$tmp/cvinvalid" && mv "$tmp/cvinvalid.json" "$tmp/cvinvalid/20991102-test-closed-bad.json"
  run $DB apply "$tmp/cvinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "歇業註記超過 100 個：格式不對、說原因" cv_invalid \
  '.closed_venues = [.closed_venues[0] as $v | range(0; 101) | . as $n | $v | .name = "測試第\($n)個"]' "歇業註記要 1–100 個"
check "歇業註記多一個欄位：格式不對、說原因" cv_invalid '.closed_venues[0].note = "x"' "歇業註記的欄位不對"
check "歇業註記沒有來源：格式不對、說原因" cv_invalid 'del(.closed_venues[0].source)' "歇業註記的欄位不對"
check "歇業註記的名稱太長：格式不對、說原因" cv_invalid '.closed_venues[0].name = ("字" * 101)' "歇業註記的場地名稱要 1–100 字"
check "歇業註記的行政區代碼不對：格式不對、說原因" cv_invalid '.closed_venues[0].district_code = "66000"' "歇業註記的行政區代碼要是 8 碼"
check "歇業註記的來源沒有網址：格式不對、說原因" cv_invalid '.closed_venues[0].source.url = null' "歇業註記的資料來源欄位不對（一定要有網址）"
check "歇業註記的來源多一個欄位：格式不對、說原因" cv_invalid '.closed_venues[0].source.license = "x"' "歇業註記的資料來源欄位不對（一定要有網址）"
check "歇業註記沒有依據：格式不對、說原因" cv_invalid '.closed_venues[0].basis = "  "' "歇業註記的依據要 1–200 字"
check "歇業註記同一個場地兩次（名稱只差空白也算）：格式不對、說原因" \
  cv_invalid '.closed_venues += [.closed_venues[0] | .name = "測試子 歇業夜市"]' "歇業註記有重複的場地"
check "歇業註記格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(closedsum $DB)" "$before"

cat >"$tmp/cvgood/20991103-test-closed.json" <<JSON
{"format":1,"id":"20991103-test-closed","label":"測試：歇業註記","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closed_venues":[$(cv_item 測試子歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試丑歇業夜市 66000010 "$CV_SITE"),$(cv_item 測試寅歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試卯歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試辰歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試巳歇業夜市 66000010 "$CV_NEWS"),$(cv_item 測試午歇業夜市 66000010 "$CV_NEWS")]}
JSON
cv_line="- 20991103-test-closed：歇業註記 2（已經是這個狀態、不動 1）（有人查證過、不動 2）（還是草稿、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/cvgood"
check "歇業註記試跑：結束碼 0" [ "$code" -eq 0 ]
check "歇業註記試跑：預告標幾個、不動幾個" has "$cv_line"
check "歇業註記試跑：總數是試跑後的樣子（暫停或歇業：寅、辰＋子、丑）" has "公開 2、草稿 1（位置要確認 1）、暫停或歇業 4"
check "歇業註記試跑：資料庫沒有改動" eq "$(footprint $DB)/$(closedsum $DB)" "$before"
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB apply "$tmp/cvgood"
check "歇業註記：結束碼 0" [ "$code" -eq 0 ]
check "歇業註記：報告（不發佈，沒有發佈那一段）" has "$cv_line"
check "歇業註記：每個場地的狀態與可信度（寅、卯、辰有人查證過的都不動）" eq \
  "$(val $DB "select string_agg(substr(name, 3, 1) || ':' || status || ':' || verification_level || ':' || (verified_at is not null)::text, ','
                                order by array_position(array['子','丑','寅','卯','辰','巳','午','未'], substr(name, 3, 1)))
              from public.venues")" \
  "子:permanently_closed:unverified:false,丑:permanently_closed:unverified:false,寅:temporarily_closed:staff_verified:true,卯:published:staff_verified:true,辰:permanently_closed:official_confirmed:true,巳:draft:unverified:false,午:published:unverified:false,未:published:unverified:false"
check "歇業註記：子只改狀態、資料來源、版本 +1（名稱、地址、位置、分類、可信度與營業時段都不動）" eq \
  "$(closed_facts $DB)/$(val $DB "select version - $cv_ver_before from public.venues where name = '測試子歇業夜市'")" "$closed_facts_before/1"
check "歇業註記：各一筆資料來源，只引用事實（沒有授權標示、不能原樣轉載），內容照寫入包" eq \
  "$(val $DB "select string_agg(substr(v.name, 3, 1) || ':' || s.kind || ':' || s.title || ':' || coalesce(s.publisher, '-') || ':' || s.url || ':'
                                || s.license || ':' || s.may_redistribute || ':' || coalesce(s.attribution_text, '-'), ',' order by s.kind)
              from public.venues v join public.data_sources s on s.id = v.source_id
              where v.name in ('測試子歇業夜市', '測試丑歇業夜市')")/$(($(val $DB "select count(*) from public.data_sources") - sources_before))" \
  "丑:official_site:測試停業公告:-:https://www.example.gov.tw/closed:fact_only:false:-,子:news:測試歇業報導:測試日報:https://news.example.org/closed/1:fact_only:false:-/2"
check "歇業註記：找攤位、地圖、搜尋、縣市件數不再列（剩卯、未）" eq "$(listed $DB)" "2/2/2/2"
check "歇業註記：anon 用連結還打得開，看得到已歇業與營業時段" eq \
  "$(val $DB "set role anon; select status || ':' || (select count(id) from public.venue_sessions s where s.venue_id = v.id)
              from public.v_venue_cards v where v.name = '測試子歇業夜市'")" "permanently_closed:1"
check "歇業註記：稽核紀錄有每一項的結果、原本的狀態、原本的來源；標好的有新的來源代碼" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_status', '-') || ':'
                                || (x ->> 'previous_source_id' is not null)::text || ':' || (x ->> 'source_id' is not null)::text, ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991103-test-closed'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') as x
           where a.diff ->> 'bundle' = '20991103-test-closed' and x ->> 'basis' = '測試歇業依據：報導寫三月底結束營業'
             and x -> 'source' ->> 'url' like 'https://%'")" \
  "closed:published:true:true,closed:published:true:true,confirmed:temporarily_closed:true:false,confirmed:published:true:false,already:permanently_closed:true:false,draft:draft:true:false,deleted:-:false:false
7"
check "歇業註記：公開紀錄不印名稱、報導標題、媒體、網址與依據" \
  eval '! grep -q "歇業夜市\|測試歇業報導\|測試停業公告\|測試日報\|example.org\|example.gov.tw\|測試歇業依據" "$tmp/stdout"'
after="$(footprint $DB)/$(closedsum $DB)"
run $DB apply "$tmp/cvgood"
check "歇業註記再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "歇業註記再跑一次：什麼都沒變" eq "$(footprint $DB)/$(closedsum $DB)" "$after"
# 標錯了：創辦人在 App「下架」畫面按「恢復營業」改得回來，又列得出來
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試子歇業夜市';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'published', 'phone');
end \$\$;"
check "歇業註記標錯了：App「恢復營業」改得回來、又列得出來" eq "$(listed $DB)" "3/3/3/3"

# ---- 15b. 歇業註記的 to：暫停營業、恢復營業（走寫入包專用的 admin_mark_venue_paused，ADR-0017 補充四十二） ----
DB=vl_sync_paused
fresh $DB
pv_row() { # pv_row <列號> <名稱> <經度> <緯度> [多的欄位]
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區重建路%s號","lng":%s,"lat":%s%s}}' \
    "$1" "$2" "$1" "$3" "$4" "${5:-}"
}
pv_item() { # pv_item <名稱> <to；- 是不寫（已歇業）> <來源（JSON）>
  jq -c -n --arg n "$1" --arg to "$2" --argjson s "$3" \
    '{name: $n, district_code: "66000010"} + (if $to == "-" then {} else {to: $to} end) + {source: $s, basis: "測試重建依據：報導寫動工拆除"}'
}
PV_NEWS='{"kind":"news","title":"測試重建報導","publisher":"測試日報","url":"https://news.example.org/rebuild/1"}'
PV_SITE='{"kind":"official_site","title":"測試重新開幕公告","publisher":null,"url":"https://www.example.gov.tw/reopen"}'
# 全部在中區：子營業中（有營業時段）→ 暫停；丑之前的寫入包標過已歇業 → 改成暫停；寅創辦人在 App 標暫停 → 寫入包不能恢復；
# 卯創辦人到現場確認過在營業 → 寫入包不能暫停；辰估計的位置、還是草稿；巳刪掉；午之前的寫入包標過暫停；未不在第一包（對照）
mkdir -p "$tmp/pvbase" "$tmp/pvbad" "$tmp/pvgood" "$tmp/pvback"
cat >"$tmp/pvbase/20991301-test-paused-base.json" <<JSON
{"format":1,"id":"20991301-test-paused-base","label":"測試：暫停前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(pv_row 2 測試子重建市場 120.68000 24.14000),$(pv_row 3 測試丑重建市場 120.68380 24.13940),$(pv_row 4 測試寅重建市場 120.67882 24.14236),$(pv_row 5 測試卯重建市場 120.68100 24.14100),$(pv_row 6 測試辰重建市場 120.68250 24.14050 ',"location_estimated":true,"location_accuracy_m":300'),$(pv_row 7 測試巳重建市場 120.68050 24.14050),$(pv_row 8 測試午重建市場 120.68200 24.14200),$(pv_row 9 測試未重建市場 120.68150 24.14150)]},
  {"entity_type":"venue_sessions","file_name":"測試資料集.csv","source":$src,
   "rows":[{"row_no":2,"raw":{"venue_name":"測試子重建市場","district_name":"中區","session_type":"morning_market","recurrence":{"kind":"daily","except_byday":[1]},"opens_at":"06:00","closes_at":"12:00"}}]}]}
JSON
cat >"$tmp/pvbase/20991302-test-paused-first.json" <<JSON
{"format":1,"id":"20991302-test-paused-first","label":"測試：先標過的","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closed_venues":[$(pv_item 測試丑重建市場 - "$PV_NEWS"),$(pv_item 測試午重建市場 temporarily_closed "$PV_NEWS")]}
JSON
run $DB apply "$tmp/pvbase"
check "暫停前：同一段可以一個歇業、一個暫停" has "- 20991302-test-paused-first：歇業註記 1、暫停營業 1"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試寅重建市場';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'temporarily_closed', 'phone');
  select id, version into v from public.venues where name = '測試卯重建市場';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'temporarily_closed', 'phone');
  select id, version into v from public.venues where name = '測試卯重建市場';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'published', 'onsite');
  select id, version into v from public.venues where name = '測試巳重建市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
pv_states() { # 每個場地的狀態與可信度
  val $DB "select string_agg(substr(name, 3, 1) || ':' || status || ':' || verification_level || ':' || (verified_at is not null)::text, ','
                             order by array_position(array['子','丑','寅','卯','辰','巳','午','未'], substr(name, 3, 1)))
           from public.venues"
}
pv_listed() { # 名字裡有「重建市場」、anon 還查得到的場地數：找攤位／地圖範圍／搜尋／縣市件數
  val $DB "set role anon;
    select (select count(*) from public.find_venues(p_lng => 120.681, p_lat => 24.141, p_radius_km => 20,
                                                    p_include_unknown_legal => true, p_limit => 50))
      || '/' || (select count(*) from public.venues_in_bbox(120.60, 24.10, 120.75, 24.20))
      || '/' || (select count(*) from public.search_venues('重建市場'))
      || '/' || (select coalesce(sum(venue_count), 0) from public.v_county_venue_counts)" || echo "查詢失敗-$RANDOM$RANDOM"
}
pv_facts() { # 子除了狀態、資料來源、簡介、版本、更新時間以外的整列，加上它的營業時段
  val $DB "select md5((to_jsonb(v) - 'status' - 'source_id' - 'description' - 'version' - 'updated_at')::text)
                  || ':' || (select md5(string_agg(s::text, ',' order by s.id)) from public.venue_sessions s where s.venue_id = v.id)
           from public.venues v where v.name = '測試子重建市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
pv_facts_before="$(pv_facts)"
check "暫停前：還在營業的 3 個（子、卯、未）找攤位、地圖、搜尋、縣市件數都列得出來" eq "$(pv_listed)" "3/3/3/3"

# 有問題的：第 1 個標得了；第 2 個新聞沒寫媒體；第 3 個找不到 → 整包不寫
cat >"$tmp/pvbad/20991303-test-paused-bad.json" <<JSON
{"format":1,"id":"20991303-test-paused-bad","label":"測試：暫停有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closed_venues":[$(pv_item 測試子重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試未重建市場 temporarily_closed "$(jq -c '.publisher = null' <<<"$PV_NEWS")"),$(pv_item 測試不存在市場 published "$PV_SITE")]}
JSON
before="$(footprint $DB)/$(closedsum $DB)"
run $DB apply "$tmp/pvbad"
check "暫停營業有問題：結束碼 1" [ "$code" -eq 1 ]
check "暫停營業有問題：標得了的寫幾個、寫不進去幾個" has "- 20991303-test-paused-bad：暫停營業 1（寫不進去 2）"
check "暫停營業有問題：說得出第幾個與原因類別" has "第 2 個歇業註記（資料來源不對）、第 3 個歇業註記（找不到場地）"
check "暫停營業有問題：整包沒有寫入（連標得了的第 1 個也退回）" eq "$(footprint $DB)/$(closedsum $DB)" "$before"
for bad_to in '"permanently_closed"' '"draft"' 'null' 'true'; do
  jq --argjson to "$bad_to" '.closed_venues = [.closed_venues[0] | .to = $to]' "$tmp/pvbad/20991303-test-paused-bad.json" >"$tmp/pvinvalid.json"
  mkdir -p "$tmp/pvinvalid" && mv "$tmp/pvinvalid.json" "$tmp/pvinvalid/20991303-test-paused-bad.json"
  run $DB apply "$tmp/pvinvalid"
  check "歇業註記的 to 是 $bad_to：格式不對、說原因" has \
    "寫入包格式不對：歇業註記的 to 只能是 temporarily_closed（暫停營業）或 published（恢復營業），已歇業不用寫"
done
check "歇業註記的 to 不對：什麼都沒寫入" eq "$(footprint $DB)/$(closedsum $DB)" "$before"

cat >"$tmp/pvgood/20991304-test-paused.json" <<JSON
{"format":1,"id":"20991304-test-paused","label":"測試：暫停營業","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "descriptions":[{"name":"測試子重建市場","district_code":"66000010","from":null,"to":"市場 2099 年 1 月拆除重建，預計 2100 年完工。","url":"https://news.example.org/rebuild/1","basis":"測試簡介依據"}],
 "closed_venues":[$(pv_item 測試子重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試丑重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試寅重建市場 published "$PV_SITE"),$(pv_item 測試卯重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試辰重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試巳重建市場 temporarily_closed "$PV_NEWS"),$(pv_item 測試午重建市場 temporarily_closed "$PV_NEWS")]}
JSON
pv_line="- 20991304-test-paused：簡介更新 1；暫停營業 2（已經是這個狀態、不動 1）（有人查證過、不動 2）（還是草稿、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/pvgood"
check "暫停營業試跑：預告標幾個、不動幾個" has "$pv_line"
check "暫停營業試跑：資料庫沒有改動" eq "$(footprint $DB)/$(closedsum $DB)" "$before"
run $DB apply "$tmp/pvgood"
check "暫停營業：結束碼 0、報告和試跑一樣" bash -c "[ $code -eq 0 ] && grep -qF -- '$pv_line' '$tmp/stdout'"
check "暫停營業：總數（公開：卯、未；草稿：辰；暫停或歇業：子、丑、寅、午）" has "公開 2、草稿 1（位置要確認 1）、暫停或歇業 4"
check "暫停營業：每個場地的狀態與可信度（寅、卯有人查證過的都不動；丑從已歇業改成暫停）" eq "$(pv_states)" \
  "子:temporarily_closed:unverified:false,丑:temporarily_closed:unverified:false,寅:temporarily_closed:staff_verified:true,卯:published:staff_verified:true,辰:draft:unverified:false,巳:published:unverified:false,午:temporarily_closed:unverified:false,未:published:unverified:false"
check "暫停營業：子的名稱、地址、位置、分類、可信度與營業時段都不動" eq "$(pv_facts)" "$pv_facts_before"
check "暫停營業：找攤位、地圖、搜尋、縣市件數不再列（剩卯、未）" eq "$(pv_listed)" "2/2/2/2"
check "暫停營業：anon 用連結打得開，看得到暫停營業、現況說明與依據" eq \
  "$(val $DB "set role anon; select (d -> 'venue' ->> 'status') || '|' || (d -> 'venue' ->> 'description') || '|' || (d -> 'source' ->> 'title')
                                    || '|' || (d -> 'source' ->> 'kind')
              from (select public.get_venue_detail((select id::text from public.venues where name = '測試子重建市場')) as d) t")" \
  "temporarily_closed|市場 2099 年 1 月拆除重建，預計 2100 年完工。|測試重建報導|news"
check "暫停營業：稽核紀錄有要改成的狀態、原本的狀態與結果" eq \
  "$(val $DB "select string_agg((x ->> 'to') || ':' || coalesce(x ->> 'previous_status', '-') || ':' || (x ->> 'result') || ':'
                                || (x ->> 'source_id' is not null)::text, ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'closed_venues' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991304-test-paused'")" \
  "temporarily_closed:published:paused:true,temporarily_closed:permanently_closed:paused:true,published:temporarily_closed:confirmed:false,temporarily_closed:published:confirmed:false,temporarily_closed:draft:draft:false,temporarily_closed:-:deleted:false,temporarily_closed:temporarily_closed:already:false"
check "暫停營業：公開紀錄不印名稱、簡介、報導標題、媒體、網址與依據" \
  eval '! grep -q "重建市場\|拆除重建\|測試重建報導\|測試重新開幕\|測試日報\|example.org\|example.gov.tw\|測試重建依據" "$tmp/stdout"'

# 蓋好了：子恢復營業；午不蓋了 → 已歇業；未本來就在營業 → 不動
cat >"$tmp/pvback/20991305-test-resumed.json" <<JSON
{"format":1,"id":"20991305-test-resumed","label":"測試：恢復營業","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closed_venues":[$(pv_item 測試子重建市場 published "$PV_SITE"),$(pv_item 測試午重建市場 - "$PV_NEWS"),$(pv_item 測試未重建市場 published "$PV_SITE")]}
JSON
run $DB apply "$tmp/pvback"
check "恢復營業：報告（歇業、恢復營業分開寫）" has "- 20991305-test-resumed：歇業註記 1、恢復營業 1（已經是這個狀態、不動 1）"
check "恢復營業：子又在營業、還是待驗證；午改成已歇業；未不動" eq \
  "$(val $DB "select string_agg(substr(name, 3, 1) || ':' || status || ':' || verification_level || ':' || (verified_at is not null)::text, ',' order by name)
              from public.venues where name in ('測試子重建市場', '測試午重建市場', '測試未重建市場')")" \
  "午:permanently_closed:unverified:false,子:published:unverified:false,未:published:unverified:false"
check "恢復營業：找攤位、地圖、搜尋、縣市件數又列得出來（子、卯、未）" eq "$(pv_listed)" "3/3/3/3"
check "恢復營業：場地的出處換成說它又開了的那一筆" eq \
  "$(val $DB "select s.kind || ':' || s.title || ':' || s.license from public.venues v join public.data_sources s on s.id = v.source_id
              where v.name = '測試子重建市場'")" "official_site:測試重新開幕公告:fact_only"
after="$(footprint $DB)/$(closedsum $DB)"
run $DB apply "$tmp/pvback"
check "恢復營業再跑一次：說之前已經寫入過、什麼都沒變" bash -c "grep -q '之前已經寫入過，這次略過' '$tmp/stdout' && [ '$(footprint $DB)/$(closedsum $DB)' = '$after' ]"

# ---- 16. 管理單位與電話（測試用寫入包；走寫入包專用的 admin_fill_venue_contact，ADR-0017 補充二十九） ----
DB=vl_sync_contact
fresh $DB
ct_row() { # ct_row <列號> <名稱> <經度> <緯度> [多的欄位]
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區電話路%s號","lng":%s,"lat":%s%s}}' \
    "$1" "$2" "$1" "$3" "$4" "${5:-}"
}
ct_item() { # ct_item <名稱> <行政區代碼> <管理單位> <電話；- 是沒有>
  jq -c -n --arg n "$1" --arg d "$2" --arg o "$3" --arg p "$4" \
    '{name: $n, district_code: $d, manager_org: $o, contact_phone: (if $p == "-" then null else $p end),
      url: "https://data.example.org/phones", basis: "測試電話依據：總機名單第 3 列"}'
}
# 全部在中區（66000010）：子兩個都空白；丑只有電話（和要補的一樣）；寅只有管理單位（寫法只差臺／台）；卯已經有不同的電話；
# 辰創辦人打電話確認過；巳估計的位置、還是草稿；午刪掉；未兩個都已經有了；申創辦人標成已歇業；酉不在這一包（對照）
mkdir -p "$tmp/ctbase" "$tmp/ctbad" "$tmp/ctgood" "$tmp/ctsame"
cat >"$tmp/ctbase/20991201-test-contact-base.json" <<JSON
{"format":1,"id":"20991201-test-contact-base","label":"測試：補電話前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(ct_row 2 測試子電話市場 120.68000 24.14000),$(ct_row 3 測試丑電話市場 120.68380 24.13940 ',"contact_phone":"04-2222-1111"'),$(ct_row 4 測試寅電話市場 120.67882 24.14236 ',"manager_org":"台中市測試公所"'),$(ct_row 5 測試卯電話市場 120.68100 24.14100 ',"contact_phone":"04-2222-9999"'),$(ct_row 6 測試辰電話市場 120.68200 24.14200),$(ct_row 7 測試巳電話市場 120.68250 24.14050 ',"location_estimated":true,"location_accuracy_m":300'),$(ct_row 8 測試午電話市場 120.68050 24.14050),$(ct_row 9 測試未電話市場 120.68150 24.14150 ',"manager_org":"臺中市測試公所","contact_phone":"04-2222-1111"'),$(ct_row 10 測試申電話市場 120.67950 24.14080),$(ct_row 11 測試酉電話市場 120.68120 24.13980)]}]}
JSON
run $DB apply "$tmp/ctbase"
check "補電話前：10 個場地都寫入，9 個發佈、1 個留在草稿" eq \
  "$(val $DB "select count(*) || '/' || count(*) filter (where status = 'published') || '/' || count(*) filter (where status = 'draft')
              from public.venues")" "10/9/1"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試辰電話市場';
  perform public.admin_set_venue_operating_status(v.id, v.version, 'temporarily_closed', 'phone');
  select id, version into v from public.venues where name = '測試午電話市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
  select id, version into v from public.venues where name = '測試申電話市場';
  perform public.admin_mark_venue_closed(v.id, v.version,
    '{\"kind\":\"news\",\"title\":\"測試歇業報導\",\"publisher\":\"測試日報\",\"url\":\"https://news.example.org/closed/9\"}');
end \$\$;"
venuesum() { # 每個場地的整列（失敗、試跑之後要和之前一樣）
  val "$1" "select md5(string_agg(v::text, ',' order by v.id)) from public.venues v" || echo "查詢失敗-$RANDOM$RANDOM"
}
contact_facts() { # 除了管理單位、電話、版本、更新時間以外的整列（補了之後要和之前一樣）
  val "$1" "select md5(string_agg((to_jsonb(v) - 'manager_org' - 'contact_phone' - 'version' - 'updated_at')::text, ',' order by v.id))
            from public.venues v" || echo "查詢失敗-$RANDOM$RANDOM"
}
versions() { # 每個場地的版本號
  val "$1" "select string_agg(substr(name, 3, 1) || version, ','
                              order by array_position(array['子','丑','寅','卯','辰','巳','午','未','申','酉'], substr(name, 3, 1)))
            from public.venues"
}

# 第 1 個補得了；第 2 個找不到；第 3 個名稱對、行政區不對；第 4 個手機；第 5 個看不懂 → 整包不寫（連補得了的第 1 個也退回）
cat >"$tmp/ctbad/20991202-test-contact-bad.json" <<JSON
{"format":1,"id":"20991202-test-contact-bad","label":"測試：補電話有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "contacts":[$(ct_item 測試子電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試不存在市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試丑電話市場 66000020 臺中市測試公所 04-2222-1111),$(ct_item 測試寅電話市場 66000010 臺中市測試公所 0912-345-678),$(ct_item 測試酉電話市場 66000010 臺中市測試公所 請洽管理室)]}
JSON
before="$(footprint $DB)/$(venuesum $DB)"
run $DB apply "$tmp/ctbad"
check "補電話有問題：結束碼 1" [ "$code" -eq 1 ]
check "補電話有問題：報告寫不進去幾個" has "- 20991202-test-contact-bad：補管理單位與電話 1 個場地（有補電話 1）（寫不進去 4）"
check "補電話有問題：說得出第幾個與原因類別" has \
  "第 2 個管理單位與電話（找不到場地）、第 3 個管理單位與電話（找不到場地）、第 4 個管理單位與電話（管理單位或電話不對）、第 5 個管理單位與電話（管理單位或電話不對）"
check "補電話有問題：整包沒有寫入（連補得了的第 1 個也退回）" eq "$(footprint $DB)/$(venuesum $DB)" "$before"

# 格式不對（伺服器的 vl_check_bundle；bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
ct_invalid() { # ct_invalid <jq 改法> <期望的原因>
  jq --arg id 20991202-test-contact-bad ".id = \$id | .contacts = [.contacts[0]] | $1" \
    "$tmp/ctbad/20991202-test-contact-bad.json" >"$tmp/ctinvalid.json"
  mkdir -p "$tmp/ctinvalid" && mv "$tmp/ctinvalid.json" "$tmp/ctinvalid/20991202-test-contact-bad.json"
  run $DB apply "$tmp/ctinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "補電話超過 200 個：格式不對、說原因" ct_invalid \
  '.contacts = [.contacts[0] as $v | range(0; 201) | . as $n | $v | .name = "測試第\($n)個"]' "管理單位與電話要 1–200 個"
check "補電話多一個欄位：格式不對、說原因" ct_invalid '.contacts[0].website_url = "x"' "管理單位與電話的欄位不對"
check "補電話沒有管理單位的欄位：格式不對、說原因" ct_invalid 'del(.contacts[0].manager_org)' "管理單位與電話的欄位不對"
check "補電話的名稱太長：格式不對、說原因" ct_invalid '.contacts[0].name = ("字" * 101)' "管理單位與電話的場地名稱要 1–100 字"
check "補電話的行政區代碼不對：格式不對、說原因" ct_invalid '.contacts[0].district_code = "66000"' "管理單位與電話的行政區代碼要是 8 碼"
check "補電話的管理單位是 null：格式不對、說原因" ct_invalid '.contacts[0].manager_org = null' "管理單位要是文字、電話要是文字或 null"
check "補電話的電話是數字：格式不對、說原因" ct_invalid '.contacts[0].contact_phone = 422221111' "管理單位要是文字、電話要是文字或 null"
check "補電話沒有出處網址：格式不對、說原因" ct_invalid '.contacts[0].url = null' "管理單位與電話的出處要有 https:// 開頭的網址"
check "補電話的出處是 http：格式不對、說原因" ct_invalid '.contacts[0].url = "http://data.example.org/phones"' "管理單位與電話的出處要有 https:// 開頭的網址"
check "補電話沒有依據：格式不對、說原因" ct_invalid '.contacts[0].basis = "  "' "管理單位與電話的依據要 1–200 字"
check "補電話同一個場地兩次（名稱只差空白也算）：格式不對、說原因" \
  ct_invalid '.contacts += [.contacts[0] | .name = "測試子 電話市場"]' "管理單位與電話有重複的場地"
check "補電話格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(venuesum $DB)" "$before"

cat >"$tmp/ctgood/20991203-test-contact.json" <<JSON
{"format":1,"id":"20991203-test-contact","label":"測試：補電話","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "contacts":[$(ct_item 測試子電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試丑電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試寅電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試卯電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試辰電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試巳電話市場 66000010 臺中市測試公所 -),$(ct_item 測試午電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試未電話市場 66000010 臺中市測試公所 04-2222-1111),$(ct_item 測試申電話市場 66000010 臺中市測試公所 04-2222-1111)]}
JSON
ct_line="- 20991203-test-contact：補管理單位與電話 4 個場地（有補電話 2）（已經有了、不動 1）（有人查證過、已歇業或已經有不同的、不動 3）（刪除了、不動 1）"
facts_before="$(contact_facts $DB)"
versions_before="$(versions $DB)"
run $DB dry-run "$tmp/ctgood"
check "補電話試跑：結束碼 0" [ "$code" -eq 0 ]
check "補電話試跑：預告補幾個、不動幾個" has "$ct_line"
check "補電話試跑：資料庫沒有改動" eq "$(footprint $DB)/$(venuesum $DB)" "$before"
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB apply "$tmp/ctgood"
check "補電話：結束碼 0" [ "$code" -eq 0 ]
check "補電話：報告（不發佈，沒有發佈那一段）" has "$ct_line"
check "補電話：每個場地的管理單位與電話（已經有的字不改；不同的、有人查證過的、刪掉的、已歇業的不動）" eq \
  "$(val $DB "select string_agg(substr(name, 3, 1) || ':' || coalesce(manager_org, '-') || ':' || coalesce(contact_phone, '-'), ','
                                order by array_position(array['子','丑','寅','卯','辰','巳','午','未','申','酉'], substr(name, 3, 1)))
              from public.venues")" \
  "子:臺中市測試公所:04-2222-1111,丑:臺中市測試公所:04-2222-1111,寅:台中市測試公所:04-2222-1111,卯:-:04-2222-9999,辰:-:-,巳:臺中市測試公所:-,午:-:-,未:臺中市測試公所:04-2222-1111,申:-:-,酉:-:-"
check "補電話：其他欄位都不動（可信度、確認時間、來源、狀態、名稱、位置…），也不建資料來源" eq \
  "$(contact_facts $DB)/$(val $DB "select count(*) from public.data_sources")" "$facts_before/$sources_before"
check "補電話：只有補了的 4 個場地版本 +1" eq "$(versions $DB)" \
  "$(awk -v RS=, -v ORS=, '{c = substr($0, 1, length($0) - 1); n = substr($0, length($0))
       print c (c ~ /^(子|丑|寅|巳)$/ ? n + 1 : n)}' <<<"$(printf '%s' "$versions_before")" | tr -d '\n' | sed 's/,$//')"
check "補電話：anon 看得到公開場地的電話與管理單位" eq \
  "$(val $DB "set role anon; select manager_org || ':' || contact_phone from public.v_venue_cards where name = '測試子電話市場'")" \
  "臺中市測試公所:04-2222-1111"
check "補電話：稽核紀錄有每一項的結果、原本的電話、補了哪些、出處與依據" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_contact_phone', '-') || ':'
                                || coalesce(x ->> 'filled', '-'), ' ' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'contacts' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991203-test-contact'")
$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'contacts' -> 'log') as x
           where a.diff ->> 'bundle' = '20991203-test-contact' and x ->> 'basis' = '測試電話依據：總機名單第 3 列'
             and x ->> 'url' = 'https://data.example.org/phones'")" \
  'filled:-:["manager_org", "contact_phone"] filled:04-2222-1111:["manager_org"] filled:-:["contact_phone"] kept:04-2222-9999:- kept:-:- filled:-:["manager_org"] deleted:-:- already:04-2222-1111:- kept:-:-
9'
check "補電話：公開紀錄不印名稱、管理單位、電話、網址與依據" \
  eval '! grep -q "電話市場\|測試公所\|2222-1111\|example.org\|測試電話依據" "$tmp/stdout"'
after="$(footprint $DB)/$(venuesum $DB)"
run $DB apply "$tmp/ctgood"
check "補電話再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "補電話再跑一次：什麼都沒變" eq "$(footprint $DB)/$(venuesum $DB)" "$after"

# 同一包先匯入場地、再補它的電話（寫入順序：檔案 → 管理單位與電話）
cat >"$tmp/ctsame/20991204-test-contact-same.json" <<JSON
{"format":1,"id":"20991204-test-contact-same","label":"測試：同一包新建場地並補電話","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,"rows":[$(ct_row 2 測試戌電話市場 120.68060 24.14200)]}],
 "contacts":[$(ct_item 測試戌電話市場 66000010 臺中市測試公所 04-2222-1111)]}
JSON
run $DB apply "$tmp/ctsame"
check "同一包新建場地並補電話：寫入成功" has "- 20991204-test-contact-same：場地新增 1；補管理單位與電話 1 個場地（有補電話 1）；發佈 1"
check "同一包新建場地並補電話：場地有管理單位與電話" eq \
  "$(val $DB "select manager_org || ':' || contact_phone || ':' || status from public.venues where name = '測試戌電話市場'")" \
  "臺中市測試公所:04-2222-1111:published"

# ---- 16b. 改正寫錯的電話（同一個資料庫；走寫入包專用的 admin_correct_venue_phone，ADR-0017 補充三十四） ----
# 04-2222-1111 當成寫錯的那一支。子、丑（電話是 CSV 帶進來的）、寅是寫入包寫的、之後沒人動過 → 改得了；未：有人改掉又改回來
# （現在的字一樣，但最後一次不是寫入包寫的）；卯沒有管理單位；辰有人查證過；巳沒有電話；午刪掉；申已歇業；戌現在的不是那一支
ct_fix() { # ct_fix <名稱> <寫錯的電話> <正確的電話> [管理單位]
  ct_item "$1" 66000010 "${4:-臺中市測試公所}" "$3" | jq -c --arg f "$2" '. + {from_phone: $f}'
}
q -d $DB -c "update public.venues set contact_phone = '04-2222-7777' where name = '測試未電話市場'" \
  -c "update public.venues set contact_phone = '04-2222-1111' where name = '測試未電話市場'" >/dev/null
mkdir -p "$tmp/ctfix" "$tmp/ctfixbad" "$tmp/ctfixagain"
cat >"$tmp/ctfix/20991205-test-contact-fix.json" <<JSON
{"format":1,"id":"20991205-test-contact-fix","label":"測試：改正寫錯的電話","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "contacts":[$(ct_fix 測試子電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試丑電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試寅電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試卯電話市場 04-2222-9999 04-2222-3333),$(ct_fix 測試辰電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試巳電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試午電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試未電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試申電話市場 04-2222-1111 04-2222-3333),$(ct_item 測試酉電話市場 66000010 臺中市測試公所 04-2222-3333),$(ct_fix 測試戌電話市場 04-2222-9999 04-2222-3333)]}
JSON
# 第 1 個改得了；第 2 個找不到；第 3 個正確的電話是手機 → 整包不寫
cat >"$tmp/ctfixbad/20991205-test-contact-fix.json" <<JSON
{"format":1,"id":"20991205-test-contact-fix","label":"測試：改正電話有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "contacts":[$(ct_fix 測試子電話市場 04-2222-1111 04-2222-3333),$(ct_fix 測試不存在市場 04-2222-1111 04-2222-3333),$(ct_fix 測試丑電話市場 04-2222-1111 0912-345-678)]}
JSON
before="$(footprint $DB)/$(venuesum $DB)"
run $DB apply "$tmp/ctfixbad"
check "改正電話有問題：結束碼 1" [ "$code" -eq 1 ]
check "改正電話有問題：說得出第幾個與原因類別" has "第 2 個管理單位與電話（找不到場地）、第 3 個管理單位與電話（管理單位或電話不對）"
check "改正電話有問題：整包沒有寫入（連改得了的第 1 個也退回）" eq "$(footprint $DB)/$(venuesum $DB)" "$before"
cf_invalid() { # cf_invalid <jq 改法>：改正電話的格式不對
  jq ".contacts = [.contacts[0]] | $1" "$tmp/ctfix/20991205-test-contact-fix.json" >"$tmp/cfinvalid.json"
  mkdir -p "$tmp/cfinvalid" && mv "$tmp/cfinvalid.json" "$tmp/cfinvalid/20991205-test-contact-fix.json"
  run $DB apply "$tmp/cfinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：改正電話要寫原本寫錯的那一支（統一寫法）和正確的電話，兩支不能一樣"
}
check "改正電話：原本的不是文字，格式不對" cf_invalid '.contacts[0].from_phone = null'
check "改正電話：原本的不是統一寫法，格式不對" cf_invalid '.contacts[0].from_phone = "(04)2222-1111"'
check "改正電話：沒有正確的電話，格式不對" cf_invalid '.contacts[0].contact_phone = null'
check "改正電話：兩支一樣，格式不對" cf_invalid '.contacts[0].contact_phone = .contacts[0].from_phone'
check "改正電話格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(venuesum $DB)" "$before"

cf_line="- 20991205-test-contact-fix：補管理單位與電話 1 個場地（有補電話 1）、改正寫錯的電話 3（有人查證過、已歇業或已經有不同的、不動 6）（刪除了、不動 1）"
facts_before="$(contact_facts $DB)"
versions_before="$(versions $DB)"
run $DB dry-run "$tmp/ctfix"
check "改正電話試跑：結束碼 0" [ "$code" -eq 0 ]
check "改正電話試跑：預告改幾個、不動幾個" has "$cf_line"
check "改正電話試跑：資料庫沒有改動" eq "$(footprint $DB)/$(venuesum $DB)" "$before"
run $DB apply "$tmp/ctfix"
check "改正電話：結束碼 0" [ "$code" -eq 0 ]
check "改正電話：報告改幾個、不動幾個" has "$cf_line"
check "改正電話：只有寫入包自己寫的、沒人動過的換成正確的（有人改過又改回來的不動），空白的照補" eq \
  "$(val $DB "select string_agg(substr(name, 3, 1) || ':' || coalesce(contact_phone, '-'), ','
                                order by array_position(array['子','丑','寅','卯','辰','巳','午','未','申','酉','戌'], substr(name, 3, 1)))
              from public.venues")" \
  "子:04-2222-3333,丑:04-2222-3333,寅:04-2222-3333,卯:04-2222-9999,辰:-,巳:-,午:-,未:04-2222-1111,申:-,酉:04-2222-3333,戌:04-2222-1111"
check "改正電話：其他欄位都不動（可信度、確認時間、來源、狀態、名稱、位置…）" eq "$(contact_facts $DB)" "$facts_before"
check "改正電話：只有改了的 3 個和補了的 1 個版本 +1" eq "$(versions $DB)" \
  "$(awk -v RS=, -v ORS=, '{c = substr($0, 1, length($0) - 1); n = substr($0, length($0))
       print c (c ~ /^(子|丑|寅|酉)$/ ? n + 1 : n)}' <<<"$(printf '%s' "$versions_before")" | tr -d '\n' | sed 's/,$//')"
check "改正電話：anon 看到的是正確的電話" eq \
  "$(val $DB "set role anon; select contact_phone from public.v_venue_cards where name = '測試子電話市場'")" "04-2222-3333"
check "改正電話：稽核紀錄有每一項的結果、原本的電話、寫錯的那一支" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_contact_phone', '-') || ':'
                                || coalesce(x ->> 'from_phone', '-'), ' ' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'contacts' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991205-test-contact-fix'")" \
  'corrected:04-2222-1111:04-2222-1111 corrected:04-2222-1111:04-2222-1111 corrected:04-2222-1111:04-2222-1111 kept:04-2222-9999:04-2222-9999 kept:-:04-2222-1111 kept:-:04-2222-1111 deleted:-:04-2222-1111 kept:04-2222-1111:04-2222-1111 kept:-:04-2222-1111 filled:-:- kept:04-2222-1111:04-2222-9999'
check "改正電話：公開紀錄不印名稱、管理單位、電話、網址與依據" \
  eval '! grep -q "電話市場\|測試公所\|2222-1111\|2222-3333\|example.org\|測試電話依據" "$tmp/stdout"'
# 另一包又改同一批：已經是正確的 → 不動（算「已經有了」）
jq '.id = "20991206-test-contact-fix-again" | .contacts = .contacts[:3]' "$tmp/ctfix/20991205-test-contact-fix.json" \
  >"$tmp/ctfixagain/20991206-test-contact-fix-again.json"
facts_before="$(venuesum $DB)"
run $DB apply "$tmp/ctfixagain"
check "已經改正過的再改一次：不動、算已經有了" has "- 20991206-test-contact-fix-again：補管理單位與電話 0 個場地（有補電話 0）（已經有了、不動 3）"
check "已經改正過的再改一次：場地什麼都沒變" eq "$(venuesum $DB)" "$facts_before"

# ---- 17. 攤位費方案結束（測試用寫入包；走寫入包專用的 admin_end_fee_plan，ADR-0017 補充三十） ----
DB=vl_sync_feeend
fresh $DB
fe_venue() { # fe_venue <列號> <名稱> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區攤費路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
fe_plan() { # fe_plan <列號> <場地名稱> <方案名稱> <品項範圍> <每月租金>
  jq -c -n --argjson n "$1" --arg v "$2" --arg l "$3" --arg s "$4" --argjson a "$5" \
    '{row_no: $n, raw: {venue_name: $v, district_name: "臺中市中區", plan_label: $l, goods_scope: $s,
      components: [{component: "rent", amount_min: $a, amount_max: null, pct_min: null, pct_max: null, unit: "per_month", refundable: false, note: null}],
      note: "測試方案備註"}}'
}
fe_end() { # fe_end <場地名稱> <行政區代碼> <方案名稱> <品項範圍>
  jq -c -n --arg v "$1" --arg d "$2" --arg l "$3" --arg s "$4" \
    '{name: $v, district_code: $d, plan_label: $l, goods_scope: $s, reason: "測試結束原因：新版的空攤表"}'
}
fe_src='{"kind":"official_site","title":"測試空攤明細表","publisher":"測試市場處","url":"https://www.example.org/fees/1"}'
# 每個場地一個「短期出租」（不限品項）；子另有食品攤的「短期出租」（品項範圍不同＝另一個方案）與對照用的「固定攤位」
mkdir -p "$tmp/febase" "$tmp/febad" "$tmp/fegood" "$tmp/fenext"
cat >"$tmp/febase/20991301-test-fee-end-base.json" <<JSON
{"format":1,"id":"20991301-test-fee-end-base","label":"測試：結束方案前的場地與攤位費","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(fe_venue 2 測試子攤費市場 120.68000 24.14000),$(fe_venue 3 測試丑攤費市場 120.68380 24.13940),$(fe_venue 4 測試寅攤費市場 120.67882 24.14236),$(fe_venue 5 測試卯攤費市場 120.68100 24.14100),$(fe_venue 6 測試辰攤費市場 120.68200 24.14200),$(fe_venue 7 測試巳攤費市場 120.68250 24.14050),$(fe_venue 8 測試午攤費市場 120.68050 24.14050)]},
  {"entity_type":"stall_fee_plans","file_name":"測試攤位費.csv","source":$fe_src,
   "rows":[$(fe_plan 2 測試子攤費市場 短期出租 any 1000),$(fe_plan 3 測試子攤費市場 短期出租 food 1100),$(fe_plan 4 測試子攤費市場 固定攤位 any 9000),$(fe_plan 5 測試丑攤費市場 短期出租 any 2000),$(fe_plan 6 測試卯攤費市場 短期出租 any 3000),$(fe_plan 7 測試辰攤費市場 短期出租 any 4000),$(fe_plan 8 測試巳攤費市場 短期出租 any 5000),$(fe_plan 9 測試午攤費市場 短期出租 any 6000)]}]}
JSON
run $DB apply "$tmp/febase"
check "結束方案前：7 個場地、8 個方案都寫入" has "- 20991301-test-fee-end-base：場地新增 7、攤位費方案新增 8；發佈 7"
# 時間往前推：除了子的食品攤以外，都是 30 天前就開始的（關掉觸發器，版本號才不會變，像正式資料庫過了一個月）；
# 寅是創辦人自己匯入的方案（來源不是「Claude 寫入：」）；巳另有一個下個月才開始的同名方案；午 5 天前就結束了
val $DB "begin; set local session_replication_role = replica;
  update public.stall_fee_plans p set valid_during = daterange(public.taipei_today() - 30, null) where p.goods_scope = 'any';
  update public.stall_fee_plans p set valid_during = daterange(public.taipei_today() - 30, public.taipei_today() + 20)
    from public.venues v where v.id = p.venue_id and v.name = '測試巳攤費市場';
  update public.stall_fee_plans p set valid_during = daterange(public.taipei_today() - 30, public.taipei_today() - 5)
    from public.venues v where v.id = p.venue_id and v.name = '測試午攤費市場';
  insert into public.data_sources (kind, title) values ('organizer_notice', '創辦人自己匯入的攤位費');
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
    select v.id, '短期出租', daterange(public.taipei_today() - 30, null), s.id from public.venues v, public.data_sources s
    where v.name = '測試寅攤費市場' and s.title = '創辦人自己匯入的攤位費';
  insert into public.stall_fee_plans (venue_id, plan_label, valid_during, source_id)
    select p.venue_id, p.plan_label, daterange(public.taipei_today() + 20, null), p.source_id
    from public.stall_fee_plans p join public.venues v on v.id = p.venue_id where v.name = '測試巳攤費市場';
  commit;" >/dev/null
# 丑：創辦人按過「仍正確」；卯：創辦人刪掉方案；辰：創辦人刪掉整個場地
as_admin_sql $DB "do \$\$ declare v record; begin
  select p.id, p.version into v from public.stall_fee_plans p join public.venues ve on ve.id = p.venue_id where ve.name = '測試丑攤費市場';
  perform public.admin_confirm_fact('stall_fee', v.id, v.version, 'phone', null);
  select p.id, p.version into v from public.stall_fee_plans p join public.venues ve on ve.id = p.venue_id where ve.name = '測試卯攤費市場';
  perform public.admin_delete_fact('stall_fee', v.id, v.version, '測試：寫錯場地');
  select id, version into v from public.venues where name = '測試辰攤費市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
end \$\$;"
feesum() { # 每個方案的整列與費用項目（失敗、試跑之後要和之前一樣）
  val "$1" "select md5((select string_agg(p::text, ',' order by p.id) from public.stall_fee_plans p)
                       || (select string_agg(c::text, ',' order by c.id) from public.stall_fee_components c))" || echo "查詢失敗-$RANDOM$RANDOM"
}
fe_view() { # 某個場地的方案：名稱:品項:期間（相對於今天的天數；- 是沒有期限）:版本:租金:有沒有刪除
  val "$1" "select string_agg(p.plan_label || ':' || p.goods_scope || ':' || (lower(p.valid_during) - public.taipei_today()) || '~'
                              || coalesce((upper(p.valid_during) - public.taipei_today())::text, '-') || ':v' || p.version || ':'
                              || coalesce(c.amount_min::text, '-') || case when p.deleted_at is null then '' else ':刪除' end, ' '
                              order by p.plan_label collate \"C\", p.goods_scope, c.amount_min)
            from public.stall_fee_plans p join public.venues v on v.id = p.venue_id
            left join public.stall_fee_components c on c.plan_id = p.id
            where v.name = '$2'"
}

# 第 1 個結束得了；其他各有各的問題 → 整包不寫（連結束得了的第 1 個也退回）
cat >"$tmp/febad/20991302-test-fee-end-bad.json" <<JSON
{"format":1,"id":"20991302-test-fee-end-bad","label":"測試：結束方案有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "fee_ends":[$(fe_end 測試子攤費市場 66000010 短期出租 any),$(fe_end 測試不存在市場 66000010 短期出租 any),$(fe_end 測試子攤費市場 66000020 短期出租 any),$(fe_end 測試子攤費市場 66000010 固定攤位 food),$(fe_end 測試丑攤費市場 66000010 短期出租 any),$(fe_end 測試寅攤費市場 66000010 短期出租 any),$(fe_end 測試卯攤費市場 66000010 短期出租 any),$(fe_end 測試巳攤費市場 66000010 短期出租 any)]}
JSON
before="$(footprint $DB)/$(feesum $DB)"
run $DB apply "$tmp/febad"
check "結束方案有問題：結束碼 1" [ "$code" -eq 1 ]
check "結束方案有問題：報告結束不了幾個" has "- 20991302-test-fee-end-bad：攤位費方案結束 1（結束不了 7）"
check "結束方案有問題：說得出第幾個與原因類別" has \
  "第 2 個攤位費方案結束（找不到場地）、第 3 個攤位費方案結束（找不到場地）、第 4 個攤位費方案結束（找不到這個方案）、第 5 個攤位費方案結束（創辦人確認或改過這個方案）、第 6 個攤位費方案結束（不是 Claude 寫入的方案）、第 7 個攤位費方案結束（創辦人刪掉了這個方案）、第 8 個攤位費方案結束（同名的方案不只一個）"
check "結束方案有問題：整包沒有寫入（連結束得了的第 1 個也退回）" eq "$(footprint $DB)/$(feesum $DB)" "$before"

# 格式不對（伺服器的 vl_check_bundle；bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
fe_invalid() { # fe_invalid <jq 改法> <期望的原因>
  mkdir -p "$tmp/feinvalid"
  jq ".fee_ends = [.fee_ends[0]] | $1" "$tmp/febad/20991302-test-fee-end-bad.json" >"$tmp/feinvalid/20991302-test-fee-end-bad.json"
  run $DB apply "$tmp/feinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "結束方案超過 200 個：格式不對、說原因" fe_invalid \
  '.fee_ends = [.fee_ends[0] as $v | range(0; 201) | . as $n | $v | .name = "測試第\($n)個"]' "攤位費方案結束要 1–200 個"
# 另外寫一段別名補充：整包都沒有資料的話，腳本連資料庫之前就擋下了
check "結束方案是空的：格式不對、說原因" fe_invalid \
  '.fee_ends = [] | .aliases = [{name: "測試子攤費市場", district_code: "66000010", add: ["子市場"], basis: "測試"}]' "攤位費方案結束要 1–200 個"
check "結束方案多一個欄位：格式不對、說原因" fe_invalid '.fee_ends[0].valid_until = "2099-01-01"' "攤位費方案結束的欄位不對"
check "結束方案沒有原因的欄位：格式不對、說原因" fe_invalid 'del(.fee_ends[0].reason)' "攤位費方案結束的欄位不對"
check "結束方案的場地名稱太長：格式不對、說原因" fe_invalid '.fee_ends[0].name = ("字" * 101)' "攤位費方案結束的場地名稱要 1–100 字"
check "結束方案的行政區代碼不對：格式不對、說原因" fe_invalid '.fee_ends[0].district_code = "66000"' "攤位費方案結束的行政區代碼要是 8 碼"
check "結束方案的方案名稱後面有空白：格式不對、說原因" fe_invalid '.fee_ends[0].plan_label = "短期出租　"' \
  "攤位費方案結束的方案名稱要 1–60 字、前後沒有空白"
check "結束方案的方案名稱 61 字：格式不對、說原因" fe_invalid '.fee_ends[0].plan_label = ("字" * 61)' \
  "攤位費方案結束的方案名稱要 1–60 字、前後沒有空白"
check "結束方案的品項範圍不是代碼：格式不對、說原因" fe_invalid '.fee_ends[0].goods_scope = "不限品項"' "攤位費方案結束的品項範圍不對"
check "結束方案的原因是空白：格式不對、說原因" fe_invalid '.fee_ends[0].reason = "　 "' "攤位費方案結束的原因要 1–200 字"
check "同一個方案結束兩次（場地名稱只差空白也算）：格式不對、說原因" \
  fe_invalid '.fee_ends += [.fee_ends[0] | .name = "測試子 攤費市場"]' "攤位費方案結束有重複的方案"
check "結束方案格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(feesum $DB)" "$before"

# 換新版：子的兩個「短期出租」結束、同一包的檔案寫入新的；辰的場地刪了、午早就結束了：不動
cat >"$tmp/fegood/20991303-test-fee-end.json" <<JSON
{"format":1,"id":"20991303-test-fee-end","label":"測試：空攤表換新版","made_on":"2099-01-01","publish":false,"replace_drafts":[],
 "files":[{"entity_type":"stall_fee_plans","file_name":"測試攤位費新版.csv","source":$fe_src,
   "rows":[$(fe_plan 2 測試子攤費市場 短期出租 any 1500),$(fe_plan 3 測試子攤費市場 短期出租 food 1600)]}],
 "fee_ends":[$(fe_end 測試子攤費市場 66000010 短期出租 any),$(fe_end 測試子攤費市場 66000010 短期出租 food),$(fe_end 測試辰攤費市場 66000010 短期出租 any),$(fe_end 測試午攤費市場 66000010 短期出租 any)]}
JSON
fe_line="- 20991303-test-fee-end：攤位費方案結束 2（其中 1 個還沒生效過、直接刪掉）（已經結束、不動 1）（場地刪除了、不動 1）；攤位費方案新增 2"
run $DB dry-run "$tmp/fegood"
check "結束方案試跑：結束碼 0、預告結束幾個、新增幾個" eval '[ "$code" -eq 0 ] && has "$fe_line"'
check "結束方案試跑：資料庫沒有改動" eq "$(footprint $DB)/$(feesum $DB)" "$before"
run $DB apply "$tmp/fegood"
check "結束方案：結束碼 0" [ "$code" -eq 0 ]
check "結束方案：報告（先結束再新增；不發佈，沒有發佈那一段）" has "$fe_line"
check "結束方案：以前就開始的有效到昨天、今天才開始的刪掉，新的從今天開始；沒列到的不動" eq "$(fe_view $DB 測試子攤費市場)" \
  "固定攤位:any:-30~-:v1:9000 短期出租:any:-30~0:v2:1000 短期出租:any:0~-:v1:1500 短期出租:food:0~-:v2:1100:刪除 短期出租:food:0~-:v1:1600"
check "結束方案：早就結束的、場地刪掉的不動" eq \
  "$(fe_view $DB 測試午攤費市場)/$(fe_view $DB 測試辰攤費市場)" "短期出租:any:-30~-5:v1:6000/短期出租:any:-30~-:v1:4000"
check "結束方案：anon 現行的方案只有新的與沒列到的" eq \
  "$(val $DB "set role anon; select string_agg(p.plan_label || ':' || p.goods_scope || ':' || c.amount_min, ',' order by c.amount_min)
              from public.stall_fee_plans p join public.stall_fee_components c on c.plan_id = p.id
              join public.v_venue_cards v on v.id = p.venue_id
              where v.name = '測試子攤費市場' and p.valid_during @> public.taipei_today()")" \
  "短期出租:any:1500,短期出租:food:1600,固定攤位:any:9000"
check "結束方案：稽核紀錄有每一項的結果、有效到哪一天（不含）與原因" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || (x ->> 'plan_id' is not null)::text || ':'
                                || coalesce(((x ->> 'valid_until')::date - public.taipei_today())::text, '-'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'fee_ends' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991303-test-fee-end' and x ->> 'reason' = '測試結束原因：新版的空攤表'")" \
  "ended:true:0,removed:true:-,deleted:false:-,already:false:-"
check "結束方案：公開紀錄不印場地、方案名稱、原因與網址" \
  eval '! grep -q "攤費市場\|短期出租\|固定攤位\|測試結束原因\|example.org" "$tmp/stdout"'
after="$(footprint $DB)/$(feesum $DB)"
run $DB apply "$tmp/fegood"
check "結束方案再跑一次：略過、什麼都沒變" eval 'has "之前已經寫入過，這次略過" && eq "$(footprint $DB)/$(feesum $DB)" "$after"'

# 下個月再換一次：上一包寫的新方案也換得掉（同一天＝還沒有效過，刪掉）；只結束、不寫新的也可以（食品攤租出去了）
cat >"$tmp/fenext/20991304-test-fee-end-next.json" <<JSON
{"format":1,"id":"20991304-test-fee-end-next","label":"測試：空攤表再換新版","made_on":"2099-01-01","publish":false,"replace_drafts":[],
 "files":[{"entity_type":"stall_fee_plans","file_name":"測試攤位費再新版.csv","source":$fe_src,"rows":[$(fe_plan 2 測試子攤費市場 短期出租 any 1700)]}],
 "fee_ends":[$(fe_end 測試子攤費市場 66000010 短期出租 any),$(fe_end 測試子攤費市場 66000010 短期出租 food)]}
JSON
run $DB apply "$tmp/fenext"
check "再換一次：結束上一包寫的、寫入更新的" has "- 20991304-test-fee-end-next：攤位費方案結束 2（其中 2 個還沒生效過、直接刪掉）；攤位費方案新增 1"
check "再換一次：現行的只剩最新的與沒列到的" eq \
  "$(val $DB "set role anon; select string_agg(p.plan_label || ':' || p.goods_scope || ':' || c.amount_min, ',' order by c.amount_min)
              from public.stall_fee_plans p join public.stall_fee_components c on c.plan_id = p.id
              join public.v_venue_cards v on v.id = p.venue_id
              where v.name = '測試子攤費市場' and p.valid_during @> public.taipei_today()")" \
  "短期出租:any:1700,固定攤位:any:9000"
# 只結束過、沒有新方案的（食品攤）再結束一次：之前的寫入包刪的不算創辦人刪的，不動
cat >"$tmp/fenext/20991305-test-fee-end-again.json" <<JSON
{"format":1,"id":"20991305-test-fee-end-again","label":"測試：已經結束的再結束","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "fee_ends":[$(fe_end 測試子攤費市場 66000010 短期出租 food)]}
JSON
run $DB apply "$tmp/fenext"
check "之前的寫入包刪掉的再結束一次：不動、不算創辦人刪的" has "- 20991305-test-fee-end-again：攤位費方案結束 0（已經結束、不動 1）"

# ---- 18. 簡介更新（測試用寫入包；走 App「別名與簡介」的 admin_update_venue_about） ----
DB=vl_sync_desc
fresh $DB
ds_row() { # ds_row <列號> <名稱> <經度> <緯度> <別名 JSON 陣列>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區簡介路%s號","aliases":%s,"lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$5" "$3" "$4"
}
ds_item() { # ds_item <名稱> <from 的 JSON> <to 的 JSON> [行政區代碼]
  printf '{"name":"%s","district_code":"%s","from":%s,"to":%s,"url":"https://news.example.org/works/1","basis":"測試簡介依據：市場處 2026-03-06 新聞"}' \
    "$1" "${4:-66000010}" "$2" "$3"
}
DS_NEW='"測試簡介：2026 年 3 月動土，預計 2027 年完成。"'
DS_OLD='"測試舊簡介：2025 年開始改建。"'
# 子：沒有簡介、有別名；丑：創辦人寫過別的；寅：已經是新的簡介（App 存的，前後多打的空白會去掉）；卯：刪掉；
# 辰：有舊簡介要拿掉；巳：有舊簡介要換成新的
mkdir -p "$tmp/descbase" "$tmp/descbad" "$tmp/descgood" "$tmp/descnext"
cat >"$tmp/descbase/20991401-test-desc-base.json" <<JSON
{"format":1,"id":"20991401-test-desc-base","label":"測試：簡介更新前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(ds_row 2 測試子簡介市場 120.68000 24.14000 '["子市場"]'),$(ds_row 3 測試丑簡介市場 120.68380 24.13940 '[]'),$(ds_row 4 測試寅簡介市場 120.67882 24.14236 '[]'),$(ds_row 5 測試卯簡介市場 120.68100 24.14100 '[]'),$(ds_row 6 測試辰簡介市場 120.68200 24.14200 '["辰市場"]'),$(ds_row 7 測試巳簡介市場 120.68250 24.14050 '[]')]}]}
JSON
run $DB apply "$tmp/descbase"
check "簡介更新前：6 個場地都寫入、發佈、都沒有簡介" eq \
  "$(val $DB "select count(*) || '/' || count(description) from public.venues where status = 'published'")" "6/0"
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丑簡介市場';
  perform public.admin_update_venue_about(v.id, v.version, '{}', '創辦人寫的簡介：週三公休');
  select id, version into v from public.venues where name = '測試寅簡介市場';
  perform public.admin_update_venue_about(v.id, v.version, '{}', '　測試簡介：2026 年 3 月動土，預計 2027 年完成。 ');
  select id, version into v from public.venues where name = '測試卯簡介市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
  select id, version, aliases into v from public.venues where name = '測試辰簡介市場';
  perform public.admin_update_venue_about(v.id, v.version, v.aliases, '測試舊簡介：2025 年開始改建。');
  select id, version into v from public.venues where name = '測試巳簡介市場';
  perform public.admin_update_venue_about(v.id, v.version, '{}', '測試舊簡介：2025 年開始改建。');
end \$\$;"
desc_facts() { # 子除了別名、簡介、版本以外的事實（簡介更新之後要和之前一樣）
  val "$1" "select source_id || ':' || verification_level || ':' || coalesce(verified_at::text, '-') || ':' || status || ':'
                   || legal_basis || ':' || venue_kind || ':' || district_code || ':' || address || ':' || location::text
            from public.venues where name = '測試子簡介市場'" || echo "查詢失敗-$RANDOM$RANDOM"
}
desc_facts_before="$(desc_facts $DB)"
ver_before="$(val $DB "select version from public.venues where name = '測試子簡介市場'")"

# 第 1 個換得了；第 2 個找不到；第 3 個名稱對、行政區不對 → 整包不寫（第 1 個也退回）
cat >"$tmp/descbad/20991402-test-desc-bad.json" <<JSON
{"format":1,"id":"20991402-test-desc-bad","label":"測試：簡介更新有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "descriptions":[$(ds_item 測試子簡介市場 null "$DS_NEW"),$(ds_item 測試不存在市場 null "$DS_NEW"),$(ds_item 測試巳簡介市場 "$DS_OLD" "$DS_NEW" 66000020)]}
JSON
before="$(footprint $DB)/$(aliassum $DB)"
run $DB apply "$tmp/descbad"
check "簡介更新有問題：結束碼 1" [ "$code" -eq 1 ]
check "簡介更新有問題：說得出第幾個與原因類別" has "第 2 個簡介更新（找不到場地）、第 3 個簡介更新（找不到場地）"
check "簡介更新有問題：每包一行標出數量" has "- 20991402-test-desc-bad：簡介更新 1（寫不進去 2）"
check "簡介更新有問題：整包沒有寫入（連換得了的第 1 個也退回）" eq "$(footprint $DB)/$(aliassum $DB)" "$before"

# 格式不對（伺服器的 vl_check_bundle；bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
ds_invalid() { # ds_invalid <jq 改法> <期望的原因>
  mkdir -p "$tmp/descinvalid"
  jq ".descriptions = [.descriptions[0]] | $1" "$tmp/descbad/20991402-test-desc-bad.json" >"$tmp/descinvalid/20991402-test-desc-bad.json"
  run $DB apply "$tmp/descinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "簡介更新超過 100 個：格式不對、說原因" ds_invalid \
  '.descriptions = [.descriptions[0] as $v | range(0; 101) | . as $n | $v | .name = "測試第\($n)個"]' "簡介更新要 1–100 個"
# 另外寫一段別名補充：整包都沒有資料的話，腳本連資料庫之前就擋下了
check "簡介更新是空的：格式不對、說原因" ds_invalid \
  '.descriptions = [] | .aliases = [{name: "測試子簡介市場", district_code: "66000010", add: ["子觀光市場"], basis: "測試"}]' "簡介更新要 1–100 個"
check "簡介更新多一個欄位：格式不對、說原因" ds_invalid '.descriptions[0].note = "x"' "簡介更新的欄位不對"
check "簡介更新少了 from：格式不對、說原因" ds_invalid 'del(.descriptions[0].from)' "簡介更新的欄位不對"
check "簡介更新的場地名稱太長：格式不對、說原因" ds_invalid '.descriptions[0].name = ("字" * 101)' "簡介更新的場地名稱要 1–100 字"
check "簡介更新的行政區代碼不對：格式不對、說原因" ds_invalid '.descriptions[0].district_code = "66000"' "簡介更新的行政區代碼要是 8 碼"
ds_text="簡介更新原本與新的簡介要 1–300 字、前後沒有空白、不能換行；沒有就寫 null"
check "簡介是空字串：格式不對、說原因" ds_invalid '.descriptions[0].to = ""' "$ds_text"
check "原本的簡介是空字串：格式不對、說原因" ds_invalid '.descriptions[0].from = ""' "$ds_text"
check "簡介後面有全形空白：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建。　"' "$ds_text"
check "簡介有換行：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建。\n請先問市場處。"' "$ds_text"
check "簡介 301 字：格式不對、說原因" ds_invalid '.descriptions[0].to = ("字" * 301)' "$ds_text"
check "簡介不是文字：格式不對、說原因" ds_invalid '.descriptions[0].to = 2026' "$ds_text"
check "簡介原本與新的一樣：格式不對、說原因" ds_invalid '.descriptions[0].from = .descriptions[0].to' "簡介更新原本與新的簡介一樣，沒有要改的"
check "簡介原本與新的都是 null：格式不對、說原因" ds_invalid '.descriptions[0].to = null' "簡介更新原本與新的簡介一樣，沒有要改的"
ds_contact="簡介更新的簡介不能寫電話、信箱或網址（出處的網址寫在 url）"
check "簡介有市話：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建，請打 (06)279-6881。"' "$ds_contact"
check "簡介有全形的手機：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建，請洽０９１２－３４５－６７８。"' "$ds_contact"
check "簡介有信箱：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建，來信 market@example.org 詢問"' "$ds_contact"
check "簡介有網址：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建，見 https://news.example.org/1"' "$ds_contact"
check "簡介有沒寫 https 的網址：格式不對、說原因" ds_invalid '.descriptions[0].to = "2026 年改建，見 WWW.example.org"' "$ds_contact"
check "簡介更新的出處不是 https：格式不對、說原因" ds_invalid '.descriptions[0].url = "http://news.example.org/1"' "簡介更新的出處要有 https:// 開頭的網址"
check "簡介更新沒有出處：格式不對、說原因" ds_invalid '.descriptions[0].url = null' "簡介更新的出處要有 https:// 開頭的網址"
check "簡介更新的依據是空白：格式不對、說原因" ds_invalid '.descriptions[0].basis = " "' "簡介更新的依據要 1–200 字"
check "同一個場地的簡介改兩次（名稱只差空白也算）：格式不對、說原因" \
  ds_invalid '.descriptions += [.descriptions[0] | .name = "測試子 簡介市場"]' "簡介更新有重複的場地"
check "簡介更新格式不對：什麼都沒寫入" eq "$(footprint $DB)/$(aliassum $DB)" "$before"

# 同一包：新建午、替子加一個別名、更新簡介（子新增、午新增、辰拿掉、巳換新；丑、寅、卯不動）
cat >"$tmp/descgood/20991403-test-desc.json" <<JSON
{"format":1,"id":"20991403-test-desc","label":"測試：簡介更新","made_on":"2099-01-01","publish":false,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,"rows":[$(ds_row 8 測試午簡介市場 120.68300 24.14150 '[]')]}],
 "aliases":[$(al_item 測試子簡介市場 '["子觀光市場"]')],
 "descriptions":[$(ds_item 測試子簡介市場 null "$DS_NEW"),$(ds_item 測試丑簡介市場 null "$DS_NEW"),$(ds_item 測試寅簡介市場 null "$DS_NEW"),$(ds_item 測試卯簡介市場 null "$DS_NEW"),$(ds_item 測試辰簡介市場 "$DS_OLD" null),$(ds_item 測試巳簡介市場 "$DS_OLD" "$DS_NEW"),$(ds_item 測試午簡介市場 null "$DS_NEW")]}
JSON
desc_line="- 20991403-test-desc：場地新增 1；別名補充 1 個場地（加了 1 個別名）；簡介更新 4（已經是新的簡介、不動 1）（有人寫過別的簡介、不動 1）（刪除了、不動 1）"
run $DB dry-run "$tmp/descgood"
check "簡介更新試跑：結束碼 0" [ "$code" -eq 0 ]
check "簡介更新試跑：預告換幾個、不動幾個" has "$desc_line"
check "簡介更新試跑：資料庫沒有改動" eq "$(footprint $DB)/$(aliassum $DB)" "$before"
run $DB apply "$tmp/descgood"
check "簡介更新：結束碼 0" [ "$code" -eq 0 ]
check "簡介更新：報告（不發佈，沒有發佈那一段）" has "$desc_line"
check "簡介更新：每個場地現在的簡介（丑是創辦人寫的；辰拿掉了）" eq \
  "$(val $DB "select string_agg(name || '=' || coalesce(description, '（沒有）'), ',' order by name collate \"C\")
              from public.venues where deleted_at is null")" \
  "測試丑簡介市場=創辦人寫的簡介：週三公休,測試午簡介市場=測試簡介：2026 年 3 月動土，預計 2027 年完成。,測試子簡介市場=測試簡介：2026 年 3 月動土，預計 2027 年完成。,測試寅簡介市場=測試簡介：2026 年 3 月動土，預計 2027 年完成。,測試巳簡介市場=測試簡介：2026 年 3 月動土，預計 2027 年完成。,測試辰簡介市場=（沒有）"
check "簡介更新：別名都還在（子原本的、同一包剛加的；辰拿掉簡介時也留著）" eq \
  "$(val $DB "select string_agg(name || '=' || array_to_string(aliases, '|'), ',' order by name collate \"C\")
              from public.venues where name in ('測試子簡介市場', '測試辰簡介市場')")" \
  "測試子簡介市場=子市場|子觀光市場,測試辰簡介市場=辰市場"
check "簡介更新：子的其他事實都不動（來源、可信度、確認時間、狀態、分類、地址、位置），版本 +2（別名、簡介各一次）" eq \
  "$(desc_facts $DB)/$(val $DB "select version - $ver_before from public.venues where name = '測試子簡介市場'")" "$desc_facts_before/2"
check "簡介更新：anon 看得到新的簡介" eq \
  "$(val $DB "set role anon; select description from public.venues where name = '測試子簡介市場'")" "測試簡介：2026 年 3 月動土，預計 2027 年完成。"
check "簡介更新：稽核紀錄有每一項的結果、原本的簡介" eq \
  "$(val $DB "select string_agg((x ->> 'result') || ':' || coalesce(x ->> 'previous_description', '-'), ',' order by n)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'descriptions' -> 'log') with ordinality as t(x, n)
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991403-test-desc'")" \
  "changed:-,kept:創辦人寫的簡介：週三公休,already:測試簡介：2026 年 3 月動土，預計 2027 年完成。,deleted:-,changed:測試舊簡介：2025 年開始改建。,changed:測試舊簡介：2025 年開始改建。,changed:-"
check "簡介更新：稽核紀錄有出處網址、依據、寫入包寫的 from 與 to" eq \
  "$(val $DB "select count(*) from private.audit_log a, jsonb_array_elements(a.diff -> 'descriptions' -> 'log') as x
              where a.diff ->> 'bundle' = '20991403-test-desc' and x ->> 'url' = 'https://news.example.org/works/1'
                and x ->> 'basis' = '測試簡介依據：市場處 2026-03-06 新聞' and x ? 'from' and x ? 'to'")" 7
check "簡介更新：公開紀錄不印名稱、簡介、網址與依據" \
  eval '! grep -q "簡介市場\|年 3 月動土\|舊簡介\|news.example.org\|測試簡介依據" "$tmp/stdout"'
after="$(footprint $DB)/$(aliassum $DB)"
run $DB apply "$tmp/descgood"
check "簡介更新再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "簡介更新再跑一次：什麼都沒變" eq "$(footprint $DB)/$(aliassum $DB)" "$after"

# 完工了：把上一包寫的簡介拿掉（from＝上一包的 to）；別名留著
cat >"$tmp/descnext/20991404-test-desc-clear.json" <<JSON
{"format":1,"id":"20991404-test-desc-clear","label":"測試：完工後拿掉簡介","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "descriptions":[$(ds_item 測試子簡介市場 "$DS_NEW" null)]}
JSON
run $DB apply "$tmp/descnext"
check "拿掉簡介：報告只寫數字" has "- 20991404-test-desc-clear：簡介更新 1"
check "拿掉簡介：子沒有簡介了、別名還在" eq \
  "$(val $DB "select coalesce(description, '（沒有）') || '/' || array_to_string(aliases, '|') from public.venues where name = '測試子簡介市場'")" \
  "（沒有）/子市場|子觀光市場"

# ---- 19. 休市（測試用寫入包；走寫入包專用的 admin_put_closures，ADR-0017 補充四十一） ----
DB=vl_sync_closure
fresh $DB
# 日期一律用「今天之後第幾天」算：已經過了的不寫，寫死日期的話過一陣子就測不到
T0="$(val $TPL "select public.taipei_today()")"
day() { val $TPL "select date '$T0' + ($1)"; } # day <幾天後，可以是負的> → YYYY-MM-DD
cl_row() { # cl_row <列號> <名稱> <經度> <緯度>
  printf '{"row_no":%s,"raw":{"name":"%s","venue_kind":"public_market","legal_basis":"public_market","address":"臺中市中區休市路%s號","lng":%s,"lat":%s}}' \
    "$1" "$2" "$1" "$3" "$4"
}
cl_period() { # cl_period <第一天：幾天後> <最後一天：幾天後> <原因> [公開說明]
  jq -cn --arg f "$(day "$1")" --arg l "$(day "$2")" --arg r "$3" --arg n "${4:-}" \
    '{first_day: $f, last_day: $l, reason: $r, note: (if $n == "" then null else $n end)}'
}
cl_venue() { printf '{"name":"%s","district_code":"%s"}' "$1" "${2:-66000010}"; } # cl_venue <名稱> [行政區代碼]
cl_group() { # cl_group <來源類型> <網址> <各段，逗號分隔> <場地，逗號分隔>
  printf '{"source":{"kind":"%s","title":"測試休市公告","publisher":"測試市場處","url":"%s"},"periods":[%s],"venues":[%s]}' "$1" "$2" "$3" "$4"
}
closuresum() { # 所有休市（失敗、試跑之後要和之前一樣）
  val "$1" "select coalesce(md5(string_agg(c::text, ',' order by c.id)), '沒有休市') from public.venue_closures c" \
    || echo "查詢失敗-$RANDOM$RANDOM"
}
closure_view() { # 每個場地的休市：場地:今天之後第幾天～第幾天:原因:說明:出處網址的最後一段
  val "$1" "select string_agg(v.name || ':' || (lower(c.during) - date '$T0') || '~' || (upper(c.during) - 1 - date '$T0') || ':' || c.reason || ':'
                              || coalesce(c.note, '-') || ':' || regexp_replace(coalesce(s.url, '-'), '^.*/', ''), ','
                              order by v.name collate \"C\", c.during)
            from public.venue_closures c join public.venues v on v.id = c.venue_id
                 left join public.data_sources s on s.id = c.source_id" || echo "查詢失敗-$RANDOM$RANDOM"
}
C1=https://www.example.org/closed/1 # 市場處公布的整年休市日
C2=https://www.example.org/closed/2 # 春節營業時間公告（同一個場地也在裡面）
C3=https://www.example.org/closed/3 # 之後的公告，內容場地都已經有了
CL_NOTE='測試說明：部分市場略有不同，請先問市場自治會。'
mkdir -p "$tmp/clbase" "$tmp/clbad" "$tmp/clinvalid" "$tmp/clgood" "$tmp/clnew"
# 甲、丁：沒有休市；乙：創辦人登錄過一段（打電話問到的）；丙：寫入後刪掉
cat >"$tmp/clbase/20991501-test-closure-base.json" <<JSON
{"format":1,"id":"20991501-test-closure-base","label":"測試：休市前的場地","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(cl_row 2 測試甲休市市場 120.68000 24.14000),$(cl_row 3 測試乙休市市場 120.68380 24.13940),$(cl_row 4 測試丙休市市場 120.67882 24.14236),$(cl_row 5 測試丁休市市場 120.68100 24.14100)]}]}
JSON
run $DB apply "$tmp/clbase"
check "休市前：4 個場地都寫入、發佈" eq "$(val $DB "select count(*) from public.venues where status = 'published'")" 4
as_admin_sql $DB "do \$\$ declare v record; begin
  select id, version into v from public.venues where name = '測試丙休市市場';
  perform public.admin_delete_venue(v.id, v.version, '測試：建錯了');
  select id into v from public.venues where name = '測試乙休市市場';
  perform public.admin_add_closure(v.id, pg_catalog.jsonb_build_object('first_day', '$(day 33)', 'last_day', '$(day 36)',
    'reason', 'typhoon', 'note', '創辦人打電話問到的'), 'phone');
end \$\$;"
check "休市前：乙有創辦人登錄的一段" eq "$(closure_view $DB)" "測試乙休市市場:33~36:typhoon:創辦人打電話問到的:-"

# 第 1 組：甲對、甲的行政區不對（找不到）；第 2 組：不存在（找不到）、乙對，但第 2 段的最後一天比第一天早；第 3–11 組：伺服器
# 擋下的各種內容 → 整包不寫（連寫得進去的甲也退回）
cl_bad() { cl_group official_site "$C1" "$1" "$(cl_venue 測試甲休市市場)"; } # cl_bad <各段>：場地對、日期那一段有問題
cat >"$tmp/clbad/20991502-test-closure-bad.json" <<JSON
{"format":1,"id":"20991502-test-closure-bad","label":"測試：休市有問題","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closures":[
  $(cl_group official_site "$C1" "$(cl_period 10 10 other "$CL_NOTE"),$(cl_period 30 34 lunar_new_year "$CL_NOTE")" "$(cl_venue 測試甲休市市場),$(cl_venue 測試甲休市市場 66000020)"),
  $(cl_group official_site "$C1" "$(cl_period 10 10 other),$(cl_period 15 14 other)" "$(cl_venue 測試不存在休市市場),$(cl_venue 測試乙休市市場)"),
  $(cl_group official_site http://www.example.org/closed/1 "$(cl_period 60 60 other)" "$(cl_venue 測試甲休市市場)"),
  $(cl_bad "$(cl_period 60 62 other),$(cl_period 62 63 other)"),
  $(cl_bad "$(cl_period 60 60 holiday)"),
  $(cl_bad "$(cl_period 60 60 other | jq -c '.note = ("字" * 201)')"),
  $(cl_bad "$(cl_period 60 800 other)"),
  $(cl_bad "$(cl_period 60 60 other | jq -c '.first_day = "2099-13-01"')"),
  $(cl_bad "$(cl_period 60 60 other | jq -c '.note = 5')"),
  $(cl_bad "$(cl_period 60 60 other | jq -c '.reason = null')"),
  $(cl_bad "$(cl_period 60 60 other),$(cl_period 70 70 other | jq -c '.last_day = null')")]}
JSON
before="$(footprint $DB)/$(closuresum $DB)"
run $DB apply "$tmp/clbad"
check "休市有問題：結束碼 1" [ "$code" -eq 1 ]
check "休市有問題：報告寫不進去幾個" has "- 20991502-test-closure-bad：休市新增 2 段（1 個場地）（寫不進去 12）"
check "休市有問題：說得出第幾組的第幾個場地或第幾段，與原因類別" has \
  "寫不進去的：第 1 組休市的第 2 個場地（找不到場地）、第 2 組休市的第 1 個場地（找不到場地）、第 2 組休市的第 2 段（日期不對）、第 3 組休市（資料來源不對）、第 4 組休市的第 2 段（兩段日期重疊）、第 5 組休市的第 1 段（原因不對）、第 6 組休市的第 1 段（公開說明不對）、第 7 組休市的第 1 段（日期不對）、第 8 組休市的第 1 段（日期不對）、第 9 組休市的第 1 段（公開說明不對）、第 10 組休市的第 1 段（原因不對）、第 11 組休市的第 2 段（日期不對）"
check "休市有問題：整包沒有寫入（連寫得進去的甲也退回）" eq "$(footprint $DB)/$(closuresum $DB)" "$before"
check "休市有問題：公開紀錄不印名稱、公開說明與公告名稱" eval '! grep -q "休市市場\|測試說明\|測試休市公告\|holiday" "$tmp/stdout"'

# 格式不對（伺服器的 vl_check_bundle；bundle.ts 也擋，這裡確認繞過它的寫入包也寫不進去）
cl_invalid() { # cl_invalid <jq 改法> <期望的原因>
  jq ".closures = [.closures[0] | .venues = [.venues[0]]] | $1" "$tmp/clbad/20991502-test-closure-bad.json" \
    >"$tmp/clinvalid/20991502-test-closure-bad.json"
  run $DB apply "$tmp/clinvalid"
  [ "$code" -eq 1 ] && has "寫入包格式不對：$2"
}
check "休市超過 20 組：格式不對、說原因" cl_invalid '.closures = [.closures[0] as $g | range(0; 21) | $g]' "休市要 1–20 組"
check "休市多一個欄位：格式不對、說原因" cl_invalid '.closures[0].until = "2099-01-01"' "休市的欄位不對"
check "休市來源沒有網址：格式不對、說原因" cl_invalid '.closures[0].source.url = null' "休市的資料來源欄位不對（一定要有網址）"
check "休市沒有任何一段：格式不對、說原因" cl_invalid '.closures[0].periods = []' "休市每組要 1–60 段"
check "休市的一段少了原因：格式不對、說原因" cl_invalid 'del(.closures[0].periods[0].reason)' "休市的日期欄位不對"
check "休市沒有場地：格式不對、說原因" cl_invalid '.closures[0].venues = []' "休市每組要 1–200 個場地"
check "休市的場地多一個欄位：格式不對、說原因" cl_invalid '.closures[0].venues[0].floor = "1F"' "休市的場地欄位不對"
check "休市的場地名稱太長：格式不對、說原因" cl_invalid '.closures[0].venues[0].name = ("字" * 101)' "休市的場地名稱要 1–100 字"
check "休市的行政區代碼不對：格式不對、說原因" cl_invalid '.closures[0].venues[0].district_code = "66000"' "休市的行政區代碼要是 8 碼"
check "休市同一組同一個場地兩次（名稱只差空白）：格式不對、說原因" cl_invalid \
  '.closures[0].venues = [.closures[0].venues[0], (.closures[0].venues[0] | .name = "測試甲 休市市場")]' "休市同一組有重複的場地"
check "休市格式不對：資料庫沒有改動" eq "$(footprint $DB)/$(closuresum $DB)" "$before"

# 第 1 組（整年休市日）：第 1 段已經過了、第 2 段一天、第 3 段五天（和乙現有的 33～36 重疊）；丙刪掉了不動（排在最前面：
# 交給伺服器的只有另外三個，報告與稽核要換回「第幾個」）；
# 第 2 組（另一份公告）：甲第 1 段和第 1 組剛寫的同一天＝已經有了；戊是同一包剛建立的草稿
cat >"$tmp/clgood/20991503-test-closure.json" <<JSON
{"format":1,"id":"20991503-test-closure","label":"測試：休市","made_on":"2099-01-01","publish":false,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,"rows":[$(cl_row 6 測試戊休市市場 120.68300 24.14150)]}],
 "closures":[
  $(cl_group official_site "$C1" "$(cl_period -10 -8 other "$CL_NOTE"),$(cl_period 10 10 other "$CL_NOTE"),$(cl_period 30 34 lunar_new_year "$CL_NOTE")" "$(cl_venue 測試丙休市市場),$(cl_venue 測試甲休市市場),$(cl_venue 測試丁休市市場),$(cl_venue 測試乙休市市場)"),
  $(cl_group organizer_notice "$C2" "$(cl_period 10 10 festival),$(cl_period 50 50 other)" "$(cl_venue 測試甲休市市場),$(cl_venue 測試戊休市市場)")]}
JSON
cl_line="- 20991503-test-closure：場地新增 1；休市新增 8 段（4 個場地）（已經有了、不動 1）（和現有的休市重疊、不寫 1）（已經過了、不寫 3）（場地刪除了、不動 1）"
cl_warn="::warning title=有 1 段休市沒有寫::和場地現有的休市重疊、日期又不一樣，現有的可能是打電話問到的，所以沒有動：20991503-test-closure 第 1 組第 4 個場地的第 3 段。"
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB dry-run "$tmp/clgood"
check "休市試跑：結束碼 0" [ "$code" -eq 0 ]
check "休市試跑：預告新增幾段、不寫幾段" has "$cl_line"
check "休市試跑：總數是試跑後的樣子" has "休市 9 段"
check "休市試跑：資料庫沒有改動" eq "$(footprint $DB)/$(closuresum $DB)" "$before"
run $DB apply "$tmp/clgood"
check "休市：結束碼 0" [ "$code" -eq 0 ]
check "休市：報告（不發佈，沒有發佈那一段；同一個場地在兩組都有新增只算一個）" has "$cl_line"
check "休市：重疊的那一段用黃色提醒說是哪一包、第幾組第幾個場地的第幾段" has "$cl_warn"
check "休市：總數 9 段（連創辦人登錄的那一段）" has "休市 9 段"
check "休市：每個場地的休市照寫入包；乙重疊的那一段沒有寫、創辦人登錄的還在；甲同一天的照先寫的" eq "$(closure_view $DB)" \
  "測試丁休市市場:10~10:other:$CL_NOTE:1,測試丁休市市場:30~34:lunar_new_year:$CL_NOTE:1,測試乙休市市場:10~10:other:$CL_NOTE:1,測試乙休市市場:33~36:typhoon:創辦人打電話問到的:-,測試戊休市市場:10~10:festival:-:2,測試戊休市市場:50~50:other:-:2,測試甲休市市場:10~10:other:$CL_NOTE:1,測試甲休市市場:30~34:lunar_new_year:$CL_NOTE:1,測試甲休市市場:50~50:other:-:2"
check "休市：出處只引用事實、附公告網址；一組建一筆（另一筆是場地檔案的）" eq \
  "$(val $DB "select count(*) || '/' || count(distinct c.source_id) || '/' || (select count(*) from public.data_sources) - $sources_before
              from public.venue_closures c join public.data_sources s on s.id = c.source_id
              where s.license = 'fact_only' and not s.may_redistribute and s.attribution_text is null and s.title = '測試休市公告'
                and s.publisher = '測試市場處'
                and ((s.kind = 'official_site' and s.url = '$C1') or (s.kind = 'organizer_notice' and s.url = '$C2'))")" "8/2/3"
check "休市：anon 看得到公開場地的 7 段，草稿（戊）的看不到" eq \
  "$(val $DB "set role anon; select count(id) from public.venue_closures")" 7
check "休市：anon 打開場地頁，由近到遠列出來、出處是公告" eq \
  "$(val $DB "set role anon; select string_agg((k ->> 'during') || '=' || (k -> 'source' ->> 'title'), ',' order by n)
              from jsonb_array_elements(public.get_venue_detail((select short_id from public.v_venue_cards where name = '測試甲休市市場'))
                                        -> 'closures') with ordinality as t(k, n)")" \
  "[$(day 10),$(day 11))=測試休市公告,[$(day 30),$(day 35))=測試休市公告,[$(day 50),$(day 51))=測試休市公告"
cl_log() { # cl_log <寫入包代碼>：每一組每個場地的結果（新增/已經有/重疊的第幾段；不動的寫原因）
  val $DB "select string_agg((g ->> 'group') || ':' || (x ->> 'index') || ':'
                    || case jsonb_typeof(x -> 'result')
                         when 'object' then (x -> 'result' ->> 'created') || '/' || (x -> 'result' ->> 'unchanged') || '/' || (x -> 'result' ->> 'overlaps')
                         else x ->> 'result' end, ',' order by (g ->> 'group')::int, (x ->> 'index')::int)
           from private.audit_log a, jsonb_array_elements(a.diff -> 'closures' -> 'log') as g, jsonb_array_elements(g -> 'venues') as x
           where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '$1'" || echo "查詢失敗-$RANDOM$RANDOM"
}
check "休市：稽核紀錄有每個場地的結果" eq "$(cl_log 20991503-test-closure)" \
  "1:1:deleted,1:2:2/0/[],1:3:2/0/[],1:4:1/0/[3],2:1:1/1/[],2:2:2/0/[]"
check "休市：稽核紀錄有每一組的公告與來源代碼（就是那幾段休市的來源）" eq \
  "$(val $DB "select string_agg((g ->> 'group') || ':' || (g -> 'source' ->> 'url') || ':'
                      || (select count(*) from public.venue_closures c where c.source_id = (g ->> 'source_id')::uuid), ',' order by (g ->> 'group')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'closures' -> 'log') as g
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991503-test-closure'")" \
  "1:$C1:5,2:$C2:3"
check "休市：公開紀錄不印名稱、公開說明與公告名稱" eval '! grep -q "休市市場\|測試說明\|測試休市公告\|打電話問到的$" "$tmp/stdout"'
after="$(footprint $DB)/$(closuresum $DB)"
run $DB apply "$tmp/clgood"
check "休市再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "休市再跑一次：什麼都沒變" eq "$(footprint $DB)/$(closuresum $DB)" "$after"

# 創辦人確認公告是對的，取消乙自己登錄的那一段；新的一包：第 1 組（同一份公告）乙補上那一段、甲都有了；
# 第 2 組（新的公告）全部都有了 → 不建資料來源
as_admin_sql $DB "do \$\$ declare v_id uuid; begin
  select c.id into v_id from public.venue_closures c join public.venues v on v.id = c.venue_id
  where v.name = '測試乙休市市場' and c.reason = 'typhoon';
  perform public.admin_delete_closure(v_id);
end \$\$;"
cat >"$tmp/clnew/20991504-test-closure-new.json" <<JSON
{"format":1,"id":"20991504-test-closure-new","label":"測試：休市補上重疊的那一段","made_on":"2099-01-01","publish":false,"replace_drafts":[],"files":[],
 "closures":[
  $(cl_group official_site "$C1" "$(cl_period 30 34 lunar_new_year "$CL_NOTE")" "$(cl_venue 測試甲休市市場),$(cl_venue 測試乙休市市場)"),
  $(cl_group official_site "$C3" "$(cl_period 10 10 other),$(cl_period 50 50 other)" "$(cl_venue 測試甲休市市場)")]}
JSON
sources_before="$(val $DB "select count(*) from public.data_sources")"
run $DB apply "$tmp/clnew"
check "休市新的一包：結束碼 0" [ "$code" -eq 0 ]
check "休市新的一包：報告新增、已經有的不動，沒有重疊" has "- 20991504-test-closure-new：休市新增 1 段（1 個場地）（已經有了、不動 3）"
check "休市新的一包：沒有重疊就沒有黃色提醒" lacks "段休市沒有寫"
check "休市新的一包：乙的那一段寫進去了；全部都已經有的那份公告不建資料來源" eq \
  "$(val $DB "select string_agg((lower(c.during) - date '$T0') || ':' || c.reason, ',' order by c.during)
              from public.venue_closures c join public.venues v on v.id = c.venue_id where v.name = '測試乙休市市場'")/$(($(val $DB "select count(*) from public.data_sources") - sources_before))" \
  "10:other,30:lunar_new_year/1"
check "休市新的一包：稽核紀錄裡，沒有寫入的那份公告沒有來源代碼" eq \
  "$(cl_log 20991504-test-closure-new)/$(val $DB "select string_agg((g ->> 'group') || ':' || (jsonb_typeof(g -> 'source_id') = 'string')::text, ',' order by (g ->> 'group')::int)
              from private.audit_log a, jsonb_array_elements(a.diff -> 'closures' -> 'log') as g
              where a.table_name = 'data_sync' and a.diff ->> 'bundle' = '20991504-test-closure-new'")" \
  "1:1:0/1/[],1:2:1/0/[],2:1:0/2/[]/1:true,2:false"

# ---- 20. 新聞報導當營業時段、攤位費的來源（測試用寫入包；ADR-0017 補充四十三） ----
DB=vl_sync_news
fresh $DB
nw_src='{"kind":"news","title":"測試租金報導","publisher":"測試通訊社","url":"https://news.example.org/rent/1"}'
mkdir -p "$tmp/nwgood" "$tmp/nwbad"
cat >"$tmp/nwgood/20991601-test-news.json" <<JSON
{"format":1,"id":"20991601-test-news","label":"測試：新聞報導當來源","made_on":"2099-01-01","publish":true,"replace_drafts":[],
 "files":[{"entity_type":"venues","file_name":"測試資料集.csv","source":$src,
   "rows":[$(fe_venue 2 測試子報導市場 120.68000 24.14000),$(fe_venue 3 測試丑報導市場 120.68380 24.13940)]},
  {"entity_type":"stall_fee_plans","file_name":"測試攤位費.csv","source":$nw_src,"rows":[$(fe_plan 2 測試子報導市場 豬肉攤 food 1800)]},
  {"entity_type":"venue_sessions","file_name":"測試營業時段.csv","source":$nw_src,
   "rows":[$(ss_row 2 測試丑報導市場 night_market '{"kind":"daily"}' 17:00 23:00)]}]}
JSON
before="$(footprint $DB)"
nw_bad() { # nw_bad <jq 改法>：改過的寫入包整包不寫、資料庫沒有改動
  jq "$1" "$tmp/nwgood/20991601-test-news.json" >"$tmp/nwbad/20991601-test-news.json"
  run $DB apply "$tmp/nwbad"
  [ "$code" -eq 1 ] && has "全部退回" && eq "$(footprint $DB)" "$before"
}
check "新聞來源：場地檔不能用新聞報導，整包不寫" nw_bad '.files[0].source = .files[1].source'
check "新聞來源：攤位費沒寫是哪一家媒體，整包不寫" nw_bad '.files[1].source.publisher = null'
check "新聞來源：營業時段沒附網址，整包不寫" nw_bad '.files[2].source.url = null'
check "新聞來源：網址不是 https，整包不寫" nw_bad '.files[1].source.url = "http://news.example.org/rent/1"'
check "新聞來源：社群貼文還是不收，整包不寫" nw_bad '.files[1].source.kind = "official_social"'
nw_line="- 20991601-test-news：場地新增 2、營業時段新增 1、攤位費方案新增 1；發佈 2"
run $DB dry-run "$tmp/nwgood"
check "新聞來源試跑：預告新增幾筆" has "$nw_line"
check "新聞來源試跑：資料庫沒有改動" eq "$(footprint $DB)" "$before"
run $DB apply "$tmp/nwgood"
check "新聞來源：結束碼 0" [ "$code" -eq 0 ]
check "新聞來源：報告" has "$nw_line"
check "新聞來源：攤位費、營業時段都是待驗證、沒有確認時間" eq \
  "$(val $DB "select string_agg(x.verification_level || ':' || (x.verified_at is null)::text, ',')
              from (select verification_level, verified_at from public.stall_fee_plans
                    union all select verification_level, verified_at from public.venue_sessions) as x")" "unverified:true,unverified:true"
check "新聞來源：一個檔案建一筆資料來源，只引用事實、不能原樣轉載" eq \
  "$(val $DB "select string_agg(kind || ':' || title || ':' || publisher || ':' || url || ':' || license || ':' || may_redistribute || ':' || coalesce(attribution_text, '-'), ',')
              from public.data_sources where kind = 'news'")" \
  "news:測試租金報導:測試通訊社:https://news.example.org/rent/1:fact_only:false:-,news:測試租金報導:測試通訊社:https://news.example.org/rent/1:fact_only:false:-"
nw_detail() { # nw_detail <場地名稱> <fee_plans|sessions>：anon 在場地頁看到的那一筆的來源
  val $DB "set role anon; select string_agg((x -> 'source' ->> 'kind') || ':' || (x -> 'source' ->> 'publisher') || ':' || (x -> 'source' ->> 'title') || ':' || (x -> 'source' ->> 'url'), ',')
           from jsonb_array_elements(public.get_venue_detail((select short_id from public.v_venue_cards where name = '$1')) -> '$2') as x"
}
check "新聞來源：anon 在場地頁看得到攤位費是哪一家媒體的哪一篇" eq "$(nw_detail 測試子報導市場 fee_plans)" \
  "news:測試通訊社:測試租金報導:https://news.example.org/rent/1"
check "新聞來源：anon 在場地頁看得到營業時段是哪一家媒體的哪一篇" eq "$(nw_detail 測試丑報導市場 sessions)" \
  "news:測試通訊社:測試租金報導:https://news.example.org/rent/1"
check "新聞來源：場地本身的來源還是政府開放資料" eq \
  "$(val $DB "select string_agg(s.kind::text, ',') from public.venues v join public.data_sources s on s.id = v.source_id")" "gov_open_data,gov_open_data"
check "新聞來源：公開紀錄不印名稱、媒體、標題與網址" eval '! grep -q "報導市場\|測試通訊社\|測試租金報導\|news.example.org" "$tmp/stdout"'
after="$(footprint $DB)"
run $DB apply "$tmp/nwgood"
check "新聞來源再跑一次：說之前已經寫入過" has "之前已經寫入過，這次略過"
check "新聞來源再跑一次：什麼都沒變" eq "$(footprint $DB)" "$after"

for d in $TPL vl_sync_repo vl_sync_prod vl_sync_rules vl_sync_bad vl_sync_empty vl_sync_oldrpc vl_sync_oldrpc2 vl_sync_oldrpc3 \
  vl_sync_nostall vl_sync_norecruit vl_sync_noclosure vl_sync_noclosed vl_sync_nopaused vl_sync_nocontact vl_sync_nocorrect vl_sync_noend vl_sync_nonews vl_sync_nofix \
  vl_sync_oldpublish vl_sync_noadmin vl_sync_loc vl_sync_from vl_sync_legal vl_sync_kind vl_sync_district vl_sync_rmsession vl_sync_alias \
  vl_sync_stall vl_sync_recruit vl_sync_address vl_sync_closed vl_sync_paused vl_sync_contact vl_sync_feeend vl_sync_desc vl_sync_closure vl_sync_news; do
  q -d postgres -c "drop database if exists $d with (force)" >/dev/null
done
echo "直接寫入資料庫測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
