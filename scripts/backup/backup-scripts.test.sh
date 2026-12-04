#!/usr/bin/env bash
# 備份腳本的離線自我測試：不連網路、不需要 Supabase、Docker 或 R2。
# 涵蓋 copy-blocks.awk（計數、過濾）、prune-plan.sh、backup-days.sh、r2-endpoint.sh、crypt.sh、compare-counts.sh、
# make-backup.sh（用假的 supabase 指令）。restore-drill.sh 需要 Docker，由 GitHub 上的備份演練驗證。
# 執行：bash scripts/backup/backup-scripts.test.sh（CI 的 app job 也會跑）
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
    sed 's/^/    | /' "$tmp/out" 2>/dev/null | head -20
  fi
}
has() { grep -qF -- "$1" "$tmp/out"; }
lacks() { ! grep -qF -- "$1" "$tmp/out"; }
same() { [ "$(cat "$tmp/out")" = "$1" ]; }
# code_is <結束碼> [另一個條件…]：上一個指令的結束碼（$code）相符，而且另一個條件也成立。
# check 只計分它收到的那一個指令；寫成「check … [ "$code" -eq 0 ] && same 1」時，&& 後面的條件不成立也不會算失敗。
code_is() {
  local want="$1"
  shift
  [ "$code" -eq "$want" ] || return 1
  [ $# -eq 0 ] || "$@"
}

# ---- copy-blocks.awk ----
# 仿 pg_dump --data-only --use-copy --quote-all-identifier 的輸出；資料列以 tab 分欄
cat >"$tmp/data.sql" <<'EOF'
SET session_replication_role = replica;
SET statement_timeout = 0;
SELECT pg_catalog.set_config('search_path', '', false);

--
-- Data for Name: users; Type: TABLE DATA; Schema: auth; Owner: supabase_auth_admin
--

COPY "auth"."users" ("instance_id", "id", "email") FROM stdin;
\N	11111111-1111-1111-1111-111111111111	someone@example.com
\.

COPY "public"."counties" ("code", "name") FROM stdin;
63000	臺北市
64000	高雄市
66000	臺中市
\.

COPY "private"."app_settings" ("key", "value") FROM stdin;
note	反斜線跳脫：x\\.
empty
\.

COPY "storage"."objects" ("id", "name") FROM stdin;
\.

SELECT pg_catalog.setval('"auth"."refresh_tokens_id_seq"', 1, false);
SELECT pg_catalog.setval('"public"."venue_seq"', 42, true);
RESET ALL;
EOF

awk -v mode=count -f "$here/copy-blocks.awk" "$tmp/data.sql" >"$tmp/out" 2>&1
check "計數：每張表一行、空表為 0、跳脫的反斜線不算結尾" same "$(printf 'auth.users\t1\npublic.counties\t3\nprivate.app_settings\t2\nstorage.objects\t0')"

awk -v mode=filter -v keep=public,private -f "$here/copy-blocks.awk" "$tmp/data.sql" >"$tmp/out" 2>&1
check "過濾：保留 public 的 COPY" has 'COPY "public"."counties"'
check "過濾：保留 private 的 COPY 與資料" has '反斜線跳脫：x\\.'
check "過濾：拿掉 auth 的 COPY" lacks '"auth"."users"'
check "過濾：拿掉 auth 的資料列" lacks 'someone@example.com'
check "過濾：拿掉 storage 的 COPY" lacks '"storage"."objects"'
check "過濾：拿掉 auth 的序號" lacks 'refresh_tokens_id_seq'
check "過濾：保留 public 的序號" has 'venue_seq'
check "過濾：其他 SQL 原樣保留" has 'SET session_replication_role = replica;'
check "過濾：結尾的 RESET ALL 保留" has 'RESET ALL;'
check "過濾：區塊結尾數量正確（public、private 各一）" [ "$(grep -cx '\\\.' "$tmp/out")" -eq 2 ]

head -n 16 "$tmp/data.sql" >"$tmp/cut.sql" # 停在 counties 區塊中間
awk -v mode=count -f "$here/copy-blocks.awk" "$tmp/cut.sql" >"$tmp/out" 2>&1
code=$?
check "dump 被截斷：結束碼 2" [ "$code" -eq 2 ]
check "dump 被截斷：說明哪張表不完整" has "public.counties"

# ---- prune-plan.sh ----
now="$(date -u -d '2026-12-02 03:00:00' +%s)"
names_for() { # names_for <從幾天前> <到幾天前>：每天一份
  local d
  for d in $(seq "$1" "$2"); do date -u -d "@$((now - d * 86400))" +'vendorlife-%Y%m%dT%H%M%SZ.tar.gz.gpg'; done
}
names_for 0 49 | bash "$here/prune-plan.sh" "$now" >"$tmp/out" 2>&1
check "保留 35 天：50 份刪 14 份（第 36～49 天）" [ "$(wc -l <"$tmp/out")" -eq 14 ]
check "剛好 35 天的那份保留" lacks "$(names_for 35 35)"
check "36 天的那份刪除" has "$(names_for 36 36)"
names_for 100 104 | bash "$here/prune-plan.sh" "$now" >"$tmp/out" 2>&1
check "全部很舊但只有 5 份：一份都不刪（至少留 7 份）" [ ! -s "$tmp/out" ]
names_for 100 109 | bash "$here/prune-plan.sh" "$now" >"$tmp/out" 2>&1
check "全部很舊、共 10 份：只刪最舊的 3 份" [ "$(wc -l <"$tmp/out")" -eq 3 ]
check "全部很舊、共 10 份：最新的不刪" lacks "$(names_for 100 100)"
{ names_for 40 60; printf '%s\n' notes.txt vendorlife-20200101T000000Z.tar.gz.age vendorlife-bad.tar.gz.gpg; } |
  bash "$here/prune-plan.sh" "$now" >"$tmp/out" 2>&1
check "不認得的檔名一律不碰" lacks "notes.txt"
check "舊格式（.age）不碰" lacks ".age"
printf '' | bash "$here/prune-plan.sh" "$now" >"$tmp/out" 2>&1
code=$?
check "沒有任何檔案：結束碼 0、不輸出" code_is 0 [ ! -s "$tmp/out" ]
bash "$here/prune-plan.sh" abc </dev/null >"$tmp/out" 2>&1
code=$?
check "參數不是數字：結束碼 2" [ "$code" -eq 2 ]

# ---- backup-days.sh（依台灣日期整理每日備份）----
# 「現在」＝台灣 12/5 03:17（UTC 12/4 19:17）；檔名用 UTC 時間
now="$(date -u -d '2026-12-04 19:17:00' +%s)"
bk() { printf 'vendorlife-%s.tar.gz.gpg\n' "$@"; }
# 實際的紀錄（2026-12-04 查到的）：台灣 12/2 12:19、12/2 23:37、12/4 04:10、12/5 00:32，12/3 整天沒有
bk 20261202T041943Z 20261202T153744Z 20261203T201050Z 20261204T163212Z |
  bash "$here/backup-days.sh" "$now" >"$tmp/out" 2>&1
check "最近 7 天：從第一份備份那天開始列、台灣日期、漏掉的那天是 0" same "$(printf '2026-12-02\t2\n2026-12-03\t0\n2026-12-04\t1\n2026-12-05\t1')"
bk 20261202T041943Z 20261202T153744Z 20261203T201050Z 20261204T163212Z |
  bash "$here/backup-days.sh" "$now" 1 >"$tmp/out" 2>&1
check "只看今天：UTC 12/4 16:32 是台灣 12/5" same "$(printf '2026-12-05\t1')"
bk 20261204T155959Z | bash "$here/backup-days.sh" "$now" 2 >"$tmp/out" 2>&1
check "台灣 23:59:59 的備份算前一天" same "$(printf '2026-12-04\t1\n2026-12-05\t0')"
bk 20261204T155959Z 20261204T160000Z | bash "$here/backup-days.sh" "$now" 1 >"$tmp/out" 2>&1
check "台灣 00:00:00 的備份算當天" same "$(printf '2026-12-05\t1')"
bk 20261204T191700Z 20261204T191800Z 29991231T000000Z | bash "$here/backup-days.sh" "$now" 1 >"$tmp/out" 2>&1
check "比現在晚的檔名不算（剛好等於現在的算）" same "$(printf '2026-12-05\t1')"
bk 20261204T191800Z 29991231T000000Z | bash "$here/backup-days.sh" "$now" 1 >"$tmp/out" 2>&1
code=$?
check "只有比現在晚的怪檔：當作還沒有備份（不會讓補跑一直跳過）" code_is 0 [ ! -s "$tmp/out" ]
{ bk 20261204T170000Z; printf '%s\n' notes.txt vendorlife-20261204T170000Z.tar.gz.age vendorlife-bad.tar.gz.gpg; } |
  bash "$here/backup-days.sh" "$now" 1 >"$tmp/out" 2>&1
check "不認得的檔名一律不算（舊格式 .age 同一時刻也不算）" same "$(printf '2026-12-05\t1')"
for d in $(seq 1 20); do date -u -d "@$((now - d * 86400))" +'vendorlife-%Y%m%dT%H%M%SZ.tar.gz.gpg'; done |
  bash "$here/backup-days.sh" "$now" >"$tmp/out" 2>&1
check "備份很久了、只有今天還沒做：列滿 7 天、今天 0" same "$(printf '2026-11-29\t1\n2026-11-30\t1\n2026-12-01\t1\n2026-12-02\t1\n2026-12-03\t1\n2026-12-04\t1\n2026-12-05\t0')"
printf '' | bash "$here/backup-days.sh" "$now" >"$tmp/out" 2>&1
code=$?
check "沒有任何備份：結束碼 0、不輸出" code_is 0 [ ! -s "$tmp/out" ]
bash "$here/backup-days.sh" abc </dev/null >"$tmp/out" 2>&1
code=$?
check "現在不是數字：結束碼 2" [ "$code" -eq 2 ]
bash "$here/backup-days.sh" "$now" 0 </dev/null >"$tmp/out" 2>&1
code=$?
check "天數是 0：結束碼 2" [ "$code" -eq 2 ]

# ---- r2-endpoint.sh ----
ID=0123456789abcdef0123456789abcdef
endpoint() {
  R2_ACCOUNT_ID="$1" bash "$here/r2-endpoint.sh" >"$tmp/out" 2>&1
  code=$?
}
endpoint "$ID"
check "帳戶 ID → 端點" same "https://$ID.r2.cloudflarestorage.com"
endpoint "${ID^^}"
check "大寫帳戶 ID → 轉小寫" same "https://$ID.r2.cloudflarestorage.com"
endpoint "https://$ID.r2.cloudflarestorage.com/vendorlife-backup"
check "貼整串端點（含 bucket 路徑）→ 只取主機" same "https://$ID.r2.cloudflarestorage.com"
endpoint "$ID.eu.r2.cloudflarestorage.com"
check "歐盟管轄區端點保留" same "https://$ID.eu.r2.cloudflarestorage.com"
endpoint "https://dash.cloudflare.com/$ID/r2"
check "貼成 dashboard 網址：擋下" [ "$code" -eq 1 ]
check "貼成 dashboard 網址：說明要貼什麼" has "::error title=R2_ACCOUNT_ID 格式不對::"
endpoint ""
check "空白：擋下" [ "$code" -eq 1 ]

# ---- crypt.sh ----
printf '機密內容 secret-content 123\n' >"$tmp/plain.txt"
BACKUP_PASSPHRASE='correct horse battery staple 99' bash "$here/crypt.sh" encrypt <"$tmp/plain.txt" >"$tmp/cipher" 2>"$tmp/out"
check "加密成功" [ -s "$tmp/cipher" ]
check "密文裡看不到明文" bash -c "! grep -q secret-content '$tmp/cipher'"
BACKUP_PASSPHRASE='correct horse battery staple 99' bash "$here/crypt.sh" decrypt <"$tmp/cipher" >"$tmp/back.txt" 2>"$tmp/out"
check "同一組密碼解得回原文" cmp -s "$tmp/plain.txt" "$tmp/back.txt"
BACKUP_PASSPHRASE='wrong passphrase 0000000' bash "$here/crypt.sh" decrypt <"$tmp/cipher" >"$tmp/back.txt" 2>"$tmp/out"
code=$?
check "密碼錯：結束碼 1" [ "$code" -eq 1 ]
check "密碼錯：說明要對照密碼 App" has "::error title=備份解不開::"
check "密碼錯：沒有吐出內容" [ ! -s "$tmp/back.txt" ]
BACKUP_PASSPHRASE= bash "$here/crypt.sh" encrypt <"$tmp/plain.txt" >"$tmp/cipher2" 2>"$tmp/out"
code=$?
check "沒有密碼：結束碼 1" [ "$code" -eq 1 ]
check "沒有密碼：說明缺少" has "::error title=缺少備份密碼::"

# ---- compare-counts.sh ----
printf 'public.a\t3\nprivate.b\t0\n' >"$tmp/want.tsv"
printf 'private.b\t0\npublic.a\t3\n' >"$tmp/got.tsv"
bash "$here/compare-counts.sh" "$tmp/want.tsv" "$tmp/got.tsv" >"$tmp/out" 2>&1
code=$?
check "列數一致：結束碼 0" [ "$code" -eq 0 ]
check "列數一致：摘要" has "✓ 2 張表、共 3 列，和備份紀錄完全一致"
printf 'public.a\t2\npublic.c\t1\n' >"$tmp/got.tsv"
bash "$here/compare-counts.sh" "$tmp/want.tsv" "$tmp/got.tsv" >"$tmp/out" 2>&1
code=$?
check "有差異：結束碼 1" [ "$code" -eq 1 ]
check "有差異：列數不同" has "列數不同：public.a（備份 3、還原後 2）"
check "有差異：少了表" has "還原後少了這張表：private.b"
check "有差異：多了表" has "還原後多了備份裡沒有的表：public.c"
check "有差異：總數" has "共 3 項不一致"

# ---- make-backup.sh（假的 supabase：dump 寫出假檔、query 回版本資訊）----
mkdir -p "$tmp/bin"
cat >"$tmp/bin/supabase" <<'EOF'
#!/usr/bin/env bash
args=" $* "
out=""
prev=""
for a in "$@"; do [ "$prev" = "-f" ] && out="$a"; prev="$a"; done
if [[ "$args" == *" db dump "* ]]; then
  if [[ "$args" == *" --role-only "* ]]; then printf -- '-- roles\n' >"$out"
  elif [[ "$args" == *" --data-only "* ]]; then cp "$FAKE_DATA" "$out"
  else printf 'CREATE TABLE IF NOT EXISTS "public"."counties" ("code" text);\n' >"$out"
  fi
elif [[ "$args" == *" db query "* ]]; then printf '%s\n' "$FAKE_META"
else
  echo "假的 supabase 不認得：$*" >&2
  exit 9
fi
EOF
chmod +x "$tmp/bin/supabase"
printf 'postgresql://postgres.abcdefghijklmnopqrst:pw@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres' >"$tmp/conn"
META='[{"server_version":"17.4","extensions":"[{\"name\":\"postgis\",\"schema\":\"extensions\"}]","migrations":["20261130000001","20261201000003"]}]'
backup() { # backup <資料檔> → 結束碼存在 $code
  rm -f "$tmp/backup.gpg"
  PATH="$tmp/bin:$PATH" FAKE_DATA="$1" FAKE_META="$META" TMPDIR="$tmp/work" BACKUP_PASSPHRASE='correct horse battery staple 99' \
    bash "$here/make-backup.sh" "$tmp/conn" "$tmp/backup.gpg" >"$tmp/out" 2>&1
  code=$?
}
mkdir -p "$tmp/work"
backup "$tmp/data.sql"
check "產生備份：成功" [ "$code" -eq 0 ]
check "產生備份：摘要只有數量" has "資料表 4 張、共 6 列，migration 2 支，PostgreSQL 17.4"
check "產生備份：畫面沒有資料內容" lacks "someone@example.com"
check "產生備份：明文暫存檔已刪除" [ -z "$(ls -A "$tmp/work")" ]
mkdir -p "$tmp/x"
BACKUP_PASSPHRASE='correct horse battery staple 99' bash "$here/crypt.sh" decrypt <"$tmp/backup.gpg" | tar -C "$tmp/x" -xzf -
check "產生備份：解得開且有四個檔" [ "$(ls "$tmp/x" | sort | paste -sd ' ' -)" = "data.sql manifest.json roles.sql schema.sql" ]
jq -c '{v: .server_version, e: .extensions, m: .migrations, t: .tables}' "$tmp/x/manifest.json" >"$tmp/out"
check "manifest：版本、擴充套件、migration、逐表列數" same '{"v":"17.4","e":[{"name":"postgis","schema":"extensions"}],"m":["20261130000001","20261201000003"],"t":{"auth.users":1,"public.counties":3,"private.app_settings":2,"storage.objects":0}}'

grep -v '^6[346]000' "$tmp/data.sql" >"$tmp/nocounties.sql"
backup "$tmp/nocounties.sql"
check "縣市表是空的：擋下" [ "$code" -eq 1 ]
check "縣市表是空的：說明內容不完整" has "::error title=備份內容不完整::"
check "縣市表是空的：不產生備份檔" [ ! -e "$tmp/backup.gpg" ]
check "縣市表是空的：明文暫存檔也刪除" [ -z "$(ls -A "$tmp/work")" ]

# ---- r2.sh（假的 aws：用一個檔案模擬 R2 上的物件，每行「key<TAB>大小」）----
mkdir -p "$tmp/abin"
cat >"$tmp/abin/aws" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$FAKE_ARGS"
[ "$1" = --endpoint-url ] && { printf '%s\n' "$2" >"$FAKE_ENDPOINT"; shift 2; }
printf '%s %s %s\n' "$AWS_DEFAULT_REGION" "$AWS_REQUEST_CHECKSUM_CALCULATION" "$AWS_RESPONSE_CHECKSUM_VALIDATION" >"$FAKE_ENDPOINT.env"
op="$2"
if [ -n "${FAKE_ERR:-}" ] && { [ -z "${FAKE_ERR_ON:-}" ] || [ "$op" = "$FAKE_ERR_ON" ]; }; then
  echo "An error occurred ($FAKE_ERR) when calling the $op operation: $FAKE_ERR" >&2
  exit 254
fi
arg() { local want="$1"; shift; while [ $# -gt 0 ]; do [ "$1" = "$want" ] && { printf '%s' "$2"; return; }; shift; done; }
key="$(arg --key "$@")"
case "$op" in
  list-objects-v2)
    prefix="$(arg --prefix "$@")"
    awk -F '\t' -v p="$prefix" 'index($1, p) == 1 { printf "%s{\"Key\":\"%s\",\"Size\":%s}", (n++ ? "," : ""), $1, $2 } END { print "" }' "$FAKE_STATE" |
      { read -r items; if [ -n "$items" ]; then echo "{\"Contents\":[$items]}"; else echo '{"Prefix":"x"}'; fi; } ;;
  put-object)
    [ -n "${FAKE_LOSE:-}" ] && exit 0
    printf '%s\t%s\n' "$key" "${FAKE_SIZE:-$(wc -c <"$(arg --body "$@")" | tr -d ' ')}" >>"$FAKE_STATE" ;;
  delete-object) awk -F '\t' -v k="$key" '$1 != k' "$FAKE_STATE" >"$FAKE_STATE.new"; mv "$FAKE_STATE.new" "$FAKE_STATE" ;;
  get-object) echo "downloaded $key" >"${@: -1}" ;;
