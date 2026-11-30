#!/usr/bin/env bash
# =====================================================================
# ADR-0008 驗收第 4 項：北極星 SQL 與 metrics_calculator.py funnel 對同一週匯出結果相同。
#
#   1) 在測試資料庫（已跑過 npm run db:test，有 migration 與 vltest 輔助函式）的交易內，
#      產生一週的合成事件（固定亂數種子；含示意場地點擊、台灣週日 23:30／週一 00:30 邊界、同人多次點擊）
#   2) 用 ADR §8 的北極星 SQL 算出 NS；用視圖算出「場地頁 → 可行動轉換率」
#   3) 以管理員（aal2）呼叫 admin_analytics_export('funnel', 週一, 週日) 匯出 user_id,stage
#   4) python3 -I metrics_calculator.py funnel 計算；outbound_click 的 users 必須等於 NS，
#      conversion_from_previous 必須等於轉換率
#   全部在交易內，最後 rollback，不留資料。只連本機測試資料庫（預設 vendor_life_test）。
#
# 用法：TEST_DB=vl_analytics PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres bash scripts/db/analytics-crosscheck.sh
# =====================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TEST_DB="${TEST_DB:-vendor_life_test}"
export PGHOST="${PGHOST:-/var/tmp/vl-pg}"
export PGPORT="${PGPORT:-54329}"
export PGUSER="${PGUSER:-postgres}"
CALC="$ROOT/.claude/skills/product-analytics/scripts/metrics_calculator.py"

if [[ "$TEST_DB" == "postgres" ]]; then
  echo "拒絕在 postgres 資料庫上執行" >&2
  exit 1
fi
if [[ ! -f "$CALC" ]]; then
  echo "找不到 $CALC（product-analytics 技能未安裝）" >&2
  exit 2
fi

OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

# 上上週的週一（已結束的完整台灣週）
WEEK="$(psql -X -q -t -A -d "$TEST_DB" -c "select (date_trunc('week', now() at time zone 'Asia/Taipei')::date - 14)::text")"
SUNDAY="$(psql -X -q -t -A -d "$TEST_DB" -c "select ('$WEEK'::date + 6)::text")"
echo "▶ 交叉驗證週：$WEEK（一）～ $SUNDAY（日）"

psql -X -q -v ON_ERROR_STOP=1 -d "$TEST_DB" <<SQL
\o /dev/null
begin;
select vltest.create_users();
delete from private.analytics_events;

-- 一個非示意場地（測試庫只有示意場地）
insert into public.venues (id, name, venue_kind, legal_basis, district_code, location, location_method, status, is_demo,
                           source_id, verification_level, verified_at)
select 'fe000002-0000-4000-a000-000000000001', '交叉驗證用真實場地', 'public_market', 'public_market', '66000020',
       extensions.st_setsrid(extensions.st_makepoint(120.69, 24.14), 4326)::extensions.geography, 'pin', 'published', false,
       v.source_id, 'staff_verified', now()
from public.venues v where v.id = 'de000001-0000-4000-a000-000000000001';

-- 合成資料：300 個安裝；每人有 app_open，約一半看場地頁，其中一部分點外部按鈕；
-- 部分點擊在示意場地（不算）、部分在週界前後（週日 23:30 屬前一週、下週一 00:00 屬下一週）
select setseed(0.20261130);
create temp table cc_installs as
select gen_random_uuid() as id, random() as r1, random() as r2, random() as r3
from generate_series(1, 300);

insert into private.analytics_events (occurred_at, install_id, event, venue_id, props, platform, app_version, schema_version)
select ('$WEEK'::date + (i.r1 * 6)::int)::timestamp at time zone 'Asia/Taipei' + interval '9 hours',
       i.id, 'app_open', null::uuid, '{"first_open":false,"id_rotated":false}'::jsonb, 'web', '1.0.0', 1
from cc_installs i
union all
select ('$WEEK'::date + (i.r1 * 6)::int)::timestamp at time zone 'Asia/Taipei' + interval '9 hours 5 minutes',
       i.id, 'venue_viewed', 'fe000002-0000-4000-a000-000000000001', '{"source":"find"}', 'web', '1.0.0', 1
