#!/usr/bin/env bash
# 還原演練：把一份加密備份還原到 GitHub runner 上的暫時 Supabase 資料庫，逐表核對列數。
#
# 為什麼這樣還原（也是真的出事時的做法）：結構以 repo 的 migration 為準，資料用備份補回。
# - 只套用「備份當時已套用」的 migration（manifest 記錄），所以舊備份在之後新增 migration 時一樣能演練。
# - 只還原 public、private 的資料：那是我們自己的資料，結構由 migration 決定；auth、storage 的表是
#   Supabase 服務建立的，本機演練環境的欄位版本可能和正式環境不同（真的搬家時照官方步驟整份還原）。
# - migration 本身會寫入少量設定資料，所以先清空 public、private 再匯入，避免重複。
# - 匯入時 session_replication_role = replica（官方還原步驟）：關掉觸發器，資料照原樣寫回。
# 用法：BACKUP_PASSPHRASE=… bash scripts/backup/restore-drill.sh <加密備份檔>
#   需要 supabase CLI 與 Docker（GitHub runner 都有）；結束時會停掉並刪除暫時資料庫。
# 自我測試（不含 Docker 的部分）：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

in="${1:?用法：restore-drill.sh <加密備份檔>}"
here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
ask_claude="請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼與資料內容）。"
fail() {
  echo "::error title=$1::$2"
  exit 1
}
[ -s "$in" ] || fail "找不到備份檔" "沒有可以演練的備份檔。"

umask 077
tmp="$(mktemp -d)"
proj="$tmp/proj"
cleanup() {
  if [ -f "$proj/supabase/config.toml" ]; then supabase stop --workdir "$proj" --no-backup >/dev/null 2>&1 || true; fi
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "▶ 解密"
bash "$here/crypt.sh" decrypt <"$in" >"$tmp/backup.tar.gz"
mkdir "$tmp/plain"
tar -C "$tmp/plain" -xzf "$tmp/backup.tar.gz"
rm -f "$tmp/backup.tar.gz"
m="$tmp/plain/manifest.json"
[ -s "$m" ] && [ -s "$tmp/plain/data.sql" ] || fail "備份內容不完整" "備份檔裡缺少 manifest.json 或 data.sql。$ask_claude"
major="$(jq -r '.server_version' "$m" | cut -d. -f1)"
[[ "$major" =~ ^[0-9]+$ ]] || fail "備份內容不完整" "manifest 沒有 PostgreSQL 版本。$ask_claude"
echo "  備份時間 $(jq -r .created_at "$m")，PostgreSQL $(jq -r .server_version "$m")"

echo "▶ 準備暫時專案（只放備份當時已套用的 migration，不載種子資料）"
mkdir -p "$proj/supabase/migrations"
cat >"$proj/supabase/config.toml" <<EOF
# 由 scripts/backup/restore-drill.sh 產生的暫時專案，演練結束就刪除
project_id = "vl-restore-drill"

[db]
major_version = $major

[db.seed]
enabled = false
EOF
mapfile -t versions < <(jq -r '.migrations[]' "$m")
[ "${#versions[@]}" -gt 0 ] || fail "備份內容不完整" "manifest 沒有 migration 紀錄。$ask_claude"
for v in "${versions[@]}"; do
  files=("$repo/supabase/migrations/${v}_"*.sql)
  [ -e "${files[0]}" ] || fail "找不到 migration" "備份當時套用過 $v，但 repo 裡沒有這支檔案（migration 只能新增、不能刪改）。$ask_claude"
  cp "${files[0]}" "$proj/supabase/migrations/"
done

echo "▶ 啟動暫時資料庫並套用 ${#versions[@]} 支 migration"
supabase db start --workdir "$proj"
supabase migration up --workdir "$proj"
db="$(docker ps --format '{{.Names}}' | grep -x 'supabase_db_vl-restore-drill' || true)"
[ -n "$db" ] || fail "暫時資料庫沒有啟動" "找不到演練用的資料庫容器。$ask_claude"
# 在容器裡用伺服器自己的 psql，版本一定相符；本機演練資料庫的預設帳密是公開的 postgres/postgres
psql_db() { docker exec -i -e PGPASSWORD=postgres "$db" psql -h 127.0.0.1 -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

echo "▶ 清空 public、private 後匯入備份資料"
# client_min_messages：truncate cascade 每張表都會印 NOTICE，關小一點，真正的錯誤照樣顯示
psql_db -c "set client_min_messages = warning; do \$\$ declare r record; begin
  for r in select schemaname, tablename from pg_catalog.pg_tables where schemaname in ('public', 'private') loop
    execute format('truncate table %I.%I cascade', r.schemaname, r.tablename);
  end loop; end \$\$;" </dev/null
{
  echo 'SET session_replication_role = replica;'
  awk -v mode=filter -v keep=public,private -f "$here/copy-blocks.awk" "$tmp/plain/data.sql"
} | psql_db --single-transaction >/dev/null # 只丟掉查詢結果（setval 等），錯誤仍會印在標準錯誤

echo "▶ 逐表核對列數"
jq -r '.tables | to_entries[] | select(.key | test("^(public|private)\\.")) | "\(.key)\t\(.value)"' "$m" >"$tmp/expected.tsv"
psql_db -At -F $'\t' -c "select format('%s.%s', table_schema, table_name),
    (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables
  where table_schema in ('public', 'private') and table_type = 'BASE TABLE'" </dev/null >"$tmp/actual.tsv"
if ! bash "$here/compare-counts.sh" "$tmp/expected.tsv" "$tmp/actual.tsv"; then
  fail "還原結果和備份不一致" "請看上方逐項差異。$ask_claude"
fi
echo "✓ 還原演練通過：這份備份可以完整還原 public、private 的資料"