esac
EOF
chmod +x "$tmp/abin/aws"
R2_SECRET='super-secret-r2-key-value'
r2() { # r2 <r2.sh 參數…> → 結束碼存在 $code；標準輸出與錯誤都收進 $tmp/out
  PATH="$tmp/abin:$PATH" FAKE_ARGS="$tmp/rargs" FAKE_STATE="$tmp/state" FAKE_ENDPOINT="$tmp/endpoint" \
    R2_ACCOUNT_ID="${R2_ID_UNDER_TEST:-$ID}" R2_ACCESS_KEY_ID=key-id R2_SECRET_ACCESS_KEY="$R2_SECRET" R2_BUCKET=vendorlife-backup \
    bash "$here/r2.sh" "$@" >"$tmp/out" 2>&1
  code=$?
}
daily() { sed 's#^#daily/#; s#$#\t100#'; } # 檔名 → state 行
: >"$tmp/state"
: >"$tmp/rargs"
printf 'x' >"$tmp/vendorlife-20261202T031700Z.tar.gz.gpg"
r2 upload "$tmp/vendorlife-20261202T031700Z.tar.gz.gpg"
check "上傳：成功" [ "$code" -eq 0 ]
check "上傳：確認存在且大小一致才回報" has "✓ 已上傳到 R2：daily/vendorlife-20261202T031700Z.tar.gz.gpg（1 位元組，大小一致）"
check "上傳：放在 bucket 的 daily/" grep -qF "s3api put-object --bucket vendorlife-backup --key daily/vendorlife-20261202T031700Z.tar.gz.gpg" "$tmp/rargs"
check "上傳：金鑰不在指令參數裡" bash -c "! grep -qF '$R2_SECRET' '$tmp/rargs'"
check "上傳：端點由帳戶 ID 組成" [ "$(cat "$tmp/endpoint")" = "https://$ID.r2.cloudflarestorage.com" ]
check "上傳：region=auto、checksum 只在必要時（Cloudflare 建議）" [ "$(cat "$tmp/endpoint.env")" = "auto when_required when_required" ]
: >"$tmp/state"
FAKE_LOSE=1 r2 upload "$tmp/vendorlife-20261202T031700Z.tar.gz.gpg"
check "上傳後清單裡沒有：擋下" [ "$code" -eq 1 ]
check "上傳後清單裡沒有：說明" has "::error title=上傳後找不到備份::"
: >"$tmp/state"
FAKE_SIZE=99 r2 upload "$tmp/vendorlife-20261202T031700Z.tar.gz.gpg"
check "上傳後大小不符：擋下" [ "$code" -eq 1 ]
check "上傳後大小不符：說明" has "::error title=上傳後大小不符::"

