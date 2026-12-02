#!/usr/bin/env bash
# =====================================================================
# 本機 / CI 資料庫測試：在「全新」的 PostgreSQL + PostGIS 資料庫上
#   1) 載入 Supabase 模擬物件（supabase/tests/00_supabase_stubs.sql）
#   2) 依序套用 supabase/migrations/*.sql
#   3) 依序載入 supabase/seed/*.sql（03_demo* 只在這一步加 PGOPTIONS="-c app.allow_demo_seed=on"，
#      並先驗證沒有旗標時會被拒絕）
#   4) 執行 supabase/tests/[1-9]*.sql（任何 assert 失敗即中止）
#
# 用法：
#   PGHOST=/var/tmp/vl-pg PGPORT=54329 PGUSER=postgres bash scripts/db/test-local.sh
#   （CI 會以 postgis/postgis 服務容器提供資料庫，見 .github/workflows/ci.yml）
# 注意：會 DROP 並重建 $TEST_DB，切勿指向正式資料庫。
# =====================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# 給 SQL 測試讀 repo 裡的腳本用（例：85_grant_first_admin.sql 讀 scripts/supabase/grant-first-admin.sql）
export VL_REPO_ROOT="$ROOT"
TEST_DB="${TEST_DB:-vendor_life_test}"
export PGHOST="${PGHOST:-/var/tmp/vl-pg}"
export PGPORT="${PGPORT:-54329}"
export PGUSER="${PGUSER:-postgres}"

if [[ "$TEST_DB" == "postgres" ]]; then
  echo "拒絕在 postgres 資料庫上執行測試" >&2
  exit 1
fi

psql_q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "▶ 重建測試資料庫 $TEST_DB"
psql_q -d postgres -c "drop database if exists $TEST_DB with (force);"
psql_q -d postgres -c "create database $TEST_DB;"
# 與 Supabase 相同的 search_path（擴充套件安裝於 extensions schema）
psql_q -d postgres -c "alter database $TEST_DB set search_path = \"\$user\", public, extensions;"

echo "▶ 載入 Supabase 模擬物件"
psql_q -d "$TEST_DB" -f "$ROOT/supabase/tests/00_supabase_stubs.sql"

shopt -s nullglob
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "▶ migration: $(basename "$f")"
  psql_q -d "$TEST_DB" -f "$f"
done

for f in "$ROOT"/supabase/seed/*.sql; do
  echo "▶ seed: $(basename "$f")"
  if [[ "$(basename "$f")" == 03_demo* ]]; then
    # 示意資料必須明確開啟 app.allow_demo_seed（防止誤載入正式環境）。
    # 先確認「沒有旗標」時會被拒絕，再帶旗標載入；旗標只用在這個檔案。
    if psql_q -d "$TEST_DB" -f "$f" >/dev/null 2>&1; then
      echo "✖ $(basename "$f") 在沒有 app.allow_demo_seed=on 時竟然載入成功（防呆失效）" >&2
      exit 1
    fi
    PGOPTIONS="${PGOPTIONS:-} -c app.allow_demo_seed=on" psql_q -d "$TEST_DB" -f "$f"
  else
    psql_q -d "$TEST_DB" -f "$f"
  fi
done

status=0
for f in "$ROOT"/supabase/tests/[1-9]*.sql; do
  echo "▶ test: $(basename "$f")"
  if ! psql_q -d "$TEST_DB" -f "$f"; then
    echo "✖ 測試失敗：$(basename "$f")" >&2
    status=1
  fi
done

if [[ $status -eq 0 ]]; then
  echo "✔ 資料庫測試全部通過"
fi
exit $status
