#!/usr/bin/env bash
# 保活＋簡易監測：呼叫 Supabase 唯讀的 healthcheck()（ADR-0002 §8 的「備援」；主要是 Cloudflare Worker，DEVELOPMENT.md §9.5）。
#
# 為什麼：Supabase 免費專案約 7 天沒有活動會被暫停，暫停後 App 讀不到新資料（只剩手機上的快取）。
# 每次只呼叫唯讀的 healthcheck()（回傳資料庫時間與縣市數），不寫任何資料。
# 順便當監測：連不上（可能已被暫停）、金鑰失效、縣市數不是 22（資料庫異常）時這次執行會紅燈。
#
# 用法：SUPABASE_PROJECT_REF=… SUPABASE_PUBLIC_KEY=… bash scripts/ops/keepalive.sh
#   成功：印「保活成功」與資料庫時間，結束碼 0
#   還沒設定（缺公開金鑰或專案代碼）：印 ::notice，結束碼 0（還沒設定＝安靜等，不算壞掉）
#   失敗：印 ::error（寫明下一步），結束碼 1
#
# 公開 log（repo 是公開的）：不印網址、金鑰，也不印 curl 的原始錯誤訊息（裡面有專案網址），只印 HTTP 狀態碼與白話說明。
# 金鑰經 HTTP 標頭傳：標頭寫在只有自己能讀的暫存檔，不放在指令參數（其他程序看得到）、不放網址。
# 重試：連不上、逾時、HTTP 5xx（暫停中或故障）、429 最多試 4 次，間隔 KEEPALIVE_BACKOFF 秒（預設 30 60 120，指數退避）；
#   其他 4xx（金鑰錯、找不到函式）不重試：重試也不會好，只是拖時間。
# 自我測試：bash scripts/ops/keepalive.test.sh（用假的 curl，不連網）
set -euo pipefail

ref="${SUPABASE_PROJECT_REF:-}"
key="${SUPABASE_PUBLIC_KEY:-}"
read -r -a backoff <<<"${KEEPALIVE_BACKOFF:-30 60 120}"
expected_counties=22
keys_page='Supabase 專案的 Project Settings → API Keys'

fail() {
  echo "::error title=$1::$2"
  exit 1
}

if [ -z "$key" ] || [ -z "$ref" ]; then
  echo "::notice title=保活還沒設定::缺少 GitHub Secret EXPO_PUBLIC_SUPABASE_ANON_KEY 或 SUPABASE_PROJECT_REF（App 推送用的同兩項），設定前會自動跳過，不算失敗。"
  exit 0
fi
[[ "$ref" =~ ^[a-z]{20}$ ]] || fail "專案代碼格式不對" "SUPABASE_PROJECT_REF 應該是 20 個小寫英文字母（網址 https://<代碼>.supabase.co 中間那段）。"
if [[ "$key" =~ [[:space:]] ]]; then
  fail "公開金鑰裡有空白或換行" "請到 GitHub Secrets 重新編輯 EXPO_PUBLIC_SUPABASE_ANON_KEY，確認沒有多貼空白或換行。"
fi
case "$key" in
  # 保活只需要公開金鑰；這一格放了 secret key 代表設定錯了（App 打包也會被擋，scripts/app/public-env.sh）
  sb_secret_*) fail "這一格放的是 Secret key" "EXPO_PUBLIC_SUPABASE_ANON_KEY 要放 $keys_page 的 Publishable key（sb_publishable_ 開頭）。Secret key 不該放在這裡。" ;;
esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
(
  umask 077
  printf 'apikey: %s\nContent-Type: application/json\n' "$key" >"$tmp/headers"
)
url="https://$ref.supabase.co/rest/v1/rpc/healthcheck"

