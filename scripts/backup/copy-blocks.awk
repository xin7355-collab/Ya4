# 讀 pg_dump --data-only（COPY 格式，識別字全加引號）的輸出。兩種模式：
#   awk -v mode=count -f copy-blocks.awk data.sql
#       每個 COPY 區塊印一行「schema.table<TAB>列數」（空表也會印 0），給 manifest 記錄與還原後比對。
#   awk -v mode=filter -v keep=public,private -f copy-blocks.awk data.sql
#       只留下 keep 內 schema 的 COPY 區塊與序號（setval），其他（auth、storage…）整段拿掉，其餘 SQL 原樣保留。
#
# 為什麼數 dump 本身、不另外查資料庫：查詢與 dump 不是同一個瞬間，中間有人寫入就會對不上；
# 從 dump 數出來的列數，就是這份備份實際含有的列數。
# 為什麼還原演練要拿掉 auth、storage：那兩個 schema 的表由 Supabase 的服務建立，本機演練環境的欄位版本
# 可能和正式環境不同；我們自己的資料都在 public、private，結構由 migration 決定。
# COPY 的資料列中，反斜線一律被跳脫成「\\」，所以單獨一行「\.」只會是區塊結尾，不會是資料。
# 只用 POSIX awk 功能（GitHub runner 的 awk 是 mawk，不支援 match 的陣列擷取）。

function quoted_schema(s,    t) {
  # s 以 "schema"."table" 開頭；回傳 schema
  t = s
  sub(/^"/, "", t)
  sub(/".*/, "", t)
  return t
}

function kept(schema) {
  return index("," keep ",", "," schema ",") > 0
}

/^COPY "/ {
  rest = substr($0, 6)
  schema = quoted_schema(rest)
  table = rest
  sub(/^"[^"]*"\."/, "", table)
  sub(/".*/, "", table)
  name = schema "." table
  in_copy = 1
  rows = 0
  keep_block = (mode == "count") || kept(schema)
  if (mode == "filter" && keep_block) print
  next
}

in_copy {
  if ($0 == "\\.") {
    in_copy = 0
    if (mode == "count") print name "\t" rows
    else if (keep_block) print
    next
  }
  rows++
  if (mode == "filter" && keep_block) print
  next
}

# 序號：SELECT pg_catalog.setval('"auth"."refresh_tokens_id_seq"', 1, false);
/^SELECT pg_catalog\.setval\('"/ {
  if (mode == "filter") {
    rest = substr($0, index($0, "'") + 1)
    if (kept(quoted_schema(rest))) print
  }
  next
}

mode == "filter" { print }

END {
  if (in_copy) {
    print "copy-blocks.awk：檔案在 COPY 區塊中間結束（" name "），dump 可能不完整" > "/dev/stderr"
    exit 2
  }
}