# r2.sh 用真實時間判斷，所以這裡也用真實時間產生檔名；每份再多舊半天，避開剛好卡在 35 天界線、隨執行時刻翻轉
real_now="$(date -u +%s)"
for d in $(seq 0 49); do date -u -d "@$((real_now - d * 86400 - 43200))" +'vendorlife-%Y%m%dT%H%M%SZ.tar.gz.gpg'; done | daily >"$tmp/state"
printf 'checks/write-check-old\t3\n' >>"$tmp/state"
r2 prune
check "清理：成功" [ "$code" -eq 0 ]
check "清理：摘要（35.5 天以上的 15 份刪除）" has "✓ R2 上原有 50 份備份，刪除 15 份超過 35 天的舊檔，剩 35 份"
check "清理：真的刪掉了" [ "$(grep -c '^daily/' "$tmp/state")" -eq 35 ]
check "清理：不碰 daily/ 以外的檔案" grep -q '^checks/write-check-old' "$tmp/state"
: >"$tmp/state"
r2 prune
check "清理：沒有任何備份也不出錯" has "✓ R2 上原有 0 份備份，刪除 0 份超過 35 天的舊檔，剩 0 份"

# today／coverage：r2.sh 用真實時間判斷，這裡也用真實時間產生檔名（每天一份，時刻＝現在，所以剛好落在最近 10 個台灣日期）
tw_day() { date -u -d "@$((real_now + 28800 - $1 * 86400))" +%F; } # 第幾天前的台灣日期
for d in $(seq 0 9); do date -u -d "@$((real_now - d * 86400))" +'vendorlife-%Y%m%dT%H%M%SZ.tar.gz.gpg'; done | daily >"$tmp/state"
r2 today
check "今天有備份：印 1" code_is 0 same 1
GITHUB_STEP_SUMMARY="$tmp/summary" r2 coverage
check "最近 7 天都有：綠燈說明" code_is 0 has "✓ 最近 7 天（台灣日期）每天都有備份"
check "最近 7 天都有：沒有黃燈" lacks "::warning"
check "最近 7 天都有：寫進執行摘要" grep -qF "✓ 最近 7 天（台灣日期）每天都有備份" "$tmp/summary"
for d in 1 3 4 5 6 7 8 9; do date -u -d "@$((real_now - d * 86400))" +'vendorlife-%Y%m%dT%H%M%SZ.tar.gz.gpg'; done | daily >"$tmp/state"
printf 'daily/vendorlife-29991231T000000Z.tar.gz.gpg\t100\n' >>"$tmp/state"
r2 today
check "今天還沒有（比現在晚的怪檔不算）：印 0" code_is 0 same 0
r2 coverage
check "漏了 2 天：還是成功（不算失敗）" [ "$code" -eq 0 ]
check "漏了 2 天：黃燈寫出哪幾天（由舊到新、頓號分開）" has "::warning title=有 2 天沒有備份::$(tw_day 2)、$(tw_day 0)（台灣日期）沒有備份"
check "漏了 2 天：摘要" has "最近 7 天（台灣日期）有 2 天沒有備份：$(tw_day 2)、$(tw_day 0)"
: >"$tmp/state"
r2 today
check "R2 還沒有備份：今天印 0" code_is 0 same 0
r2 coverage
check "R2 還沒有備份：黃燈" code_is 0 has "::warning title=R2 裡還沒有備份::"
FAKE_ERR="AccessDenied" r2 today
check "讀不到 R2：today 擋下（不會當成「還沒備份」再做一份）" code_is 1 has "::error title=R2 金鑰沒有權限::"
FAKE_ERR="AccessDenied" r2 coverage
check "讀不到 R2：coverage 擋下" [ "$code" -eq 1 ]

