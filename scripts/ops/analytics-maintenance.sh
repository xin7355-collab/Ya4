#!/usr/bin/env bash
# analytics-maintenance.sh — 每天清理過期的使用統計（db-backup.yml 的「使用統計例行清理」job，排在每日備份之後）。
#
# 為什麼需要：隱私權政策寫「原始紀錄保存 90 天，超過的在每天的例行清理時刪除」。資料庫的清理函式
# private.analytics_maintenance 原本只在 App 送統計時順手觸發（track_events 每 200 次約 1 次）：沒人用 App 的期間
# 一次都不會跑，超過 90 天的紀錄就一直留著，政策等於說謊。Supabase 免費方案能不能用 pg_cron 排程沒有官方確認
# （ADR-0008 實作紀錄），所以由 GitHub 每天呼叫一次，跟流量無關。
#
# 做法：重複呼叫 private.analytics_maintenance(null)。每次＝彙總最舊一個已結束、還沒彙總的週＋刪掉過期的列
# （原始事件 90 天、去重紀錄 48 小時、週彙總 400 天，規則在 SQL 裡；三張表合計每次最多 5,000 筆，避免 WAL 暴增）。
# - 某一次什麼都沒做（沒有週要彙總、沒有列要刪）＝清完了。
# - 最多呼叫 20 次：積太多（例如停用很久）就明天接著清，黃燈提醒，不算失敗。
# - 回 skipped＝App 那邊剛好也在清（同一時間只准一個）：等 5 秒再試，連續 3 次都這樣就交給它，今天到此為止。
# 先用唯讀查詢確認清理函式存在：還沒部署＝安靜略過（還沒設定），不是紅燈。
#
# 公開 log（repo 是公開的）：只印次數、筆數與週的日期，不印資料內容、連線字串或密碼。
# CLI 失敗時印它的錯誤訊息（與 verify-remote.sh 等部署腳本相同；密碼在 GitHub 上是遮蔽的）並翻成下一步。
#
# 用法：bash scripts/ops/analytics-maintenance.sh <連線檔>（連線檔由 scripts/supabase/pooler-db-url.sh 產生）
# 結束碼：0＝清完、還沒部署（略過）、交給正在清的另一方，或今天清不完（黃燈）；1＝沒有連線檔、查詢失敗或回應看不懂（紅燈）
# 離線自我測試：bash scripts/ops/analytics-maintenance.test.sh（假的 supabase 指令與 sleep；CI 的 app job 也會跑）
set -uo pipefail

MAX_CALLS=20
MAX_SKIPS=3
SKIP_WAIT=5

url_file="${1:-}"
if [ -z "$url_file" ] || [ ! -s "$url_file" ]; then
  echo "::error title=沒有資料庫連線::找不到連線設定，請確認前面「準備資料庫連線」那一步有成功。"
  exit 1
fi
here="$(cd "$(dirname "$0")" && pwd)"
explain="$here/../supabase/explain-cli-error.sh"
url="$(cat "$url_file")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
ask_claude="請把這次的 Actions 紀錄給 Claude 看（紀錄裡不含密碼）。"

calls=0 skips=0 weeks_n=0 weeks='' events=0 batches=0 weekly=0

totals() { # 到目前為止做了什麼（成功、失敗都要講清楚做了多少）
  printf '彙總 %s 週%s；刪除原始紀錄 %s 筆、去重紀錄 %s 筆、週彙總 %s 筆（呼叫 %s 次）' \
    "$weeks_n" "${weeks:+（$weeks）}" "$events" "$batches" "$weekly" "$calls"
}
summary() { # summary <標題>：寫進 GitHub 的執行摘要
  [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '### %s\n\n%s\n' "$1" "$(totals)" >>"$GITHUB_STEP_SUMMARY"
  return 0
}
fail() { # fail <標題> <說明與下一步>
  echo "::error title=$1::$2"
  echo "失敗前已完成：$(totals)"
  summary "❌ 使用統計例行清理：$1"
  exit 1
}
cli_failed() { # cli_failed <這次在做什麼>：印 CLI 的錯誤、翻成下一步，紅燈結束
  cat "$tmp/err"
  bash "$explain" "$tmp/err"
  echo "失敗前已完成：$(totals)"
  summary "❌ 使用統計例行清理：$1失敗"
  exit 1
}

# 1. 清理函式在不在（唯讀）。只比 schema 與名稱、不比參數型別：日後新 migration 改了參數，
#    用 to_regprocedure('…(integer)') 會查不到而被當成「還沒部署」安靜略過（政策就默默失效）；只比名稱的話，
#    下面的呼叫對不上會直接紅燈。
if ! supabase db query --remote="$url" --read-only --agent no --output-format json \
  "select exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'private' and p.proname = 'analytics_maintenance') as ready" \
  >"$tmp/ready.json" 2>"$tmp/err"; then
  cli_failed "確認清理函式"
fi
case "$(jq -r '.[0].ready' "$tmp/ready.json" 2>/dev/null)" in
  true) ;;
  false)
    echo "::notice title=資料庫還沒有使用統計，略過清理::正式資料庫還沒部署使用統計的 migration；部署（Supabase Deploy 的 apply）後每天會自動清理。"
    exit 0
    ;;
  *) fail "看不懂資料庫的回應" "確認清理函式時，Supabase CLI 回的不是預期的格式（可能是 CLI 改版）。資料庫沒有被改動。$ask_claude" ;;
