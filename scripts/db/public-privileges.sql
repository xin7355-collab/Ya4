-- anon／authenticated 對 public 每一張表、視圖、序列、函式實際有哪些權限（整張表的權限；欄位層級的由測試 42 檢查）。
-- scripts/db/test-local.sh 用它比較「平臺會自動給權限」和「不會」的兩個資料庫：不一樣＝有 migration 忘了收回。
select r.role, p.priv, c.oid::regclass::text
from pg_catalog.pg_class c
cross join (values ('anon'), ('authenticated')) r (role)
cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) p (priv)
where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
  and has_table_privilege(r.role, c.oid, p.priv)
union all
select r.role, p.priv, c.oid::regclass::text
from pg_catalog.pg_class c
cross join (values ('anon'), ('authenticated')) r (role)
cross join (values ('USAGE'), ('SELECT'), ('UPDATE')) p (priv)
where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
  and has_sequence_privilege(r.role, c.oid, p.priv)
union all
select r.role, 'EXECUTE', f.oid::regprocedure::text
from pg_catalog.pg_proc f
cross join (values ('anon'), ('authenticated')) r (role)
where f.pronamespace = 'public'::regnamespace and has_function_privilege(r.role, f.oid, 'EXECUTE')
order by 3, 1, 2;
