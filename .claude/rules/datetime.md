---
paths:
  - "src/**"
  - "supabase/**"
---

# 日期與時間規則（讀或改程式與 SQL 時載入）

## 日期與時間鐵律（台灣固定 UTC+8，無日光節約）
- 全天性欄位用 `date`／`daterange`；有明確時刻（報名截止 17:00、起駕 23:00）用 `timestamptz`。
- SQL 判斷「今天、已結束、還剩幾天」一律用 `public.taipei_today()`，不要用 `current_date`（Supabase 預設 UTC）。
- 前端把日期當 `'YYYY-MM-DD'` 字串處理，**禁止 `new Date('YYYY-MM-DD')`**（會被當 UTC 午夜，海外時區差一天）；需要運算時以 Asia/Taipei 為準。
- 畫面要「現在」用 `useClock('minute')`／`useClock('day')`，**元件與 hook 本體禁止直接 `new Date()`／`Date.now()`**（React Compiler 會記成常數；ADR-0015，`renderClock.test.ts` 會擋）；事件處理裡照常 `new Date()`；`src/lib` 的函式不給 `now` 預設值。
- 農曆：前端不打包農曆函式庫；伺服器端預先產生 `lunar_days` 對照表。不得使用 lunar-javascript 的節日字串（簡體）與 HolidayUtil（中國大陸假日）。閏月與「當月無三十日」必須依規則欄位處理並有測試。
- 由農曆或神明聖誕推算的日期一律標示「預估」，不得以確定口吻提醒。
- 春節（除夕到初五）用 `src/lib/newYear.ts`；初一的日期在 `src/constants/lunarNewYear.ts`（氣象署公布，2027–2050），不自己推算。
- 市場「農曆每月十七日休市」這種官方寫的規則，照氣象署「日曆資料」（data.gov.tw 157677）換成國曆寫成休市，不標「預估」，但說明要寫「日期由本站換算」（ADR-0017 補充四十四）。
