#!/usr/bin/env bash
# 產生 App 打包時要嵌入的兩個公開值：EXPO_PUBLIC_SUPABASE_URL、EXPO_PUBLIC_SUPABASE_ANON_KEY（CLAUDE.md §6）。
#
# 為什麼要檢查：這兩個值會被打包進 App，任何人都能從 App 裡讀出來。最危險的錯誤是把 Supabase 的
# secret key（sb_secret_…，或 role 是 service_role 的舊式 JWT）誤貼成公開金鑰——那等於把整個資料庫的
# 管理權限公開。這裡在打包前擋下：寧可不打包，也不要把它放進 App。
# 舊式 JWT 裡有專案代碼（ref），順便核對是不是同一個專案（避免拿到孟買舊專案的金鑰）。
#
# 用法：SUPABASE_PROJECT_REF=… SUPABASE_PUBLIC_KEY=… bash scripts/app/public-env.sh >> "$GITHUB_ENV"
#   檢查通過：標準輸出印兩行 NAME=value，結束碼 0
#   沒有設定公開金鑰：標準錯誤印 ::notice（這次用示意資料打包），標準輸出不印任何東西，結束碼 0
#   其他情況：標準錯誤印 ::error（寫明下一步），標準輸出不印任何東西，結束碼 1
# 訊息一律印到標準錯誤：標準輸出會被接到 GITHUB_ENV，混進去會變成錯誤的環境變數。
# 自我測試：bash scripts/app/public-env.test.sh
set -euo pipefail

ref="${SUPABASE_PROJECT_REF:-}"
key="${SUPABASE_PUBLIC_KEY:-}"
where='Supabase 專案的 Project Settings → API Keys'

fail() {
  echo "::error title=$1::$2" >&2
  exit 1
}

if [ -z "$key" ]; then
  echo "::notice title=這次用示意資料打包::還沒設定 GitHub Secret EXPO_PUBLIC_SUPABASE_ANON_KEY（$where 的 Publishable key），App 會顯示示意資料、不能登入管理員。" >&2
  exit 0
fi
[ -n "$ref" ] || fail "缺少專案代碼" "請到 GitHub Secrets 新增 SUPABASE_PROJECT_REF（Supabase 網址 https://<代碼>.supabase.co 中間那 20 個小寫英文字母），App 要用它組出資料庫網址。"
[[ "$ref" =~ ^[a-z]{20}$ ]] || fail "專案代碼格式不對" "SUPABASE_PROJECT_REF 應該是 20 個小寫英文字母。"
if [[ "$key" =~ [[:space:]] ]]; then
  fail "公開金鑰裡有空白或換行" "請到 GitHub Secrets 重新編輯 EXPO_PUBLIC_SUPABASE_ANON_KEY，確認沒有多貼空白或換行。"
fi

case "$key" in
  sb_secret_*)
    fail "貼到的是 Secret key，不能放進 App" "EXPO_PUBLIC_SUPABASE_ANON_KEY 要放 $where 的 Publishable key（sb_publishable_ 開頭）。Secret key 等於資料庫的管理權限，絕對不能打包進 App；這次已停止打包。如果曾經把它貼到 GitHub 以外的地方，請到同一頁撤銷它。"
    ;;
  sb_publishable_*) ;;
  eyJ*.*.*)
    # 舊式金鑰是 JWT：解出 role 與 ref（從環境變數讀，不放在指令參數）
    claims="$(KEY="$key" python3 -I -c '
import base64, json, os
try:
    part = os.environ["KEY"].split(".")[1]
    data = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    print(data.get("role", ""), data.get("ref", ""))
except Exception:
    print("", "")
')"
    role="${claims%% *}"
    key_ref="${claims#* }"
    if [ "$role" = service_role ]; then
      fail "貼到的是 service_role key，不能放進 App" "EXPO_PUBLIC_SUPABASE_ANON_KEY 要放 anon（公開）金鑰。service_role 等於資料庫的管理權限，絕對不能打包進 App；這次已停止打包。"
    fi
    [ "$role" = anon ] || fail "公開金鑰格式不對" "EXPO_PUBLIC_SUPABASE_ANON_KEY 請貼 $where 的 Publishable key（sb_publishable_ 開頭）。"
    if [ -n "$key_ref" ] && [ "$key_ref" != "$ref" ]; then
      fail "公開金鑰是另一個專案的" "EXPO_PUBLIC_SUPABASE_ANON_KEY 屬於別的 Supabase 專案（可能是舊專案）。請從新專案的 API Keys 重新複製。"
    fi
    ;;
  *)
    fail "公開金鑰格式不對" "EXPO_PUBLIC_SUPABASE_ANON_KEY 請貼 $where 的 Publishable key（sb_publishable_ 開頭）。"
    ;;
esac

printf 'EXPO_PUBLIC_SUPABASE_URL=https://%s.supabase.co\n' "$ref"
printf 'EXPO_PUBLIC_SUPABASE_ANON_KEY=%s\n' "$key"