{ names_for 3 5; printf '%s\n' notes.txt vendorlife-29991231T000000Z.tar.gz.age; } | daily >"$tmp/state"
r2 latest "$tmp/latest.gpg"
check "下載最新：成功" [ "$code" -eq 0 ]
check "下載最新：挑的是最新一份（忽略不認得的檔名）" [ "$(cat "$tmp/latest.gpg")" = "downloaded daily/$(names_for 3 3)" ]
: >"$tmp/state"
r2 latest "$tmp/latest.gpg"
check "R2 還沒有備份：擋下" [ "$code" -eq 1 ]
check "R2 還沒有備份：說明先跑 backup" has "::error title=R2 裡還沒有備份::"

expect_r2_error() { # expect_r2_error <AWS 錯誤代碼或訊息> <預期標題>
  FAKE_ERR="$1" r2 prune
  check "AWS CLI 回「$1」：結束碼 1" [ "$code" -eq 1 ]
  check "AWS CLI 回「$1」：翻成「$2」" has "::error title=$2::"
}
expect_r2_error "NoSuchBucket" "找不到 R2 bucket"
expect_r2_error "InvalidAccessKeyId" "R2 金鑰不對"
expect_r2_error "AccessDenied" "R2 金鑰沒有權限"
expect_r2_error "NotImplemented" "R2 不支援這個請求"
expect_r2_error "EndpointConnectionError: Could not connect to the endpoint URL" "連不上 R2"