# curl 結束碼 → 白話（原始錯誤訊息有網址，不印）
curl_reason() {
  case "$1" in
    6) echo '找不到主機（DNS；專案代碼不對或專案已刪除）' ;;
    7) echo '連不上主機' ;;
    28) echo '逾時' ;;
    35 | 60) echo '加密連線（TLS）失敗' ;;
    52 | 56) echo '連線中斷、沒有回應' ;;
    *) echo "curl 錯誤碼 $1" ;;
  esac
}

attempts=$((${#backoff[@]} + 1))
attempt=0
while :; do
  attempt=$((attempt + 1))
  rc=0
  code="$(curl --silent --show-error --connect-timeout 10 --max-time 30 \
    -X POST -H @"$tmp/headers" --data '{}' \
    -o "$tmp/body" -w '%{http_code}' "$url" 2>"$tmp/curl.err")" || rc=$?
  if [ "$rc" -eq 0 ] && [ "$code" = 200 ]; then
    break
  fi
  if [ "$rc" -ne 0 ]; then
    reason="$(curl_reason "$rc")"
    retry=1
  elif [ "$code" = 429 ] || [[ "$code" =~ ^5[0-9][0-9]$ ]]; then
    reason="HTTP $code"
    retry=1
  else
    reason="HTTP $code"
    retry=0
  fi
  if [ "$retry" -eq 1 ] && [ "$attempt" -lt "$attempts" ]; then
    wait_s="${backoff[$((attempt - 1))]}"
    echo "第 $attempt 次沒有成功（$reason），$wait_s 秒後再試"
    sleep "$wait_s"
    continue
  fi
  case "$code" in
    401 | 403)
      fail "公開金鑰被拒絕（$reason）" "金鑰不對或已被撤銷。請到 $keys_page 確認 Publishable key，更新 GitHub Secret EXPO_PUBLIC_SUPABASE_ANON_KEY（App 也用同一把，更新後要重新推送 App）。"
      ;;
    404)
      fail "找不到 healthcheck（$reason）" "專案代碼可能不對，或資料庫的 migration 沒有套用完整。請確認 GitHub Secret SUPABASE_PROJECT_REF；一直失敗就把這次紀錄給 Claude 看。"
      ;;
  esac
  if [ "$retry" -eq 1 ]; then
    fail "連不上 Supabase（試了 $attempt 次，最後一次：$reason）" "可能是專案被暫停（免費方案約 7 天沒有活動會暫停）或 Supabase 故障。請到 Supabase Dashboard 看專案狀態，被暫停就按 Restore；也可以看 status.supabase.com。"
  fi
  fail "Supabase 回應錯誤（$reason）" "請把這次紀錄給 Claude 看。"
done

# 回應：{"now":"…","counties":22}（只取這兩個值；不印回應原文）
parsed="$(python3 -I -c '
import json, sys
try:
    with open(sys.argv[1], encoding="utf-8") as f:
        d = json.load(f)
    c = d.get("counties") if isinstance(d, dict) else None
    n = d.get("now") if isinstance(d, dict) else None
    ok_c = isinstance(c, int) and not isinstance(c, bool)
    ok_n = isinstance(n, str) and n != "" and not any(ch.isspace() for ch in n)
    print(c if ok_c else "-", n if ok_n else "-")
except Exception:
    print("-", "-")
' "$tmp/body")" || parsed='- -'
read -r counties now <<<"$parsed"

if [ "${counties:--}" = - ] || [ "${now:--}" = - ]; then
  fail "回應格式不對" "HTTP 200，但回應不是 healthcheck 的格式（應該有 now 與 counties）。請把這次紀錄給 Claude 看。"
fi
if [ "$counties" != "$expected_counties" ]; then
  fail "縣市數不對（$counties）" "資料庫有回應，但縣市數是 $counties（應該是 $expected_counties）：行政區資料可能沒載入或被刪除。請把這次紀錄給 Claude 看。"
fi

msg="保活成功：資料庫時間 $now、縣市 $counties（第 $attempt 次嘗試）"
echo "$msg"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "$msg" >>"$GITHUB_STEP_SUMMARY"
fi
