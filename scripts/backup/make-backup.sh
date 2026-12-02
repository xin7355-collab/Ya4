#!/usr/bin/env bash
# 產生一份加密備份：角色、結構、資料三段 dump（Supabase 官方備份格式）＋ manifest → tar.gz → crypt.sh 加密。
#
# 為什麼這樣做：
# - roles.sql／schema.sql／data.sql 是 Supabase 文件的還原格式，真的要搬到新專案時照官方步驟就能用。
# - manifest.json 記下 PostgreSQL 版本、擴充套件、當時已套用的 migration、每張表的列數（從 dump 本身數，
#   不另外查資料庫，避免兩者時間差造成對不上），還原演練靠它比對。
# - 明文 dump 只放在暫存目錄，結束時（成功或失敗）一律刪掉，只留加密檔；加密後立刻試解一次確認讀得回來。
# - 畫面只印檔案大小、表數、總列數，不印任何資料內容（公開 repo 的 Actions 紀錄人人看得到）。
#
# 用法：BACKUP_PASSPHRASE=… bash scripts/backup/make-backup.sh <連線檔> <輸出檔>
#   <連線檔> 由 scripts/supabase/pooler-db-url.sh 產生；需要 supabase CLI（db dump 會用到 Docker）。
# 自我測試（不含 dump，dump 由 GitHub 上的備份演練驗證）：bash scripts/backup/backup-scripts.test.sh
set -euo pipefail

conn="${1:?用法：make-backup.sh <連線檔> <輸出檔>}"
out="${2:?用法：make-backup.sh <連線檔> <輸出檔>}"
here="$(cd "$(dirname "$0")" && pwd)"
sb="$here/../supabase"
ask_claude="請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼與資料內容）。"
if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "::error title=缺少備份密碼::BACKUP_PASSPHRASE 是空的。"
  exit 1
fi

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "▶ dump：角色、結構、資料"
bash "$sb/db-cli.sh" "$conn" db dump --role-only -f "$work/roles.sql"
bash "$sb/db-cli.sh" "$conn" db dump -f "$work/schema.sql"
bash "$sb/db-cli.sh" "$conn" db dump --data-only --use-copy -f "$work/data.sql"

echo "▶ 記錄 manifest"
if ! meta="$(supabase db query --remote="$(cat "$conn")" --read-only --agent no --output-format json "
  select current_setting('server_version') as server_version,
         (select coalesce(json_agg(json_build_object('name', e.extname, 'schema', n.nspname) order by e.extname), '[]'::json)
            from pg_catalog.pg_extension e join pg_catalog.pg_namespace n on n.oid = e.extnamespace) as extensions,
         (select coalesce(json_agg(m.version order by m.version), '[]'::json)
            from supabase_migrations.schema_migrations m) as migrations" 2>"$work/err")"; then
  cat "$work/err"
  echo "::error title=讀不到資料庫版本資訊::唯讀查詢失敗，備份沒有產生。$ask_claude"
  exit 1
fi
counts="$(awk -v mode=count -f "$here/copy-blocks.awk" "$work/data.sql")"
jq -n --argjson meta "$meta" --arg counts "$counts" --arg created "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
  def parsed: if type == "string" then fromjson else . end;
  ($meta[0]) as $m
  | {format: 1,
     created_at: $created,
     server_version: $m.server_version,
     extensions: ($m.extensions | parsed),
     migrations: ($m.migrations | parsed),
     tables: ($counts | split("\n") | map(select(length > 0) | split("\t") | {key: .[0], value: (.[1] | tonumber)}) | from_entries)}' \
  >"$work/manifest.json"

tables="$(jq '.tables | length' "$work/manifest.json")"
rows="$(jq '[.tables[]] | add // 0' "$work/manifest.json")"
migrations="$(jq '.migrations | length' "$work/manifest.json")"
counties="$(jq '.tables["public.counties"] // 0' "$work/manifest.json")"
# 縣市表一定有資料（種子 01）；連它都沒有，代表 dump 不完整，不要把壞的備份上傳後還以為有備份
if [ "$tables" -eq 0 ] || [ "$migrations" -eq 0 ] || [ "$counties" -eq 0 ] || ! grep -q '^CREATE TABLE' "$work/schema.sql"; then
  echo "::error title=備份內容不完整::資料表 $tables 張、migration $migrations 支、縣市 $counties 筆，或結構檔沒有任何資料表。$ask_claude"
  exit 1
fi

echo "▶ 加密並試解"
tar -C "$work" -czf - manifest.json roles.sql schema.sql data.sql | bash "$here/crypt.sh" encrypt >"$out"
listed="$(bash "$here/crypt.sh" decrypt <"$out" | tar -tzf - | sort | paste -sd ' ' -)"
if [ "$listed" != "data.sql manifest.json roles.sql schema.sql" ]; then
  echo "::error title=加密檔驗證失敗::剛加密的檔案解不回完整內容（只看到：$listed）。$ask_claude"
  exit 1
fi
echo "✓ 加密備份：$(basename "$out")（$(du -h "$out" | cut -f1)），資料表 $tables 張、共 $rows 列，migration $migrations 支，PostgreSQL $(jq -r .server_version "$work/manifest.json")"