printf 'checks/write-check-20261202T041048Z\t3\ndaily/vendorlife-20261201T191700Z.tar.gz.gpg\t100\n' >"$tmp/state"
: >"$tmp/rargs"
r2 check
check "權限檢查：成功" [ "$code" -eq 0 ]
check "權限檢查：讀寫刪都試過、清掉舊試寫檔" has "✓ R2 權杖可以讀、寫、刪 vendorlife-backup（清掉試寫檔 2 個）"
check "權限檢查：試寫檔放在 checks/" grep -qE 'put-object --bucket vendorlife-backup --key checks/write-check-[0-9]{8}T[0-9]{6}Z ' "$tmp/rargs"
check "權限檢查：checks/ 清空" bash -c "! grep -q '^checks/' '$tmp/state'"
check "權限檢查：daily/ 的備份不受影響" grep -q '^daily/vendorlife-20261201T191700Z' "$tmp/state"
: >"$tmp/rargs"
r2 check read
check "只讀檢查：成功" has "✓ R2 權杖讀得到 vendorlife-backup"
check "只讀檢查：不試寫" bash -c "! grep -q 'put-object' '$tmp/rargs'"
FAKE_ERR="AccessDenied" FAKE_ERR_ON=list-objects-v2 r2 check
check "讀不到 bucket：擋下" [ "$code" -eq 1 ]
check "讀不到 bucket：說明範圍或名稱" has "::error title=R2 權杖讀不到 vendorlife-backup::"
FAKE_ERR="AccessDenied" FAKE_ERR_ON=put-object r2 check
check "讀得到但不能寫：擋下" [ "$code" -eq 1 ]
check "讀得到但不能寫：說明是唯讀" has "::error title=R2 權杖沒有寫入權限::"
FAKE_ERR="NoSuchBucket" FAKE_ERR_ON=list-objects-v2 r2 check
check "檢查時找不到 bucket：一般翻譯" has "::error title=找不到 R2 bucket::"
R2_ID_UNDER_TEST="not-an-id" r2 prune
check "帳戶 ID 格式錯：擋下" [ "$code" -eq 1 ]
check "帳戶 ID 格式錯：說明要貼什麼" has "::error title=R2_ACCOUNT_ID 格式不對::"

echo "備份腳本自我測試：通過 $passed、失敗 $failed"
[ "$failed" -eq 0 ]