from cc_installs i where i.r2 < 0.5
union all
-- 真實場地點擊（同一人可能點 1～3 次）
select ('$WEEK'::date + (i.r1 * 6)::int)::timestamp at time zone 'Asia/Taipei' + interval '9 hours 6 minutes' + n * interval '1 minute',
       i.id, 'outbound_click', 'fe000002-0000-4000-a000-000000000001',
       '{"target_type":"website","surface":"venue_detail"}', 'web', '1.0.0', 1
from cc_installs i, generate_series(1, 1 + (i.r3 * 2)::int) n where i.r2 < 0.3
union all
-- 示意場地點擊：不算北極星
select ('$WEEK'::date + 2)::timestamp at time zone 'Asia/Taipei' + interval '10 hours',
       i.id, 'outbound_click', 'de000001-0000-4000-a000-000000000001',
       '{"target_type":"website","surface":"venue_detail"}', 'web', '1.0.0', 1
from cc_installs i where i.r2 between 0.3 and 0.4
union all
-- 週界：週日 23:30（前一週）與下週一 00:00（下一週）
select ('$WEEK'::date - 1)::timestamp at time zone 'Asia/Taipei' + interval '23 hours 30 minutes',
       i.id, 'outbound_click', 'fe000002-0000-4000-a000-000000000001',
       '{"target_type":"navigate_apple","surface":"venue_detail"}', 'ios', '1.0.0', 1
from cc_installs i where i.r3 > 0.9
union all
select ('$WEEK'::date + 7)::timestamp at time zone 'Asia/Taipei',
       i.id, 'outbound_click', 'fe000002-0000-4000-a000-000000000001',
       '{"target_type":"navigate_google","surface":"venue_detail"}', 'android', '1.0.0', 1
from cc_installs i where i.r1 > 0.9;

-- ADR §8 北極星 SQL
\o $OUT/ns.txt
\pset format unaligned
\pset tuples_only on
select pg_catalog.count(distinct e.install_id)
from private.analytics_events e
join public.venues v on v.id = e.venue_id and v.is_demo = false
where e.event = 'outbound_click'
  and date_trunc('week', e.occurred_at at time zone 'Asia/Taipei')::date = '$WEEK';
\o $OUT/conversion.txt
select coalesce(conversion::text, '') from private.v_analytics_weekly_funnel where week_start = '$WEEK';
\o /dev/null
\pset tuples_only off

-- 管理員（aal2）匯出
select vltest.set_claims(vltest.admin_id(), 'aal2');
set local role authenticated;
\copy (select user_id, stage from public.admin_analytics_export('funnel', '$WEEK', '$SUNDAY')) to '$OUT/week.csv' with (format csv, header)
reset role;
rollback;
SQL

NS="$(tr -d '[:space:]' < "$OUT/ns.txt")"
CONV="$(tr -d '[:space:]' < "$OUT/conversion.txt")"
ROWS="$(($(wc -l < "$OUT/week.csv") - 1))"
echo "▶ SQL：北極星 = $NS；場地頁 → 可行動轉換率 = $CONV；匯出 $ROWS 列"

python3 -I "$CALC" funnel "$OUT/week.csv" --stages app_open,venue_viewed,outbound_click --format json > "$OUT/funnel.json"
python3 -I - "$OUT/funnel.json" "$NS" "$CONV" <<'PY'
import json, sys
path, ns, conv = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])
stages = {s["stage"]: s for s in json.load(open(path, encoding="utf-8"))["stages"]}
users = stages["outbound_click"]["users"]
ratio = stages["outbound_click"]["conversion_from_previous"]
print(f"▶ metrics_calculator.py：outbound_click users = {users}；conversion_from_previous = {ratio}")
ok = users == ns and round(ratio, 4) == round(conv, 4) and ns > 0
print("✔ 北極星與轉換率一致" if ok else "✖ 不一致")
sys.exit(0 if ok else 1)
PY