esac

# 2. 清到沒事可做為止
while [ "$calls" -lt "$MAX_CALLS" ]; do
  calls=$((calls + 1))
  if ! supabase db query --remote="$url" --yes --agent no --output-format json \
    "select private.analytics_maintenance(null) as r" >"$tmp/r.json" 2>"$tmp/err"; then
    cli_failed "第 $calls 次清理"
  fi
  # 回傳是 jsonb；CLI 有時把 json 欄位轉成字串，先還原。筆數必須是非負整數、週必須是日期，否則當成看不懂
  line="$(jq -r '
    def parsed: if type == "string" then fromjson else . end;
    def count: type == "number" and . >= 0 and . == floor;
    (.[0].r | parsed) as $r
    | if ($r | type) != "object" then error("not an object")
      elif $r.skipped == true then "skipped"
      elif ([$r.deleted_events, $r.deleted_batches, $r.deleted_weekly] | all(count))
           and ($r.aggregated_week == null
                or ($r.aggregated_week | type == "string" and test("^[0-9]{4}-[0-9]{2}-[0-9]{2}$")))
      then "\($r.aggregated_week // "-") \($r.deleted_events) \($r.deleted_batches) \($r.deleted_weekly)"
      else error("unexpected") end' "$tmp/r.json" 2>/dev/null)" || line=''
  if [ -z "$line" ]; then
    fail "看不懂清理結果" "第 $calls 次清理時，資料庫回的不是預期的格式（可能是 CLI 或清理函式改版）。$ask_claude"
  fi

  if [ "$line" = skipped ]; then
    skips=$((skips + 1))
    if [ "$skips" -ge "$MAX_SKIPS" ]; then
      echo "::notice title=另一個清理正在進行::連續 $skips 次都遇到 App 那邊正在清理（同一時間只准一個在清），今天交給它，明天照常。"
      echo "已完成：$(totals)"
      summary "使用統計例行清理：交給正在進行的另一個清理"
      exit 0
    fi
    echo "第 $calls 次：另一個清理正在進行，$SKIP_WAIT 秒後再試"
    sleep "$SKIP_WAIT"
    continue
  fi

  read -r week ev ba wk <<<"$line"
  if [ "$week" = - ] && [ $((ev + ba + wk)) -eq 0 ]; then
    echo "第 $calls 次：沒有要處理的了"
    echo "✓ 使用統計清理完成：$(totals)"
    summary "✓ 使用統計例行清理完成"
    exit 0
  fi
  if [ "$week" != - ]; then
    weeks_n=$((weeks_n + 1))
    weeks="$weeks${weeks:+、}$week"
  fi
  events=$((events + ev)) batches=$((batches + ba)) weekly=$((weekly + wk))
  echo "第 $calls 次：$([ "$week" != - ] && printf '彙總 %s 那一週；' "$week")刪除原始紀錄 $ev 筆、去重紀錄 $ba 筆、週彙總 $wk 筆"
done

echo "::warning title=使用統計今天還沒清完::已呼叫 $MAX_CALLS 次（每次最多刪 5,000 筆），剩下的明天會接著清，不用處理；連續好幾天都出現這個提醒，$ask_claude"
echo "已完成：$(totals)"
summary "⚠️ 使用統計例行清理：今天還沒清完（明天接著清）"
exit 0
