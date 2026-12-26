-- =====================================================================
-- 直接寫入正式資料庫（ADR-0017）：把寫入包（supabase/data/*.json）用管理員的權限、走 App「CSV 匯入」同一組 RPC
-- 寫進去，再發佈新建的場地。由 scripts/data/apply-bundles.sh 用 psql 執行（GitHub Actions 的 Data Sync）。
--
-- 為什麼走 App 的 RPC、不直接 insert：資料的檢查（欄位、長度、座標在臺灣、疑似重複、合法性、估計的位置不能發佈）、
--   資料來源與授權標示、稽核紀錄全部在那些 RPC 裡。直接 insert 等於繞過整套規則；這裡只負責「照順序呼叫」。
-- 身分：資料庫擁有者的連線本來就能改任何東西；這裡把 JWT 宣告設成第一位管理員＋aal2（App 呼叫 RPC 時 PostgREST
--   做的事相同），RPC 的 is_admin() 才會通過，稽核紀錄的操作者是那位管理員。只在這個交易有效（set_config 第三個參數 true）。
--   匯入紀錄的檔名一律以「Claude 寫入：」開頭（App「最近的匯入」看得出來），每包另寫一筆稽核紀錄 data_sync。
--
-- 規則（每一條都是為了不在正式資料庫留下半套或錯的資料）：
--   - 全部在同一個交易：試跑（apply=false）最後 rollback，什麼都不留下；正式寫入時任何一步失敗也整個退回。
--   - 同一包只寫一次：寫過的代碼記在稽核紀錄（table_name='data_sync'），再跑一次直接略過。之後創辦人刪掉的場地，
--     不會因為重跑又長回來；要補資料就做新的一包。
--   - 刪除過的場地不重建：場地列在 150 公尺內（估計的位置 3 公里）有這次之前刪掉的同名場地，那一列不送。
--   - 疑似重複／已經有一樣的時段或方案：不新增、不算錯（資料已經在了）。一個檔案一筆都沒新增，
--     就把它的匯入紀錄與資料來源一起退回（不在「最近的匯入」留下空的紀錄）。
--   - 其他任何一列失敗（找不到場地、欄位不對…）：整包不寫，回報列號與原因類別，讓 Claude 修寫入包。
--   - 檔案的資料來源：場地只收政府開放資料、官方網站、管理或主辦單位公告；營業時段、攤位費另外收新聞報導
--     （2026-12-26 加入，ADR-0017 補充四十三：要寫是哪一家媒體、附那一篇的網址）。由 admin_start_import 判斷，不對就整包不寫。
--   - 換掉舊草稿（replace_drafts）：只刪「同名、在這包同名場地附近、從 CSV 匯入後沒改過、資料來源不是政府開放資料、
--     沒有任何營業時段等資料」的草稿（admin_delete_venue，軟刪除、寫原因），其他一律不動、只回報。
--   - 位置確認（locations，2026-12-09 加入）：把「位置是估計的」場地改成對照官方底圖找到的確切位置，走 App「改位置」的
--     「只修正標記」（admin_update_venue_location，來源與確認時間不動）；座標和估計的一樣就走「位置沒錯」
--     （admin_accept_venue_location）。創辦人已經確認或改過位置的不動、刪掉的不動（只回報數量）；
--     找不到場地、同名不只一個、改完的行政區和寫入包說的不一樣、落在行政區界外：整包不寫。
--     原本的座標寫進稽核紀錄（稽核 trigger 對空間欄位只存 md5，沒有這一筆就改不回去）。
--     有 from（2026-12-11，ADR-0017 補充二十一）：開放資料本身的座標就錯、當初當成確切位置寫入的場地，
--     資料庫的座標還是 from（小數 6 位）才「只修正標記」改到新位置；不是（創辦人或之前的包改過）就不動，算「已經確認過」。
--   - 分類調整（legal_bases，2026-12-09 加入，ADR-0018）：私人場地 ↔ 民有市場、待驗證的公有市場 → 民有市場
--     （2026-12-11 加入，ADR-0018 補充二）、待驗證的合法夜市 → 合法性未查證（2026-12-12 加入，ADR-0021 補充一）、
--     待驗證的攤販集中區 → 合法性未查證（2026-12-25 加入，ADR-0021 補充十三），
--     走 admin_reclassify_legal_basis（來源、可信度、確認時間、狀態都不動）。
--     用名稱＋行政區找場地（同一區沒刪除的場地不會同名，venues_district_name_uidx）；已經是新的分類、創辦人改成別的
--     分類、刪掉的：不動（只回報數量）；公有市場 → 民有市場、合法夜市或攤販集中區 → 合法性未查證，但場地已經有人查證過
--     （可信度不是待驗證）：以查證的為準，不動（只回報數量）；找不到場地：整包不寫。不發佈任何東西
--     （只是換分類，草稿還是草稿、已發佈的還是已發佈）。
--   - 類型調整（venue_kinds，2026-12-10 加入，ADR-0018 補充一）：改場地類型（例：其他 → 民有市場），走
--     admin_reclassify_venue_kind（來源、可信度、確認時間、狀態、合法性都不動）。類型只是顯示用的分類，任何兩個
--     類型之間都可以改；找場地、不動的情況、找不到整包不寫、不發佈，都和分類調整相同（同一支 vl_apply_reclassify）。
--   - 行政區指定（districts，2026-12-11 加入，ADR-0017 補充十一）：場地的行政區由座標自動判定，判定用的區界是簡化過的，
--     場地剛好在兩區交界時會判到隔壁區；改成門牌檔與地址寫的區，走 App「改行政區」的 admin_set_venue_district
--     （人工指定：位置、來源、可信度、確認時間、狀態都不動，之後改位置也不會自動換區）。用名稱＋現在的區（from）找場地；
--     已經在新的區（to）、創辦人自己指定過現在的區、刪掉的：不動（只回報數量）；找不到、伺服器擋下（離場地超過 2 公里、
--     那一區已經有同名的場地）：整包不寫。在最後做（同一包的位置確認、分類調整、類型調整寫的是原本的區）。不發佈任何東西。
--   - 營業時段刪除（session_removals，2026-12-11 加入，ADR-0017 補充十二）：之前的寫入包建錯的時段（例：早市標成夜市），
--     走 App「刪除（建錯了）」的 admin_delete_fact（軟刪除、寫原因；來源與確認時間不動）。正確的時段由同一包的
--     營業時段檔案重新寫入，所以在檔案之前做。用名稱＋行政區找場地，再用類型、營業日（固定寫法後比對）、開始與結束時間
--     找時段；只刪「Claude 寫入後沒動過」的（版本號還是 1、資料來源是「Claude 寫入：」的匯入紀錄）。創辦人確認、
--     改過或自己建的時段、找不到、同樣的時段不只一個：整包不寫。已經刪掉的、場地刪掉的：不動（只回報數量）。
--   - 攤位費方案結束（fee_ends，2026-12-25 加入，ADR-0017 補充三十）：市場處的空攤表換新版時，把之前寫入包寫的舊方案結束，
--     新的由同一包的攤位費檔案寫入（同名的現行方案還在，匯入會當成重複而略過），所以在檔案之前做。走寫入包專用的
--     admin_end_fee_plan：有效到昨天、舊的留著當紀錄；今天才開始的沒有有效過，改成軟刪除。用名稱＋行政區找場地，再用
--     方案名稱與品項範圍找現行（或未來）的方案；只動「Claude 寫入後沒動過」的（還是待驗證、版本號還是 1、資料來源是
--     「Claude 寫入：」的匯入紀錄）。創辦人確認、改過、刪掉或自己建的方案、找不到、同名的不只一個：整包不寫（刪掉的方案
--     若只是略過，同一包的攤位費檔案又會把它寫回來）。已經結束的、場地刪掉的：不動（只回報數量）。
--   - 別名補充（aliases，2026-12-11 加入，ADR-0017 補充十二）：把官方資料裡的其他叫法（例：「士林觀光夜市」）加進
--     場地別名，搜尋找得到。走 App「別名與簡介」的 admin_update_venue_about（整份換掉，所以先讀原本的別名再接上；
--     簡介照舊；來源、可信度、確認時間不動）。原本就有的（臺／台當成一樣）不重複加；全部都有了、場地刪掉的：不動
--     （只回報數量）；找不到場地、加完超過 20 個：整包不寫。在行政區指定之前做（用原本的區找場地）。
--   - 簡介更新（descriptions，2026-12-26 加入，ADR-0017 補充四十）：場地頁名稱下方的一段說明，用來寫「市場正在改建」
--     「這裡是改建期間的中繼市場」這種攤販要先知道、又沒有別的欄位可以放的現況。走 App「別名與簡介」的
--     admin_update_venue_about（整份換掉，所以別名照原本的送；來源、可信度、確認時間、狀態都不動）。用名稱＋行政區找場地；
--     簡介還是 from（null＝沒有）才換成 to（null＝拿掉：完工、搬回去以後清掉）；已經是 to、刪掉或合併的：不動；是別的
--     內容（創辦人寫過）：以資料庫的為準，不動（都只回報數量）；找不到場地：整包不寫。在別名補充之後、管理單位與電話
--     之前做（同一包新建的場地也找得到、用原本的區找場地）。場地頁的簡介不列出處，所以每一項都要附網址，和依據、原本的
--     簡介一起寫進稽核紀錄。不發佈任何東西。
--   - 攤位清單（stall_lists，2026-12-11 加入，ADR-0020）：政府開放資料裡每個場地的攤位營業項目（或分類攤數），
--     走 admin_put_stall_lists（同一個場地、同一份資料集〔網址〕已經有清單時：內容一樣的不動、不一樣的整份換掉；
--     資料來源一組建一筆，真的有寫入才建）。用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到、
--     RPC 擋下（營業項目、攤數、資料日期、來源不對）：整包不寫，只印原因類別與第幾組第幾個場地（RPC 的錯誤訊息含
--     營業項目原文）。在別名補充之後、行政區指定之前做（同一包新建的場地也找得到、用原本的區找場地）。不發佈任何東西。
--   - 招商（recruitments，2026-12-11 加入，ADR-0017 補充二十）：管理或主辦單位公告的攤位招商，走寫入包專用的
--     admin_put_recruitments（App 的「新增招商」會標成官方確認；Claude 寫入的一律待驗證、沒有確認時間）。同一個場地
--     已經有內容完全一樣的招商（沒刪除的）就不寫，其他新增；資料來源一組（一份公告）建一筆，真的有寫入才建。
--     場地有寫 replaces（舊公告的網址，2026-12-25 加入，ADR-0017 補充三十）：不是多加一筆，而是把這個場地從那份公告寫的
--     招商換成新內容（空攤都租出去了就換成「已額滿」）；「常態招商」沒有截止日，舊的不換掉會一直掛著。只換還是待驗證的；
--     找不到那一筆、不只一筆、創辦人確認或改過、場地已經有另一筆一樣的：整包不寫。
--     用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到、RPC 擋下（狀態、日期、名額、網址、文字、來源
--     不對）：整包不寫，只印原因類別與第幾組第幾個場地。在攤位清單之後、行政區指定之前做（同一包新建的場地也找得到、
--     用原本的區找場地）。不發佈任何東西。
--   - 休市（closures，2026-12-26 加入，ADR-0017 補充四十一）：市場處公布的整年休市日、春節營業時間公告，寫進場地頁的
--     「近期休市」。走寫入包專用的 admin_put_closures（App 的「新增休市」一次只登一個場地的一段）；一組＝同一份公告裡
--     日期完全相同的幾個場地，資料來源一組建一筆，真的有寫入才建。場地已經有同一段：不寫；和場地還沒結束的休市重疊、
--     日期又不一樣（先登錄的可能是創辦人打電話問到的）：不寫、報告寫是第幾組第幾個場地的第幾段；寫入時已經過了的：不寫
--     （都只回報數量）。用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到、RPC 擋下（日期、原因、說明、來源
--     不對）：整包不寫，只印原因類別與第幾組、第幾個場地或第幾段。在招商之後、歇業註記與行政區指定之前做（同一包新建的
--     場地也找得到、用原本的區找場地）。不發佈任何東西。
--   - 地址改正（addresses，2026-12-13 加入，ADR-0017 補充二十三）：搬家的場地（例：芎林鄉公有零售市場搬進重劃區的
--     新大樓）、名冊寫的地址根本不是場地所在（例：水湳市場的名冊地址在北屯區的住宅區，市場在西屯區），把地址改成
--     官方資料寫的。走 App「修改基本資料」的「只改錯字（不算重新確認）」同一支 admin_fix_venue_typo（名稱、管理單位
--     照舊；來源、可信度、確認時間、狀態都不動：Claude 寫入的資料一律待驗證，不能算有人確認過）。用名稱＋行政區找
--     場地；地址（臺／台、全形半形、空白標點當成一樣）還是 from 才改；已經是 to、刪掉的：不動；是別的地址（創辦人
--     改過）或沒有地址（只改錯字不能從沒有改成有）：以資料庫的為準，不動（只回報數量）；找不到場地：整包不寫。
--     在位置確認、分類調整、類型調整之後做（場地搬到別區時，同一包的位置確認先把區改好，這裡用新的區找）、
--     別名補充與行政區指定之前。不發佈任何東西。
--   - 歇業註記（closed_venues，2026-12-24 加入，ADR-0017 補充二十六）：整個場地已經結束營業、App 還公開著的，
--     標成「已歇業」（地圖、搜尋、找攤位不再列，收藏與舊連結還打得開、寫明已歇業）。走寫入包專用的
--     admin_mark_venue_closed（App 的「下架」會標成有人確認過；Claude 寫入的一律待驗證、沒有確認時間）；
--     每一個場地各附一筆來源（可以是新聞報導），換成場地的資料來源。用名稱＋行政區找場地；已經歇業、還是草稿、
--     刪掉或合併的：不動；已經有人查證過（可信度不是待驗證）：以查證的為準，不動（都只回報數量）；找不到場地、
--     RPC 擋下（來源、網址不對）：整包不寫。在招商、休市之後、行政區指定之前做（同一包裡先寫的都還找得到、用原本的區
--     找場地）。不發佈任何東西；標錯了，創辦人也可以在 App「下架」畫面按「恢復營業」。
--     2026-12-26 起每一項可以多寫 to（ADR-0017 補充四十二）：temporarily_closed＝暫停營業（整座拆掉重建、之後會再開）、
--     published＝恢復營業（蓋好又開了）；沒寫＝已歇業。走 admin_mark_venue_paused，找場地、來源、不動的規則都相同。
--   - 管理單位與電話（contacts，2026-12-25 加入，ADR-0017 補充二十九）：場地原本沒寫管理單位、沒有電話的，照公開資料
--     （市場處的市場頁、各公所的總機名單…）補上。走寫入包專用的 admin_fill_venue_contact（App 的「修改基本資料」會標成
--     有人確認過、換掉來源；這裡可信度、確認時間、來源都不動）：只補空白的，已經有的一個字都不改。用名稱＋行政區找場地；
--     都已經有了：不動；有人查證過、已歇業、已經有不同的管理單位或電話（創辦人填過）：以資料庫的為準，不動；刪掉或合併的：
--     不動（都只回報數量）；找不到場地、RPC 擋下（手機、看不懂的電話）：整包不寫。在別名補充之後、攤位清單之前做
--     （同一包新建的場地也找得到、用原本的區找場地）。出處的網址與依據只寫進稽核紀錄。不發佈任何東西。
--     改正（那一項多寫 from_phone＝之前寫入包寫錯的那一支，2026-12-25 加入，ADR-0017 補充三十四）：走寫入包專用的
--     admin_correct_venue_phone，把電話換成正確的，其他都不動。只改「之前的寫入包寫的、之後沒有人動過」的（看稽核紀錄）；
--     創辦人改過或自己填的、有人查證過、已歇業、管理單位不一樣：以資料庫的為準，不動（只回報數量）。
--   - 發佈（publish=true）：只發佈這包新建的場地與確認了位置的場地；位置是估計的留在草稿（伺服器本來就不讓發佈）。
--     合法性未查證的照樣發佈（2026-12-12 起，ADR-0021／migration 20261212000002：卡片與場地頁標
--     「合法性未查證」）。發佈失敗的不擋寫入（場地留在草稿，回報數量）。
--   - 輸出只有數字、列號與原因類別：Actions 紀錄是公開的，不印 id、名稱、錯誤全文。
--
-- psql 變數：bundles_file（全部寫入包合成的 JSON 陣列檔，依代碼排序）、apply（true／false）
-- 輸出：標準輸出一行 JSON（apply-bundles.sh 解析成中文報告）
-- 自我測試：scripts/data/apply-bundles.db-test.sh（CI 的 database job，用本機 PostGIS 實際跑）
-- =====================================================================
\set ON_ERROR_STOP on
\set bundles `cat :'bundles_file'`

begin;
set local lock_timeout = '10s';
set local statement_timeout = '10min';

-- 正式資料庫還沒部署（沒有 PostGIS 或匯入 RPC）時，下面的函式連建都建不起來（例：extensions.geography 型別不存在），
-- 只會印出一串看不懂的錯誤。所以在建函式之前先查，回報 not_deployed（apply-bundles.sh 會說「先跑 Supabase Deploy 的 apply」）。
-- to_regtype／to_regprocedure 在型別或函式不存在時回傳 null、不會出錯
select pg_catalog.to_regtype('extensions.geography') is null
    or pg_catalog.to_regprocedure('public.admin_start_import(text,text,jsonb)') is null
    -- 20261226000009（營業時段、攤位費可以用新聞報導當來源）：舊版會擋下 news，整包退回卻看不出是 migration
    -- 還沒套用。新版才有「新聞報導只能當…」這句錯誤訊息
    or coalesce(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
         pg_catalog.to_regprocedure('public.admin_start_import(text,text,jsonb)')), '新聞報導只能當'), 0) = 0
    or pg_catalog.to_regprocedure('public.admin_import_rows(uuid,jsonb)') is null
    or pg_catalog.to_regprocedure('public.admin_apply_import_batch(uuid,integer)') is null
    or pg_catalog.to_regprocedure('public.admin_publish_venues(jsonb)') is null
    or pg_catalog.to_regprocedure('public.admin_delete_venue(uuid,integer,text)') is null
    or pg_catalog.to_regprocedure('private.is_estimated_location(boolean,public.location_method)') is null
    or pg_catalog.to_regprocedure(
         'public.admin_update_venue_location(uuid,integer,double precision,double precision,text,text,text,text)') is null
    or pg_catalog.to_regprocedure('public.admin_accept_venue_location(uuid,integer)') is null
    or pg_catalog.to_regprocedure('public.admin_reclassify_legal_basis(uuid,integer,text)') is null
    -- 最新版的分類調整：20261225000005 多收「待驗證的攤販集中區>合法性未查證」（20261211000001 的「待驗證的公有市場>
    -- 民有市場」、20261212000003 的「待驗證的合法夜市>合法性未查證」也在裡面）。舊版會擋下，整包退回卻看不出是
    -- migration 還沒套用
    or coalesce(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
         pg_catalog.to_regprocedure('public.admin_reclassify_legal_basis(uuid,integer,text)')),
         'vendor_zone>unknown'), 0) = 0
    or pg_catalog.to_regprocedure('public.admin_reclassify_venue_kind(uuid,integer,text)') is null
    or pg_catalog.to_regprocedure('public.admin_set_venue_district(uuid,integer,text)') is null
    or pg_catalog.to_regprocedure('public.admin_delete_fact(text,uuid,integer,text)') is null
    or pg_catalog.to_regprocedure('public.admin_update_venue_about(uuid,integer,text[],text)') is null
    -- 地址改正（ADR-0017 補充二十三）走 App「只改錯字」這支（20261203000011 起就有）
    or pg_catalog.to_regprocedure('public.admin_fix_venue_typo(uuid,integer,jsonb)') is null
    or pg_catalog.to_regprocedure('public.is_valid_recurrence(jsonb)') is null
    or pg_catalog.to_regprocedure('private.normalize_recurrence(jsonb)') is null
    or pg_catalog.to_regprocedure('private.clean_alias_list(text[])') is null
    or pg_catalog.to_regprocedure('private.trim_ws(text)') is null
    -- 20261211000002（攤位清單）：沒有這支，攤位清單寫不進去、最後的總數也查不到那張表
    or pg_catalog.to_regprocedure('public.admin_put_stall_lists(jsonb,jsonb)') is null
    -- 20261211000003（招商）：沒有這支，招商寫不進去
    or pg_catalog.to_regprocedure('public.admin_put_recruitments(jsonb,jsonb)') is null
    -- 20261224000001（歇業註記）：沒有這支，歇業的場地標不了
    or pg_catalog.to_regprocedure('public.admin_mark_venue_closed(uuid,integer,jsonb)') is null
    -- 20261226000007（歇業註記的暫停營業、恢復營業）：沒有這支，暫停的場地標不了
    or pg_catalog.to_regprocedure('public.admin_mark_venue_paused(uuid,integer,boolean,jsonb)') is null
    -- 20261225000001（管理單位與電話）：沒有這支，電話補不進去
    or pg_catalog.to_regprocedure('public.admin_fill_venue_contact(uuid,integer,jsonb)') is null
    -- 20261225000002（結束攤位費方案、招商換新版）：同一支 migration 也讓 admin_put_recruitments 收 replaces
    or pg_catalog.to_regprocedure('public.admin_end_fee_plan(uuid,integer)') is null
    -- 20261225000004（改正寫錯的電話）：沒有這支，寫錯的電話改不回來
    or pg_catalog.to_regprocedure('public.admin_correct_venue_phone(uuid,integer,text,text)') is null
    -- 20261226000005（休市）：沒有這支，休市寫不進去
    or pg_catalog.to_regprocedure('public.admin_put_closures(jsonb,uuid[],jsonb)') is null
    -- 20261212000002（合法性未查證可以發佈，ADR-0021）：舊版的 admin_set_venue_status 會擋下未查證的場地，
    -- 寫入包照樣標成寫過、那些場地卻永遠留在草稿（同一包不會再寫一次）。新版函式本體有「ADR-0021」這行註解
    or coalesce(pg_catalog.strpos(pg_catalog.pg_get_functiondef(
         pg_catalog.to_regprocedure('public.admin_set_venue_status(uuid,integer,text)')), 'ADR-0021'), 0) = 0
  as vl_missing \gset
\if :vl_missing
  select pg_catalog.json_build_object('ok', false, 'apply', :'apply'::boolean, 'reason', 'not_deployed')::text
    as vl_result \gset
  \echo :vl_result
  rollback;
  \quit
\endif

-- ---------------------------------------------------------------------
-- 錯誤訊息的分類（訊息由匯入 RPC 產生；只把類別印到公開紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_is_duplicate(p_msg text) returns boolean
language sql immutable as $$
  select p_msg like '疑似重複%'                  -- 場地：150 公尺內／同一區已有同名場地
      or p_msg like '%已經有一樣的時段%'          -- 營業時段
      or p_msg like '%的現行方案，沒有新增%'      -- 攤位費
$$;

create function pg_temp.vl_error_kind(p_msg text) returns text
language sql immutable as $$
  select case
    when p_msg like '找不到名稱或別名%' or p_msg like '找不到場地%' then '找不到場地'
    when p_msg like '%行政區%' then '行政區對不上'
    when p_msg like '%座標%' then '座標不對'
    when p_msg like '不支援的欄位%' or p_msg like '缺少%' then '欄位不對'
    when p_msg like '%已結束%' or p_msg like '%還沒開始%' then '期間不對'
    else '其他'
  end
$$;

-- 寫入包場地列的位置（lng／lat，或 TWD97 的 raw_x／raw_y＋source_crs）；沒有位置回傳 null
create function pg_temp.vl_row_point(p_row jsonb) returns extensions.geography
language sql stable as $$
  select case
    when p_row ? 'raw_x' and p_row ? 'raw_y' then
      extensions.st_transform(
        extensions.st_setsrid(extensions.st_makepoint((p_row ->> 'raw_x')::float8, (p_row ->> 'raw_y')::float8),
                              coalesce((p_row ->> 'source_crs')::int, 3826)),
        4326)::extensions.geography
    when (p_row -> 'raw') ? 'lng' and (p_row -> 'raw') ? 'lat' then
      extensions.st_setsrid(extensions.st_makepoint((p_row -> 'raw' ->> 'lng')::float8, (p_row -> 'raw' ->> 'lat')::float8),
                            4326)::extensions.geography
  end
$$;

-- 同名場地算「同一個地方」的距離（公尺）：與匯入的疑似重複相同，估計的位置放寬到 3 公里
create function pg_temp.vl_row_radius(p_row jsonb) returns float8
language sql immutable as $$
  select case when (p_row -> 'raw' ->> 'location_estimated') = 'true' then 3000 else 150 end::float8
$$;

-- 場地有沒有任何附屬資料（有的話不當成可以換掉的舊草稿）
create function pg_temp.vl_has_children(p_id uuid) returns boolean
language sql stable as $$
  select exists (select 1 from public.venue_sessions x where x.venue_id = p_id)
      or exists (select 1 from public.stall_fee_plans x where x.venue_id = p_id)
      or exists (select 1 from public.recruitments x where x.venue_id = p_id)
      or exists (select 1 from public.venue_closures x where x.venue_id = p_id)
      or exists (select 1 from public.venue_goods x where x.venue_id = p_id)
      or exists (select 1 from public.photos x where x.venue_id = p_id)
      or exists (select 1 from public.content_reports x where x.venue_id = p_id)
      or exists (select 1 from public.favorites x where x.venue_id = p_id)
      or exists (select 1 from public.venues x where x.parent_venue_id = p_id or x.merged_into_id = p_id)
$$;

-- ---------------------------------------------------------------------
-- 分類調整、類型調整的結構（bundle.ts checkReclass 的伺服器版）：同一套欄位與規則，只差 from、to 可以填什麼
--   p_key：寫入包裡的鍵；p_noun：白話名稱；p_allowed：from、to 可以填的值；
--   p_pairs：有的話，「from>to」還要是其中一組（null＝p_allowed 裡任何兩個不同的值都可以）；p_allowed_msg：不合規則時的說明
-- 回傳第一個問題（白話），沒問題回傳 null
-- ---------------------------------------------------------------------
create function pg_temp.vl_check_reclass(b jsonb, p_key text, p_noun text, p_allowed text[], p_pairs text[],
                                         p_allowed_msg text)
returns text
language plpgsql immutable as $$
declare
  f jsonb;
begin
  if pg_catalog.jsonb_typeof(b -> p_key) is distinct from 'array'
     or pg_catalog.jsonb_array_length(b -> p_key) not between 1 and 100 then
    return p_noun || '要 1–100 個';
  end if;
  for f in select e from pg_catalog.jsonb_array_elements(b -> p_key) as e loop
    if pg_catalog.jsonb_typeof(f) is distinct from 'object'
       or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
          is distinct from array['basis', 'district_code', 'from', 'name', 'to'] then
      return p_noun || '的欄位不對';
    end if;
    if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
       or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
      return p_noun || '的場地名稱要 1–100 字';
    end if;
    if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
       or (f ->> 'district_code') !~ '^[0-9]{8}$' then
      return p_noun || '的行政區代碼要是 8 碼';
    end if;
    if pg_catalog.jsonb_typeof(f -> 'from') is distinct from 'string'
       or pg_catalog.jsonb_typeof(f -> 'to') is distinct from 'string'
       or (f ->> 'from') <> all (p_allowed)
       or (f ->> 'to') <> all (p_allowed)
       or (f ->> 'from') = (f ->> 'to')
       or (p_pairs is not null and ((f ->> 'from') || '>' || (f ->> 'to')) <> all (p_pairs)) then
      return p_allowed_msg;
    end if;
    if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
       or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
      return p_noun || '的依據要 1–200 字';
    end if;
  end loop;
  -- 同一個場地（同一區、同名）調整兩次，第二次會變成「已經是新的分類／類型」，看起來像沒做
  if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
        from pg_catalog.jsonb_array_elements(b -> p_key) as e)
     <> pg_catalog.jsonb_array_length(b -> p_key) then
    return p_noun || '有重複的場地';
  end if;
  return null;
end
$$;

-- ---------------------------------------------------------------------
-- 寫入包的結構（apply-bundles.sh 用 jq、Jest 的 checkBundle 都檢查過；這裡是最後一道，錯了整包不寫）
-- 回傳第一個問題（白話），沒問題回傳 null
-- ---------------------------------------------------------------------
create function pg_temp.vl_check_bundle(b jsonb) returns text
language plpgsql immutable as $$
declare
  f jsonb;
  g jsonb;
  l jsonb;
  n int;
  v_problem text;
begin
  if pg_catalog.jsonb_typeof(b) is distinct from 'object' then return '不是 JSON 物件'; end if;
  -- locations（位置確認）、legal_bases（分類調整）、venue_kinds（類型調整）、districts（行政區指定）、
  -- session_removals（營業時段刪除）、aliases（別名補充）、descriptions（簡介更新）、stall_lists（攤位清單）、
  -- recruitments（招商）、closures（休市）、addresses（地址改正）、closed_venues（歇業註記）、contacts（管理單位與電話）、
  -- fee_ends（攤位費方案結束）可有可無；排序用 C 定序，不受資料庫語系影響
  if (select pg_catalog.array_agg(k order by k collate "C")
        from pg_catalog.jsonb_object_keys(
               b - 'locations' - 'legal_bases' - 'venue_kinds' - 'districts' - 'session_removals' - 'aliases'
                 - 'descriptions' - 'stall_lists' - 'recruitments' - 'closures' - 'addresses' - 'closed_venues'
                 - 'contacts' - 'fee_ends') as k)
     is distinct from array['files', 'format', 'id', 'label', 'made_on', 'publish', 'replace_drafts'] then
    return '最上層的欄位不對';
  end if;
  if b -> 'format' is distinct from '1'::jsonb then return '格式版本不是 1'; end if;
  if pg_catalog.jsonb_typeof(b -> 'id') is distinct from 'string'
     or (b ->> 'id') !~ '^20[0-9]{6}-[a-z0-9]+(-[a-z0-9]+)*$' or pg_catalog.length(b ->> 'id') > 80 then
    return '代碼格式不對';
  end if;
  if pg_catalog.jsonb_typeof(b -> 'label') is distinct from 'string'
     or pg_catalog.char_length(pg_catalog.btrim(b ->> 'label')) not between 1 and 100 then
    return '說明要 1–100 字';
  end if;
  if pg_catalog.jsonb_typeof(b -> 'publish') is distinct from 'boolean' then return 'publish 要是 true／false'; end if;
  if pg_catalog.jsonb_typeof(b -> 'replace_drafts') is distinct from 'array'
     or pg_catalog.jsonb_array_length(b -> 'replace_drafts') > 50
     or exists (select 1 from pg_catalog.jsonb_array_elements(b -> 'replace_drafts') as e
                where pg_catalog.jsonb_typeof(e) <> 'string' or pg_catalog.char_length(e #>> '{}') not between 1 and 100) then
    return 'replace_drafts 要是最多 50 個場地名稱';
  end if;
  if pg_catalog.jsonb_typeof(b -> 'files') is distinct from 'array' then return '沒有 files'; end if;
  n := pg_catalog.jsonb_array_length(b -> 'files');
  -- 只有位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、
  -- 歇業註記、管理單位與電話或攤位費方案結束的寫入包可以沒有檔案
  if n > 100 or (n = 0 and not b ?| array['locations', 'legal_bases', 'venue_kinds', 'districts',
                                          'session_removals', 'aliases', 'descriptions', 'stall_lists',
                                          'recruitments', 'closures', 'addresses', 'closed_venues',
                                          'contacts', 'fee_ends']) then
    return '檔案要 1–100 個';
  end if;
  for f in select e from pg_catalog.jsonb_array_elements(b -> 'files') as e loop
    if pg_catalog.jsonb_typeof(f) is distinct from 'object'
       or (f ->> 'entity_type') is null or (f ->> 'entity_type') not in ('venues', 'venue_sessions', 'stall_fee_plans') then
      return '檔案的資料類型不對';
    end if;
    if pg_catalog.jsonb_typeof(f -> 'file_name') is distinct from 'string'
       or pg_catalog.char_length(f ->> 'file_name') not between 1 and 150 then
      return '檔名要 1–150 字';
    end if;
    if pg_catalog.jsonb_typeof(f -> 'source') is distinct from 'object' then return '檔案沒有資料來源'; end if;
    if pg_catalog.jsonb_typeof(f -> 'rows') is distinct from 'array'
       or pg_catalog.jsonb_array_length(f -> 'rows') not between 1 and 1000 then
      return '一個檔案要 1–1000 列';
    end if;
  end loop;

  -- 位置確認（bundle.ts checkLocations 的伺服器版；座標在不在臺灣由 admin_update_venue_location 判斷）
  if b ? 'locations' then
    if pg_catalog.jsonb_typeof(b -> 'locations') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'locations') not between 1 and 100 then
      return '位置確認要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'locations') as e loop
      -- from（2026-12-11，ADR-0017 補充二十一）：改正開放資料原本就錯的座標時，寫當初寫入的座標
      -- 空物件的 array_agg 是 null，null not in (…) 也是 null（if 當成不成立）：coalesce 成空陣列才會擋下
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or coalesce((select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k),
                     '{}'::text[])
            not in (array['basis', 'district_code', 'lat', 'lng', 'name'],
                    array['basis', 'district_code', 'from', 'lat', 'lng', 'name']) then
        return '位置確認的欄位不對';
      end if;
      -- case 保證先確定是物件才拿掉鍵（對純量做 - 會直接出錯，不是回報問題）
      if f ? 'from' and (
           case when pg_catalog.jsonb_typeof(f -> 'from') = 'object'
                then (f -> 'from') - 'lng' - 'lat' <> '{}'::jsonb
                     or pg_catalog.jsonb_typeof(f -> 'from' -> 'lng') is distinct from 'number'
                     or pg_catalog.jsonb_typeof(f -> 'from' -> 'lat') is distinct from 'number'
                else true end) then
        return '位置確認的 from 要是 {lng, lat} 兩個數字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '位置確認的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '位置確認的行政區代碼要是 8 碼';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'lng') is distinct from 'number'
         or pg_catalog.jsonb_typeof(f -> 'lat') is distinct from 'number' then
        return '位置確認的經緯度要是數字';
      end if;
      -- from 和新位置一樣＝沒有要改（bundle.ts 也擋）；上面確定都是數字才比，比法和套用時一樣（小數 6 位）
      if f ? 'from'
         and pg_catalog.round((f -> 'from' ->> 'lng')::numeric, 6) = pg_catalog.round((f ->> 'lng')::numeric, 6)
         and pg_catalog.round((f -> 'from' ->> 'lat')::numeric, 6) = pg_catalog.round((f ->> 'lat')::numeric, 6) then
        return '位置確認的 from 和新位置一樣';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '位置依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地確認兩次，第二次會變成「已經確認過」，看起來像沒做
    if (select pg_catalog.count(distinct public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'locations') as e)
       <> pg_catalog.jsonb_array_length(b -> 'locations') then
      return '位置確認有重複的場地';
    end if;
  end if;

  -- 分類調整：只收這幾種改法（和 admin_reclassify_legal_basis 的 v_moves 相同；其他的要有人確認）
  if b ? 'legal_bases' then
    v_problem := pg_temp.vl_check_reclass(b, 'legal_bases', '分類調整',
                                          array['private_land', 'private_market', 'public_market', 'licensed_night_market', 'unknown', 'vendor_zone'],
                                          array['private_land>private_market', 'private_market>private_land', 'public_market>private_market', 'licensed_night_market>unknown', 'vendor_zone>unknown'],
                                          '分類調整只能是私人場地↔民有市場、待驗證的公有市場→民有市場、待驗證的合法夜市或攤販集中區→合法性未查證');
    if v_problem is not null then return v_problem; end if;
  end if;
  -- 類型調整：任何兩個場地類型之間（類型只是顯示用的分類；和 admin_reclassify_venue_kind 一樣用 enum 檢查）
  if b ? 'venue_kinds' then
    v_problem := pg_temp.vl_check_reclass(b, 'venue_kinds', '類型調整',
                                          pg_catalog.enum_range(null::public.venue_kind)::text[], null,
                                          '類型調整的 from、to 要是場地類型，而且不一樣');
    if v_problem is not null then return v_problem; end if;
  end if;
  -- 行政區指定（bundle.ts checkDistricts 的伺服器版；to 是不是場地位置 2 公里內的區、那一區有沒有同名的場地，
  -- 由 admin_set_venue_district 判斷）
  if b ? 'districts' then
    if pg_catalog.jsonb_typeof(b -> 'districts') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'districts') not between 1 and 100 then
      return '行政區指定要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'districts') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['basis', 'from', 'name', 'to'] then
        return '行政區指定的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '行政區指定的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'from') is distinct from 'string' or (f ->> 'from') !~ '^[0-9]{8}$'
         or pg_catalog.jsonb_typeof(f -> 'to') is distinct from 'string' or (f ->> 'to') !~ '^[0-9]{8}$' then
        return '行政區指定的 from、to 要是 8 碼的行政區代碼';
      end if;
      if (f ->> 'from') = (f ->> 'to') then
        return '行政區指定的 from 和 to 一樣，沒有要改的';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '行政區指定的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地指定兩次，第二次會變成「已經在新的區」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'from') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'districts') as e)
       <> pg_catalog.jsonb_array_length(b -> 'districts') then
      return '行政區指定有重複的場地';
    end if;
  end if;
  -- 營業時段刪除（bundle.ts checkSessionRemovals 的伺服器版；找不找得到那個時段由 vl_apply_session_removals 判斷）
  if b ? 'session_removals' then
    if pg_catalog.jsonb_typeof(b -> 'session_removals') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'session_removals') not between 1 and 100 then
      return '營業時段刪除要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'session_removals') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['closes_at', 'district_code', 'name', 'opens_at', 'reason', 'recurrence',
                                   'session_type'] then
        return '營業時段刪除的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '營業時段刪除的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '營業時段刪除的行政區代碼要是 8 碼';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'session_type') is distinct from 'string'
         or (f ->> 'session_type') <> all (pg_catalog.enum_range(null::public.session_type)::text[]) then
        return '營業時段刪除的時段類型不對';
      end if;
      -- 營業日要是資料庫認得的寫法（is_valid_recurrence 對不認得的 kind 回 false、不會出錯）：不然一定找不到
      if pg_catalog.jsonb_typeof(f -> 'recurrence') is distinct from 'object'
         or not public.is_valid_recurrence(f -> 'recurrence') then
        return '營業時段刪除的營業日寫法不對';
      end if;
      if (pg_catalog.jsonb_typeof(f -> 'opens_at') is distinct from 'null'
          and (pg_catalog.jsonb_typeof(f -> 'opens_at') is distinct from 'string'
               or (f ->> 'opens_at') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
         or (pg_catalog.jsonb_typeof(f -> 'closes_at') is distinct from 'null'
             and (pg_catalog.jsonb_typeof(f -> 'closes_at') is distinct from 'string'
                  or (f ->> 'closes_at') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')) then
        return '營業時段刪除的開始、結束時間要是 HH:MM 或 null';
      end if;
      -- 原因的規則與 admin_delete_fact 相同（去頭尾空白後 1–200 字）
      if pg_catalog.jsonb_typeof(f -> 'reason') is distinct from 'string'
         or private.trim_ws(f ->> 'reason') is null or pg_catalog.char_length(private.trim_ws(f ->> 'reason')) > 200 then
        return '營業時段刪除的原因要 1–200 字';
      end if;
    end loop;
    -- 同一個時段刪兩次，第二次會變成「已經刪掉了」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name') || '|'
                                         || (e ->> 'session_type') || '|'
                                         || private.normalize_recurrence(e -> 'recurrence')::text || '|'
                                         || coalesce(e ->> 'opens_at', '-') || '|' || coalesce(e ->> 'closes_at', '-'))
          from pg_catalog.jsonb_array_elements(b -> 'session_removals') as e)
       <> pg_catalog.jsonb_array_length(b -> 'session_removals') then
      return '營業時段刪除有重複的時段';
    end if;
  end if;
  -- 攤位費方案結束（bundle.ts checkFeeEnds 的伺服器版；找不找得到那個方案由 vl_apply_fee_ends 判斷）
  if b ? 'fee_ends' then
    if pg_catalog.jsonb_typeof(b -> 'fee_ends') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'fee_ends') not between 1 and 200 then
      return '攤位費方案結束要 1–200 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'fee_ends') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['district_code', 'goods_scope', 'name', 'plan_label', 'reason'] then
        return '攤位費方案結束的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '攤位費方案結束的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '攤位費方案結束的行政區代碼要是 8 碼';
      end if;
      -- 方案名稱存進去時已經去頭尾空白、最多 60 字（private.normalize_fee_plan）：寫法不同就一定找不到
      if pg_catalog.jsonb_typeof(f -> 'plan_label') is distinct from 'string'
         or private.trim_ws(f ->> 'plan_label') is distinct from (f ->> 'plan_label')
         or pg_catalog.char_length(f ->> 'plan_label') > 60 then
        return '攤位費方案結束的方案名稱要 1–60 字、前後沒有空白';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'goods_scope') is distinct from 'string'
         or (f ->> 'goods_scope') <> all (pg_catalog.enum_range(null::public.goods_scope)::text[]) then
        return '攤位費方案結束的品項範圍不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'reason') is distinct from 'string'
         or private.trim_ws(f ->> 'reason') is null or pg_catalog.char_length(private.trim_ws(f ->> 'reason')) > 200 then
        return '攤位費方案結束的原因要 1–200 字';
      end if;
    end loop;
    -- 同一個方案結束兩次，第二次會變成「已經結束了」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name') || '|'
                                         || (e ->> 'goods_scope') || '|' || (e ->> 'plan_label'))
          from pg_catalog.jsonb_array_elements(b -> 'fee_ends') as e)
       <> pg_catalog.jsonb_array_length(b -> 'fee_ends') then
      return '攤位費方案結束有重複的方案';
    end if;
  end if;
  -- 別名補充（bundle.ts checkAliases 的伺服器版；加完會不會超過 20 個由 vl_apply_aliases 判斷）
  if b ? 'aliases' then
    if pg_catalog.jsonb_typeof(b -> 'aliases') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'aliases') not between 1 and 100 then
      return '別名補充要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'aliases') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['add', 'basis', 'district_code', 'name'] then
        return '別名補充的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '別名補充的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '別名補充的行政區代碼要是 8 碼';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'add') is distinct from 'array'
         or pg_catalog.jsonb_array_length(f -> 'add') not between 1 and 10 then
        return '別名補充每個場地要加 1–10 個別名';
      end if;
      -- 每個別名：文字、1–100 字、前後沒有空白、沒有切別名的符號（admin_update_venue_about 也擋）、和場地名稱不同
      if exists (
        select 1 from pg_catalog.jsonb_array_elements(f -> 'add') as a
        where pg_catalog.jsonb_typeof(a) is distinct from 'string'
           or private.trim_ws(a #>> '{}') is distinct from (a #>> '{}')
           or pg_catalog.char_length(a #>> '{}') > 100
           or (a #>> '{}') ~ E'[,、;；，\r\n\t]'
           or public.normalize_zh(a #>> '{}') = public.normalize_zh(f ->> 'name')) then
        return '別名補充的別名要 1–100 字、前後沒有空白、沒有逗號頓號分號換行、和場地名稱不同';
      end if;
      if (select pg_catalog.count(distinct public.normalize_zh(a)) from pg_catalog.jsonb_array_elements_text(f -> 'add') as a)
         <> pg_catalog.jsonb_array_length(f -> 'add') then
        return '別名補充有重複的別名';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '別名補充的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地寫成兩項：要加的別名寫在同一項（報告的「加了幾個場地」才對得上，稽核紀錄一個場地一筆）
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'aliases') as e)
       <> pg_catalog.jsonb_array_length(b -> 'aliases') then
      return '別名補充有重複的場地';
    end if;
  end if;
  -- 簡介更新（bundle.ts checkDescriptions 的伺服器版；「要寫是哪一年的消息」只有那邊檢查）
  if b ? 'descriptions' then
    if pg_catalog.jsonb_typeof(b -> 'descriptions') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'descriptions') not between 1 and 100 then
      return '簡介更新要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'descriptions') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['basis', 'district_code', 'from', 'name', 'to', 'url'] then
        return '簡介更新的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '簡介更新的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '簡介更新的行政區代碼要是 8 碼';
      end if;
      -- 原本與新的簡介：null（沒有）或整理好的一段文字。空字串不收（存進去會變成 null，下次就對不上 from）
      if exists (
        select 1 from (values (f -> 'from'), (f -> 'to')) as x(v)
        where pg_catalog.jsonb_typeof(x.v) not in ('string', 'null')
           or (pg_catalog.jsonb_typeof(x.v) = 'string'
               and (private.trim_ws(x.v #>> '{}') is distinct from (x.v #>> '{}')
                    or pg_catalog.char_length(x.v #>> '{}') > 300
                    or (x.v #>> '{}') ~ '[[:cntrl:]]'))) then
        return '簡介更新原本與新的簡介要 1–300 字、前後沒有空白、不能換行；沒有就寫 null';
      end if;
      if (f ->> 'from') is not distinct from (f ->> 'to') then
        return '簡介更新原本與新的簡介一樣，沒有要改的';
      end if;
      -- 場地頁直接顯示這一段：電話、信箱多半是承辦人的（管理單位的電話有自己的欄位），網址不會變成連結（出處寫在 url）。
      -- 先把全形轉成半形；電話的判斷和 bundle.ts hasContactDetail 相同：拿掉分隔符號後有 0 開頭的 9–10 碼
      if pg_catalog.normalize(f ->> 'to', 'NFKC') ~* '(https?://|www[.])'
         or pg_catalog.normalize(f ->> 'to', 'NFKC') ~ '[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+'
         or pg_catalog.regexp_replace(pg_catalog.normalize(f ->> 'to', 'NFKC'), '[[:space:]()#‐–—-]', '', 'g')
            ~ '0[0-9]{8,9}' then
        return '簡介更新的簡介不能寫電話、信箱或網址（出處的網址寫在 url）';
      end if;
      -- 出處的網址一定要有：場地頁不會列簡介的來源，之後有人問「這是哪裡說的」要從稽核紀錄查得到
      if pg_catalog.jsonb_typeof(f -> 'url') is distinct from 'string' or not private.is_safe_https_url(f ->> 'url') then
        return '簡介更新的出處要有 https:// 開頭的網址';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '簡介更新的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地改兩次，第二次會變成「簡介被改過、不動」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'descriptions') as e)
       <> pg_catalog.jsonb_array_length(b -> 'descriptions') then
      return '簡介更新有重複的場地';
    end if;
  end if;
  -- 攤位清單（bundle.ts checkStallLists 的伺服器版：結構、數量、同一份資料集不分兩組、同一組不重複場地）。
  -- 營業項目、攤數、資料日期、來源的內容由 admin_put_stall_lists 檢查（vl_apply_stall_lists），錯了整包不寫
  if b ? 'stall_lists' then
    if pg_catalog.jsonb_typeof(b -> 'stall_lists') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'stall_lists') not between 1 and 20 then
      return '攤位清單要 1–20 組';
    end if;
    for g in select e from pg_catalog.jsonb_array_elements(b -> 'stall_lists') as e loop
      if pg_catalog.jsonb_typeof(g) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g) as k)
            is distinct from array['as_of', 'is_complete', 'kind', 'source', 'venues'] then
        return '攤位清單的欄位不對';
      end if;
      -- 網址是認出「同一份資料集」的鍵（admin_put_stall_lists 也一定要有）
      if pg_catalog.jsonb_typeof(g -> 'source') is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g -> 'source') as k)
            is distinct from array['kind', 'publisher', 'title', 'url']
         or pg_catalog.jsonb_typeof(g -> 'source' -> 'url') is distinct from 'string' then
        return '攤位清單的資料來源欄位不對（一定要有網址）';
      end if;
      if pg_catalog.jsonb_typeof(g -> 'venues') is distinct from 'array'
         or pg_catalog.jsonb_array_length(g -> 'venues') not between 1 and 200 then
        return '攤位清單每組要 1–200 個場地';
      end if;
      for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
        if pg_catalog.jsonb_typeof(l) is distinct from 'object'
           or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(l) as k)
              is distinct from array['district_code', 'items', 'name', 'total_stalls', 'vacant_stalls'] then
          return '攤位清單的場地欄位不對';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'name') is distinct from 'string'
           or pg_catalog.char_length(l ->> 'name') not between 1 and 100 then
          return '攤位清單的場地名稱要 1–100 字';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'district_code') is distinct from 'string'
           or (l ->> 'district_code') !~ '^[0-9]{8}$' then
          return '攤位清單的行政區代碼要是 8 碼';
        end if;
      end loop;
      -- 同一組裡同一個場地兩次：admin_put_stall_lists 會整批擋下，這裡先說清楚
      if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
            from pg_catalog.jsonb_array_elements(g -> 'venues') as e)
         <> pg_catalog.jsonb_array_length(g -> 'venues') then
        return '攤位清單同一組有重複的場地';
      end if;
    end loop;
    -- 同一份資料集分成兩組：同一個場地會被寫兩次（第二次把第一次換掉），報告的數字也對不上
    if (select pg_catalog.count(distinct e -> 'source' ->> 'url')
          from pg_catalog.jsonb_array_elements(b -> 'stall_lists') as e)
       <> pg_catalog.jsonb_array_length(b -> 'stall_lists') then
      return '攤位清單有兩組是同一份資料集（網址相同）';
    end if;
  end if;
  -- 招商（bundle.ts checkRecruitments 的伺服器版：結構、數量、同一份公告不分兩組、同一組不重複場地）。
  -- 招商內容與來源由 admin_put_recruitments 檢查（vl_apply_recruitments），錯了整包不寫
  if b ? 'recruitments' then
    if pg_catalog.jsonb_typeof(b -> 'recruitments') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'recruitments') not between 1 and 20 then
      return '招商要 1–20 份公告';
    end if;
    for g in select e from pg_catalog.jsonb_array_elements(b -> 'recruitments') as e loop
      if pg_catalog.jsonb_typeof(g) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g) as k)
            is distinct from array['source', 'venues'] then
        return '招商的欄位不對';
      end if;
      -- 招商一定要附公告的網址（admin_put_recruitments 也會擋），也用網址認出同一份公告
      if pg_catalog.jsonb_typeof(g -> 'source') is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g -> 'source') as k)
            is distinct from array['kind', 'publisher', 'title', 'url']
         or pg_catalog.jsonb_typeof(g -> 'source' -> 'url') is distinct from 'string' then
        return '招商的資料來源欄位不對（一定要有網址）';
      end if;
      if pg_catalog.jsonb_typeof(g -> 'venues') is distinct from 'array'
         or pg_catalog.jsonb_array_length(g -> 'venues') not between 1 and 200 then
        return '招商每份公告要 1–200 個場地';
      end if;
      for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
        -- replaces（要換掉的舊公告網址）可有可無
        if pg_catalog.jsonb_typeof(l) is distinct from 'object'
           or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(l - 'replaces') as k)
              is distinct from array['district_code', 'name', 'recruitment']
           or pg_catalog.jsonb_typeof(l -> 'recruitment') is distinct from 'object' then
          return '招商的場地欄位不對';
        end if;
        if l ? 'replaces'
           and (pg_catalog.jsonb_typeof(l -> 'replaces') is distinct from 'string'
                or not private.is_safe_https_url(l ->> 'replaces')) then
          return '招商要換掉的舊公告要寫 https 網址';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'name') is distinct from 'string'
           or pg_catalog.char_length(l ->> 'name') not between 1 and 100 then
          return '招商的場地名稱要 1–100 字';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'district_code') is distinct from 'string'
           or (l ->> 'district_code') !~ '^[0-9]{8}$' then
          return '招商的行政區代碼要是 8 碼';
        end if;
      end loop;
      -- 同一組裡同一個場地兩次：admin_put_recruitments 會整批擋下，這裡先說清楚
      if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
            from pg_catalog.jsonb_array_elements(g -> 'venues') as e)
         <> pg_catalog.jsonb_array_length(g -> 'venues') then
        return '招商同一份公告有重複的場地';
      end if;
    end loop;
    -- 同一份公告分成兩組：資料來源會建兩筆、報告的數字也對不上
    if (select pg_catalog.count(distinct e -> 'source' ->> 'url')
          from pg_catalog.jsonb_array_elements(b -> 'recruitments') as e)
       <> pg_catalog.jsonb_array_length(b -> 'recruitments') then
      return '招商有兩組是同一份公告（網址相同）';
    end if;
  end if;
  -- 休市（bundle.ts checkClosures 的伺服器版：結構、數量、同一組不重複場地）。日期、原因、公開說明與來源由
  -- admin_put_closures 檢查（vl_apply_closures），錯了整包不寫。網址相同的兩組可以：同一份公告各市場休的日子不一樣
  if b ? 'closures' then
    if pg_catalog.jsonb_typeof(b -> 'closures') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'closures') not between 1 and 20 then
      return '休市要 1–20 組';
    end if;
    for g in select e from pg_catalog.jsonb_array_elements(b -> 'closures') as e loop
      if pg_catalog.jsonb_typeof(g) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g) as k)
            is distinct from array['periods', 'source', 'venues'] then
        return '休市的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(g -> 'source') is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(g -> 'source') as k)
            is distinct from array['kind', 'publisher', 'title', 'url']
         or pg_catalog.jsonb_typeof(g -> 'source' -> 'url') is distinct from 'string' then
        return '休市的資料來源欄位不對（一定要有網址）';
      end if;
      if pg_catalog.jsonb_typeof(g -> 'periods') is distinct from 'array'
         or pg_catalog.jsonb_array_length(g -> 'periods') not between 1 and 60 then
        return '休市每組要 1–60 段';
      end if;
      for l in select e from pg_catalog.jsonb_array_elements(g -> 'periods') as e loop
        if pg_catalog.jsonb_typeof(l) is distinct from 'object'
           or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(l) as k)
              is distinct from array['first_day', 'last_day', 'note', 'reason'] then
          return '休市的日期欄位不對';
        end if;
      end loop;
      if pg_catalog.jsonb_typeof(g -> 'venues') is distinct from 'array'
         or pg_catalog.jsonb_array_length(g -> 'venues') not between 1 and 200 then
        return '休市每組要 1–200 個場地';
      end if;
      for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
        if pg_catalog.jsonb_typeof(l) is distinct from 'object'
           or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(l) as k)
              is distinct from array['district_code', 'name'] then
          return '休市的場地欄位不對';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'name') is distinct from 'string'
           or pg_catalog.char_length(l ->> 'name') not between 1 and 100 then
          return '休市的場地名稱要 1–100 字';
        end if;
        if pg_catalog.jsonb_typeof(l -> 'district_code') is distinct from 'string'
           or (l ->> 'district_code') !~ '^[0-9]{8}$' then
          return '休市的行政區代碼要是 8 碼';
        end if;
      end loop;
      -- 同一組裡同一個場地兩次：admin_put_closures 會整批擋下，這裡先說清楚
      if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
            from pg_catalog.jsonb_array_elements(g -> 'venues') as e)
         <> pg_catalog.jsonb_array_length(g -> 'venues') then
        return '休市同一組有重複的場地';
      end if;
    end loop;
  end if;
  -- 地址改正（bundle.ts checkAddresses 的伺服器版；地址還是不是 from 由 vl_apply_addresses 判斷）
  if b ? 'addresses' then
    if pg_catalog.jsonb_typeof(b -> 'addresses') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'addresses') not between 1 and 100 then
      return '地址改正要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'addresses') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k)
            is distinct from array['basis', 'district_code', 'from', 'name', 'to'] then
        return '地址改正的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '地址改正的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '地址改正的行政區代碼要是 8 碼';
      end if;
      -- from、to：1–200 字（admin_fix_venue_typo 的地址上限）、前後沒有空白（trim_ws 對空字串回 null，也擋掉空的）、
      -- 沒有換行與 tab（地址只有一行；場地頁、匯出都照原樣顯示）
      if pg_catalog.jsonb_typeof(f -> 'from') is distinct from 'string'
         or pg_catalog.jsonb_typeof(f -> 'to') is distinct from 'string'
         or private.trim_ws(f ->> 'from') is distinct from (f ->> 'from')
         or private.trim_ws(f ->> 'to') is distinct from (f ->> 'to')
         or pg_catalog.char_length(f ->> 'from') > 200 or pg_catalog.char_length(f ->> 'to') > 200
         or (f ->> 'from') ~ E'[\r\n\t]' or (f ->> 'to') ~ E'[\r\n\t]' then
        return '地址改正的 from、to 要是 1–200 字的地址（前後沒有空白、沒有換行）';
      end if;
      -- 只差臺／台、全形半形、空白標點＝沒有要改的（套用時也是這樣比，改了也會被當成「已經是新地址」）
      if public.normalize_zh(f ->> 'from') = public.normalize_zh(f ->> 'to') then
        return '地址改正的 from 和 to 一樣，沒有要改的';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '地址改正的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地改兩次，第二次會變成「地址被改過、不動」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'addresses') as e)
       <> pg_catalog.jsonb_array_length(b -> 'addresses') then
      return '地址改正有重複的場地';
    end if;
  end if;
  -- 歇業註記（bundle.ts checkClosedVenues 的伺服器版：結構、數量、依據、不重複）。
  -- 來源的內容（種類、標題、發布單位、網址）由 admin_mark_venue_closed、admin_mark_venue_paused 檢查（vl_apply_closed），
  -- 錯了整包不寫
  if b ? 'closed_venues' then
    if pg_catalog.jsonb_typeof(b -> 'closed_venues') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'closed_venues') not between 1 and 100 then
      return '歇業註記要 1–100 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'closed_venues') as e loop
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f) as k where k <> 'to')
            is distinct from array['basis', 'district_code', 'name', 'source'] then
        return '歇業註記的欄位不對';
      end if;
      -- 沒寫 to＝已歇業；「permanently_closed」不收：同一件事只有一種寫法
      if f ? 'to' and not coalesce(f ->> 'to' in ('temporarily_closed', 'published'), false) then
        return '歇業註記的 to 只能是 temporarily_closed（暫停營業）或 published（恢復營業），已歇業不用寫';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '歇業註記的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '歇業註記的行政區代碼要是 8 碼';
      end if;
      -- 標已歇業一定要附來源的網址（admin_mark_venue_closed 也會擋）：場地頁要看得到憑什麼說它歇業
      if pg_catalog.jsonb_typeof(f -> 'source') is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f -> 'source') as k)
            is distinct from array['kind', 'publisher', 'title', 'url']
         or pg_catalog.jsonb_typeof(f -> 'source' -> 'url') is distinct from 'string' then
        return '歇業註記的資料來源欄位不對（一定要有網址）';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '歇業註記的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地標兩次，第二次會變成「已經是歇業、不動」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'closed_venues') as e)
       <> pg_catalog.jsonb_array_length(b -> 'closed_venues') then
      return '歇業註記有重複的場地';
    end if;
  end if;
  -- 管理單位與電話（bundle.ts checkContacts 的伺服器版：結構、數量、網址、依據、不重複）。
  -- 管理單位與電話的內容由 admin_fill_venue_contact 檢查（vl_apply_contacts），錯了整包不寫
  if b ? 'contacts' then
    if pg_catalog.jsonb_typeof(b -> 'contacts') is distinct from 'array'
       or pg_catalog.jsonb_array_length(b -> 'contacts') not between 1 and 200 then
      return '管理單位與電話要 1–200 個';
    end if;
    for f in select e from pg_catalog.jsonb_array_elements(b -> 'contacts') as e loop
      -- from_phone 只有改正之前寫錯的電話才寫；其他的欄位都要在
      if pg_catalog.jsonb_typeof(f) is distinct from 'object'
         or (select pg_catalog.array_agg(k order by k collate "C") from pg_catalog.jsonb_object_keys(f - 'from_phone') as k)
            is distinct from array['basis', 'contact_phone', 'district_code', 'manager_org', 'name', 'url'] then
        return '管理單位與電話的欄位不對';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'name') is distinct from 'string'
         or pg_catalog.char_length(f ->> 'name') not between 1 and 100 then
        return '管理單位與電話的場地名稱要 1–100 字';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'district_code') is distinct from 'string'
         or (f ->> 'district_code') !~ '^[0-9]{8}$' then
        return '管理單位與電話的行政區代碼要是 8 碼';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'manager_org') is distinct from 'string'
         or pg_catalog.jsonb_typeof(f -> 'contact_phone') not in ('string', 'null') then
        return '管理單位要是文字、電話要是文字或 null';
      end if;
      -- 資料庫存的都是統一寫法：寫法不同的會對不上，看起來像「有人改過」而不是寫入包寫錯
      if f ? 'from_phone'
         and (pg_catalog.jsonb_typeof(f -> 'from_phone') is distinct from 'string'
              or (select p.phone from private.parse_contact_phone(f ->> 'from_phone') as p) is distinct from (f ->> 'from_phone')
              or pg_catalog.jsonb_typeof(f -> 'contact_phone') is distinct from 'string'
              or f ->> 'from_phone' = f ->> 'contact_phone') then
        return '改正電話要寫原本寫錯的那一支（統一寫法）和正確的電話，兩支不能一樣';
      end if;
      -- 出處的網址一定要有：場地頁不會列電話的來源，之後有人問「這支電話哪裡來的」要從稽核紀錄查得到
      if pg_catalog.jsonb_typeof(f -> 'url') is distinct from 'string' or not private.is_safe_https_url(f ->> 'url') then
        return '管理單位與電話的出處要有 https:// 開頭的網址';
      end if;
      if pg_catalog.jsonb_typeof(f -> 'basis') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(f ->> 'basis')) = 0 or pg_catalog.char_length(f ->> 'basis') > 200 then
        return '管理單位與電話的依據要 1–200 字';
      end if;
    end loop;
    -- 同一個場地補兩次，第二次會變成「已經有了」或「已經有不同的電話」，看起來像沒做
    if (select pg_catalog.count(distinct (e ->> 'district_code') || '|' || public.normalize_zh(e ->> 'name'))
          from pg_catalog.jsonb_array_elements(b -> 'contacts') as e)
       <> pg_catalog.jsonb_array_length(b -> 'contacts') then
      return '管理單位與電話有重複的場地';
    end if;
  end if;
  return null;
end
$$;

-- ---------------------------------------------------------------------
-- 換掉舊草稿（見檔頭）→ {"replaced","kept":{"原因":數量},"not_found"}
-- ---------------------------------------------------------------------
create function pg_temp.vl_replace_drafts(b jsonb) returns jsonb
language plpgsql as $$
declare
  v_name text;
  v record;
  v_reason text;
  v_found boolean;
  v_replaced int := 0;
  v_not_found int := 0;
  v_kept jsonb := '{}'::jsonb;
begin
  for v_name in select e from pg_catalog.jsonb_array_elements_text(b -> 'replace_drafts') as e loop
    v_found := false;
    for v in
      select ve.id, ve.version, ve.source_id
      from public.venues ve
      where ve.deleted_at is null
        and ve.status = 'draft'
        and public.normalize_zh(ve.name) = public.normalize_zh(v_name)
        and exists (
          select 1
          from pg_catalog.jsonb_array_elements(b -> 'files') as f,
               pg_catalog.jsonb_array_elements(f -> 'rows') as r
          where f ->> 'entity_type' = 'venues'
            and public.normalize_zh(r -> 'raw' ->> 'name') = public.normalize_zh(v_name)
            and extensions.st_dwithin(ve.location, pg_temp.vl_row_point(r), pg_temp.vl_row_radius(r)))
      order by ve.id
      for update
    loop
      v_found := true;
      v_reason := case
        when v.version <> 1 then '匯入後改過'
        when not exists (
          select 1 from private.import_rows ir
          where ir.match_venue_id = v.id and ir.applied_at is not null and ir.error is null
            and coalesce(ir.action, 'insert') = 'insert') then '不是匯入建立的'
        when exists (
          select 1 from public.data_sources ds where ds.id = v.source_id and ds.kind = 'gov_open_data') then '來源已經是開放資料'
        when pg_temp.vl_has_children(v.id) then '已經有營業時段等資料'
      end;
      if v_reason is null then
        perform public.admin_delete_venue(
          v.id, v.version, '改用政府開放資料重新寫入（原本的資料來源沒有標示授權；Claude 直接寫入）');
        v_replaced := v_replaced + 1;
      else
        v_kept := v_kept || pg_catalog.jsonb_build_object(v_reason, coalesce((v_kept ->> v_reason)::int, 0) + 1);
      end if;
    end loop;
    if not v_found then
      v_not_found := v_not_found + 1;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('replaced', v_replaced, 'kept', v_kept, 'not_found', v_not_found);
end
$$;

-- ---------------------------------------------------------------------
-- 匯入一個檔案 → {"entity_type","rows","sent","created","duplicates","skipped_deleted","errors":[{"row_no","kind"}],
--                 "status":"written"|"nothing_new","batch_id"}（batch_id 給呼叫端收集新建的場地，不輸出）
-- ---------------------------------------------------------------------
create function pg_temp.vl_import_file(f jsonb) returns jsonb
language plpgsql as $$
declare
  v_type text := f ->> 'entity_type';
  v_rows jsonb := f -> 'rows';
  v_send jsonb;
  v_skipped_deleted int := 0;
  v_n int;
  v_i int := 0;
  v_start jsonb;
  v_batch uuid;
  v_res jsonb;
  v_rounds int := 0;
  v_created int := 0;
  v_dups int := 0;
  v_errors jsonb := '[]'::jsonb;
  v_status text := 'written';
begin
  if v_type = 'venues' then
    -- 這次寫入之前就刪掉的同名場地（deleted_at < now()：now() 是交易開始的時間，這次換掉的舊草稿不算）。
    -- 附近還有沒刪的同名場地（例：之前換掉舊草稿、重建的那一個）就照常送出，由匯入回報「已經有」：
    -- 不然報告會說「刪除過」，看起來像場地不見了
    select coalesce(pg_catalog.jsonb_agg(x.r order by x.n) filter (where not x.deleted), '[]'::jsonb),
           pg_catalog.count(*) filter (where x.deleted)
      into v_send, v_skipped_deleted
    from (
      select r, (r ->> 'row_no')::int as n,
             exists (
               select 1 from public.venues ve
               where ve.deleted_at is not null and ve.deleted_at < pg_catalog.now()
                 and public.normalize_zh(ve.name) = public.normalize_zh(r -> 'raw' ->> 'name')
                 and extensions.st_dwithin(ve.location, pg_temp.vl_row_point(r), pg_temp.vl_row_radius(r))
             )
             and not exists (
               select 1 from public.venues ve
               where ve.deleted_at is null
                 and public.normalize_zh(ve.name) = public.normalize_zh(r -> 'raw' ->> 'name')
                 and extensions.st_dwithin(ve.location, pg_temp.vl_row_point(r), pg_temp.vl_row_radius(r))
             ) as deleted
      from pg_catalog.jsonb_array_elements(v_rows) as r
    ) as x;
  else
    v_send := v_rows;
  end if;
  v_n := pg_catalog.jsonb_array_length(v_send);

  if v_n > 0 then
    begin
      v_start := public.admin_start_import(v_type, 'Claude 寫入：' || (f ->> 'file_name'), f -> 'source');
      v_batch := (v_start ->> 'batch_id')::uuid;
      while v_i < v_n loop
        perform public.admin_import_rows(
          v_batch,
          (select pg_catalog.jsonb_agg(e order by o)
             from pg_catalog.jsonb_array_elements(v_send) with ordinality as t(e, o)
            where o > v_i and o <= v_i + 200));
        v_i := v_i + 200;
      end loop;
      loop
        v_res := public.admin_apply_import_batch(v_batch, 200);
        exit when (v_res ->> 'remaining')::int = 0;
        v_rounds := v_rounds + 1;
        if (v_res ->> 'processed')::int = 0 or v_rounds > 20 then
          raise exception '匯入沒有進展（還剩 % 列）', v_res ->> 'remaining';
        end if;
      end loop;

      select pg_catalog.count(*) filter (where ir.applied_at is not null and ir.error is null),
             pg_catalog.count(*) filter (where ir.error is not null and pg_temp.vl_is_duplicate(ir.error)),
             coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                        'row_no', ir.row_no, 'kind', pg_temp.vl_error_kind(ir.error)) order by ir.row_no)
                      filter (where ir.error is not null and not pg_temp.vl_is_duplicate(ir.error)), '[]'::jsonb)
        into v_created, v_dups, v_errors
      from private.import_rows ir
      where ir.batch_id = v_batch;

      if v_created = 0 then
        -- 一筆都沒新增：把這個檔案的匯入紀錄、資料來源一起退回（子交易），上面算好的數字留著回報
        raise exception using errcode = 'VL001', message = 'nothing new';
      end if;
    exception when sqlstate 'VL001' then
      v_status := 'nothing_new';
      v_batch := null;
    end;
  else
    v_status := 'nothing_new';
  end if;

  return pg_catalog.jsonb_build_object(
    'entity_type', v_type, 'rows', pg_catalog.jsonb_array_length(v_rows), 'sent', v_n,
    'created', v_created, 'duplicates', v_dups, 'skipped_deleted', v_skipped_deleted,
    'errors', v_errors, 'status', v_status, 'batch_id', v_batch);
end
$$;

-- ---------------------------------------------------------------------
-- 位置確認（見檔頭）→ {"moved","accepted","already","deleted","errors":[{"index","kind"}],"ids":[…],"log":[…]}
--   index 從 1 開始（第幾個位置確認）；ids：這次確認了位置的場地（給發佈用，不輸出）；
--   log：每一項的場地、名稱、原本與新的座標、行政區、依據與結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_locations(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  v_pt extensions.geography;
  v_live int;
  v_gone int;
  -- 找到的場地（用純量變數、不用 record：找不到場地時稽核紀錄也要寫得出 null，record 沒指派過會直接出錯）
  v_vid uuid;
  v_version int;
  v_needs boolean;
  v_method public.location_method;
  v_lng float8;
  v_lat float8;
  v_res jsonb;
  v_go boolean;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"moved":0,"accepted":0,"already":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_ids jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'locations', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_needs := null;
    v_method := null;
    v_lng := null;
    v_lat := null;
    v_res := null;
    v_go := null;
    v_pt := extensions.st_setsrid(extensions.st_makepoint((l ->> 'lng')::float8, (l ->> 'lat')::float8), 4326)
              ::extensions.geography;
    -- 同名、在新位置 3 公里內（估計的位置可能偏很多；與匯入「疑似重複」對估計位置用的範圍相同）
    select pg_catalog.count(*) filter (where ve.deleted_at is null and ve.status <> 'merged'),
           pg_catalog.count(*) filter (where ve.deleted_at is not null or ve.status = 'merged')
      into v_live, v_gone
    from public.venues ve
    where public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
      and extensions.st_dwithin(ve.location, v_pt, 3000);

    if v_live = 0 and v_gone = 0 then
      v_kind := '找不到場地';
    elsif v_live = 0 then
      v_result := 'deleted';             -- 創辦人刪掉或合併了：不動
    elsif v_live > 1 then
      v_kind := '同名場地不只一個';
    else
      select ve.id, ve.version, ve.needs_review, ve.location_method,
             extensions.st_x(ve.location::extensions.geometry),
             extensions.st_y(ve.location::extensions.geometry)
        into v_vid, v_version, v_needs, v_method, v_lng, v_lat
      from public.venues ve
      where ve.deleted_at is null and ve.status <> 'merged'
        and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
        and extensions.st_dwithin(ve.location, v_pt, 3000)
      for update;
      -- 要不要改：有 from（開放資料原本的座標就錯，ADR-0017 補充二十一）看資料庫的座標是不是還是 from——
      -- 是＝沒人動過，改；不是＝創辦人或之前的寫入包改過，以那個為準。沒有 from 只改「位置是估計的」。
      if l ? 'from' then
        v_go := pg_catalog.round(v_lng::numeric, 6) = pg_catalog.round((l -> 'from' ->> 'lng')::numeric, 6)
                and pg_catalog.round(v_lat::numeric, 6) = pg_catalog.round((l -> 'from' ->> 'lat')::numeric, 6);
      else
        v_go := private.is_estimated_location(v_needs, v_method);
      end if;
      if not v_go then
        v_result := 'already';           -- 創辦人已經確認或改過位置：以創辦人的為準，不動
      else
        -- 子交易：改完才發現行政區不對時，連同這一筆的修改一起退回（整包本來就會不寫，這裡讓回報的原因說得準）
        begin
          -- 有 from 時不會走到「位置沒錯」：資料庫＝from，而 from 和新位置不一樣（驗證時擋掉了）
          if pg_catalog.round(v_lng::numeric, 6) = pg_catalog.round((l ->> 'lng')::numeric, 6)
             and pg_catalog.round(v_lat::numeric, 6) = pg_catalog.round((l ->> 'lat')::numeric, 6) then
            v_res := public.admin_accept_venue_location(v_vid, v_version);
            v_result := 'accepted';
          else
            v_res := public.admin_update_venue_location(
              v_vid, v_version, (l ->> 'lng')::float8, (l ->> 'lat')::float8, 'pin', 'fix');
            v_result := 'moved';
          end if;
          if (v_res ->> 'district_code') is distinct from (l ->> 'district_code') then
            raise exception using errcode = 'VL002', message = 'district mismatch';
          end if;
          if (v_res ->> 'needs_review')::boolean then
            -- 新位置在行政區界外（系統先歸到最近的區）：寫入包說的是確切位置，不該在界外，交給 Claude 再查
            raise exception using errcode = 'VL003', message = 'outside district';
          end if;
        exception
          when sqlstate 'VL002' then v_kind := '行政區對不上'; v_result := null;
          when sqlstate 'VL003' then v_kind := '在行政區界外'; v_result := null;
          when sqlstate 'PT409' then v_kind := '版本或同名衝突'; v_result := null;
          when sqlstate 'PT400' then v_kind := '座標不對'; v_result := null;
          when others then v_kind := '其他'; v_result := null;
        end;
      end if;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
      if v_result in ('moved', 'accepted') then
        v_ids := v_ids || pg_catalog.jsonb_build_array(v_vid);
      end if;
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'lng', l -> 'lng', 'lat', l -> 'lat', 'previous_lng', v_lng, 'previous_lat', v_lat,
      'from', l -> 'from', 'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'ids', v_ids, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 分類調整（p_key='legal_bases'）、類型調整（p_key='venue_kinds'）（見檔頭）
--   → {"changed","already","kept","deleted","errors":[{"index","kind"}],"log":[…]}
--   分類調整多一個 "verified"：公有市場 → 民有市場、合法夜市或攤販集中區 → 合法性未查證，但場地已經有人查證過
--   （可信度不是待驗證）的數量
--   index 從 1 開始（第幾個調整）；log：每一項的場地、名稱、行政區、原本的值（previous_legal_basis／
--   previous_venue_kind）、要改的值、依據與結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_reclassify(b jsonb, p_key text) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_current text;
  v_verification text;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"changed":0,"already":0,"kept":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  if p_key not in ('legal_bases', 'venue_kinds') then
    raise exception 'vl_apply_reclassify：不認得的鍵 %', p_key;
  end if;
  if p_key = 'legal_bases' then
    v_counts := v_counts || '{"verified":0}'::jsonb;
  end if;
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> p_key, '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_current := null;
    v_verification := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id, ve.version,
           case when p_key = 'legal_bases' then ve.legal_basis::text else ve.venue_kind::text end,
           ve.verification_level::text
      into v_vid, v_version, v_current, v_verification
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_current = (l ->> 'to') then
      v_result := 'already';             -- 已經是新的值（創辦人自己改好了）：不動
    elsif v_current <> (l ->> 'from') then
      v_result := 'kept';                -- 創辦人改成別的：以創辦人的為準，不動
    elsif p_key = 'legal_bases' and v_verification <> 'unverified'
          and (v_current || '>' || (l ->> 'to')) = any (array['public_market>private_market', 'licensed_night_market>unknown', 'vendor_zone>unknown']) then
      -- 只限待驗證的改法（和 admin_reclassify_legal_basis 的 v_unverified_only 相同），場地卻已經有人查證過：
      -- 以查證的為準，不動（RPC 也會擋，PT409）
      v_result := 'verified';
    else
      -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、值也剛查過，照理不會被擋）
      begin
        if p_key = 'legal_bases' then
          perform public.admin_reclassify_legal_basis(v_vid, v_version, l ->> 'to');
        else
          perform public.admin_reclassify_venue_kind(v_vid, v_version, l ->> 'to');
        end if;
        v_result := 'changed';
      exception
        when others then v_kind := '其他';
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      case when p_key = 'legal_bases' then 'previous_legal_basis' else 'previous_venue_kind' end, v_current,
      'from', l ->> 'from', 'to', l ->> 'to',
      'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 行政區指定（見檔頭）→ {"changed","already","kept","deleted","errors":[{"index","kind"}],"log":[…]}
--   index 從 1 開始（第幾個指定）；log：每一項的場地、名稱、from、to、原本的判定方式（previous_district_source）、
--   依據與結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_districts(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_source text;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"changed":0,"already":0,"kept":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'districts', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_source := null;
    -- 現在的區（from）、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id, ve.version, ve.district_source::text
      into v_vid, v_version, v_source
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'from')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where ve.deleted_at is null and ve.status <> 'merged'
          and ve.district_code = (l ->> 'to')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'already';           -- 已經在新的區（創辦人用「改行政區」改好了）：不動
      elsif exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'from')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_source = 'manual' then
      v_result := 'kept';                -- 創辦人自己指定過現在的區：以創辦人的為準，不動
    else
      -- 子交易：RPC 擋下時只記「第幾個」與原因類別（整包本來就會不寫）。這一列剛鎖住、版本號也剛讀，不會有版本衝突，
      -- 所以 PT409 只會是「那一區已經有同名的場地」；PT400 是指定不了那一區（離場地的位置超過 2 公里、代碼不存在）
      begin
        perform public.admin_set_venue_district(v_vid, v_version, l ->> 'to');
        v_result := 'changed';
      exception
        when sqlstate 'PT409' then v_kind := '那一區已經有同名的場地';
        when sqlstate 'PT400' then v_kind := '不能指定那一區';
        when others then v_kind := '其他';
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'from', l ->> 'from', 'to', l ->> 'to',
      'previous_district_source', v_source, 'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 營業時段刪除（見檔頭）→ {"removed","already","deleted","errors":[{"index","kind"}],"log":[…]}
--   index 從 1 開始（第幾個刪除）；log：每一項的場地、時段、名稱、行政區、類型、營業日、時間、原因與結果
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_session_removals(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地與時段（純量變數：找不到時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_sid uuid;
  v_version int;
  v_by_claude boolean;
  v_live int;
  v_rule jsonb;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"removed":0,"already":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'session_removals', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_sid := null;
    v_version := null;
    v_by_claude := null;
    -- 營業日比對前先轉成固定寫法（排序、7 天→每天…），和 App 改時段的重複檢查相同；vl_check_bundle 已確認寫法有效
    v_rule := private.normalize_recurrence(l -> 'recurrence');
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id into v_vid
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name');

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了場地：不動
      else
        v_kind := '找不到場地';
      end if;
    else
      select pg_catalog.count(*) into v_live
      from public.venue_sessions s
      where s.venue_id = v_vid and s.deleted_at is null
        and s.session_type::text = (l ->> 'session_type')
        and private.normalize_recurrence(s.recurrence) = v_rule
        and s.opens_at is not distinct from (l ->> 'opens_at')::time
        and s.closes_at is not distinct from (l ->> 'closes_at')::time;

      if v_live > 1 then
        v_kind := '同樣的時段不只一個';
      elsif v_live = 0 then
        if exists (
          select 1 from public.venue_sessions s
          where s.venue_id = v_vid and s.deleted_at is not null
            and s.session_type::text = (l ->> 'session_type')
            and private.normalize_recurrence(s.recurrence) = v_rule
            and s.opens_at is not distinct from (l ->> 'opens_at')::time
            and s.closes_at is not distinct from (l ->> 'closes_at')::time) then
          v_result := 'already';         -- 已經刪掉了（創辦人刪的，或 App 更正時換掉了）：不動
        else
          v_kind := '找不到這個時段';
        end if;
      else
        select s.id, s.version,
               exists (select 1 from private.import_batches ib
                       where ib.source_id = s.source_id and ib.file_name like 'Claude 寫入：%')
          into v_sid, v_version, v_by_claude
        from public.venue_sessions s
        where s.venue_id = v_vid and s.deleted_at is null
          and s.session_type::text = (l ->> 'session_type')
          and private.normalize_recurrence(s.recurrence) = v_rule
          and s.opens_at is not distinct from (l ->> 'opens_at')::time
          and s.closes_at is not distinct from (l ->> 'closes_at')::time
        for update;
        -- 先看版本號：「仍正確」會把來源換成創辦人的確認，看來源會誤報成「不是 Claude 寫入的」
        if v_version <> 1 then
          v_kind := '創辦人確認或改過這個時段'; -- 「仍正確」、改時段、結束都會讓版本號變大：以創辦人的為準，要人看過
        elsif not v_by_claude then
          v_kind := '不是 Claude 寫入的時段';   -- 創辦人自己建的（表單、App 匯入）：以創辦人的為準，要人看過
        else
          -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、版本號也剛讀，照理不會被擋）
          begin
            perform public.admin_delete_fact('venue_session', v_sid, v_version, l ->> 'reason');
            v_result := 'removed';
          exception
            when others then v_kind := '其他';
          end;
        end if;
      end if;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'session_id', v_sid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'session_type', l ->> 'session_type', 'recurrence', l -> 'recurrence',
      'opens_at', l -> 'opens_at', 'closes_at', l -> 'closes_at',
      'reason', l ->> 'reason', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 地址改正（見檔頭）→ {"changed","already","kept","deleted","errors":[{"index","kind"}],"log":[…]}
--   index 從 1 開始（第幾個地址改正）；log：每一項的場地、名稱、行政區、原本的地址、新的地址、依據與結果
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_addresses(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_vname text;
  v_old text;
  v_org text;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"changed":0,"already":0,"kept":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'addresses', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_vname := null;
    v_old := null;
    v_org := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個。
    -- 地址只有空白的當成沒有（admin_fix_venue_typo 也這樣看）
    select ve.id, ve.version, ve.name, private.trim_ws(ve.address), ve.manager_org
      into v_vid, v_version, v_vname, v_old, v_org
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_old is not null and public.normalize_zh(v_old) = public.normalize_zh(l ->> 'to') then
      v_result := 'already';             -- 已經是新的地址（創辦人自己改好了，或寫法只差臺／台）：不動
    elsif v_old is null or public.normalize_zh(v_old) <> public.normalize_zh(l ->> 'from') then
      -- 地址被改成別的（創辦人改過）：以資料庫的為準。沒有地址：只改錯字不能從沒有改成有（要有來源，請創辦人補）
      v_result := 'kept';
    else
      -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、版本號也剛讀，名稱沒變不會同名衝突）。
      -- 名稱、管理單位照原樣送（RPC 要三個欄位都送；只有地址不一樣）
      begin
        perform public.admin_fix_venue_typo(
          v_vid, v_version,
          pg_catalog.jsonb_build_object('name', v_vname, 'address', l ->> 'to', 'manager_org', v_org));
        v_result := 'changed';
      exception
        when others then v_kind := '其他';
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'previous_address', v_old, 'from', l ->> 'from', 'to', l ->> 'to',
      'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 攤位費方案結束（見檔頭）→ {"ended","removed","already","deleted","errors":[{"index","kind"}],"log":[…]}
--   ended：結束了（有效到昨天，舊的留著當紀錄）；removed：今天才開始、還沒有效過，改成軟刪除；
--   already：已經結束了（或之前的寫入包已經刪掉還沒生效的），不動；deleted：場地刪掉或合併了、不動；
--   index 從 1 開始（第幾個方案）；log：每一項的場地、方案、名稱、行政區、品項範圍、原因、結果與有效到哪一天
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_fee_ends(b jsonb) returns jsonb
language plpgsql as $$
declare
  -- 和 private.normalize_fee_plan、匯入時的重複檢查相同的空白字元：舊資料的方案名稱若帶空白，也算同一個方案
  v_ws constant text := E' \t\n\r\u000b\u000c\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_today constant date := public.taipei_today();
  l jsonb;
  v_i int := 0;
  -- 找到的場地與方案（純量變數：找不到時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_pid uuid;
  v_version int;
  v_level public.verification_level;
  v_by_claude boolean;
  v_live int;
  v_gone text;
  v_res jsonb;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"ended":0,"removed":0,"already":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'fee_ends', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_pid := null;
    v_version := null;
    v_level := null;
    v_by_claude := null;
    v_res := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id into v_vid
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name');

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了場地：不動
      else
        v_kind := '找不到場地';
      end if;
    else
      -- 現行或還沒開始的方案（和匯入時的重複檢查同一個條件：這些還在，新的就匯不進去）
      select pg_catalog.count(*) into v_live
      from public.stall_fee_plans p
      where p.venue_id = v_vid and p.deleted_at is null
        and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
        and pg_catalog.btrim(p.plan_label, v_ws) = (l ->> 'plan_label')
        and p.goods_scope::text = (l ->> 'goods_scope');

      if v_live > 1 then
        v_kind := '同名的方案不只一個';
      elsif v_live = 0 then
        -- 沒有現行的：看最近建立的那一個為什麼不在了。創辦人刪掉的要停下來看（同一包的攤位費檔案會把新版寫進去，
        -- 刪掉的又長回來）；'還沒生效過…' 是 admin_end_fee_plan 自己寫的刪除原因
        v_gone := null;
        select case when p.deleted_at is null or p.deleted_reason = '還沒生效過就換成新的資料（寫入包）'
                    then 'ended' else 'removed_by_founder' end
          into v_gone
        from public.stall_fee_plans p
        where p.venue_id = v_vid
          and pg_catalog.btrim(p.plan_label, v_ws) = (l ->> 'plan_label')
          and p.goods_scope::text = (l ->> 'goods_scope')
        order by p.created_at desc, (p.deleted_reason is distinct from '還沒生效過就換成新的資料（寫入包）') desc
        limit 1;
        if v_gone is null then
          v_kind := '找不到這個方案';
        elsif v_gone = 'ended' then
          v_result := 'already';
        else
          v_kind := '創辦人刪掉了這個方案';
        end if;
      else
        select p.id, p.version, p.verification_level,
               exists (select 1 from private.import_batches ib
                       where ib.source_id = p.source_id and ib.file_name like 'Claude 寫入：%')
          into v_pid, v_version, v_level, v_by_claude
        from public.stall_fee_plans p
        where p.venue_id = v_vid and p.deleted_at is null
          and (pg_catalog.upper_inf(p.valid_during) or pg_catalog.upper(p.valid_during) > v_today)
          and pg_catalog.btrim(p.plan_label, v_ws) = (l ->> 'plan_label')
          and p.goods_scope::text = (l ->> 'goods_scope')
        for update;
        -- 先看可信度與版本號：「仍正確」會把來源換成創辦人的確認，看來源會誤報成「不是 Claude 寫入的」
        if v_version <> 1 or v_level <> 'unverified' then
          v_kind := '創辦人確認或改過這個方案'; -- 以創辦人的為準，要人看過
        elsif not v_by_claude then
          v_kind := '不是 Claude 寫入的方案';   -- 創辦人自己匯入的：以創辦人的為準，要人看過
        else
          -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、版本號也剛讀，照理不會被擋）
          begin
            v_res := public.admin_end_fee_plan(v_pid, v_version);
            v_result := case v_res ->> 'mode' when 'ended' then 'ended' else 'removed' end;
          exception
            when others then v_kind := '其他';
          end;
        end if;
      end if;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'plan_id', v_pid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'plan_label', l ->> 'plan_label', 'goods_scope', l ->> 'goods_scope', 'reason', l ->> 'reason',
      'valid_until', v_res -> 'valid_until', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 別名補充（見檔頭）→ {"changed","already","deleted","added","errors":[{"index","kind"}],"log":[…]}
--   index 從 1 開始（第幾個場地）；added：實際加上的別名總數；log：每一項的場地、名稱、行政區、原本的別名、
--   實際加上的別名、依據與結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_aliases(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_vname text;
  v_old text[];
  v_desc text;
  v_new text[];
  v_add text[];
  v_result text;
  v_kind text;
  v_added int := 0;
  v_counts jsonb := '{"changed":0,"already":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'aliases', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_vname := null;
    v_old := null;
    v_desc := null;
    v_add := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id, ve.version, ve.name, coalesce(ve.aliases, '{}'), ve.description
      into v_vid, v_version, v_vname, v_old, v_desc
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    else
      -- 原本就有的（臺／台、全形半形當成一樣，搜尋也是這樣比）不重複加；順序照寫入包
      v_add := array(
        select a.t
        from pg_catalog.jsonb_array_elements_text(l -> 'add') with ordinality as a(t, o)
        where public.normalize_zh(a.t) <> public.normalize_zh(v_vname)
          and not exists (select 1 from pg_catalog.unnest(v_old) as x where public.normalize_zh(x) = public.normalize_zh(a.t))
        order by a.o);
      if pg_catalog.cardinality(v_add) = 0 then
        v_result := 'already';           -- 全部都有了（創辦人自己加過）：不動
      else
        v_new := private.clean_alias_list(v_old || v_add);
        if pg_catalog.cardinality(v_new) > 20 then
          v_kind := '加完超過 20 個別名';
        else
          -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、版本號也剛讀，照理不會被擋）
          begin
            perform public.admin_update_venue_about(v_vid, v_version, v_new, v_desc);
            v_result := 'changed';
            v_added := v_added + pg_catalog.cardinality(v_add);
          exception
            when others then v_kind := '其他';
          end;
        end if;
      end if;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'previous_aliases', pg_catalog.to_jsonb(v_old), 'added', pg_catalog.to_jsonb(v_add),
      'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('added', v_added, 'errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 簡介更新（見檔頭）→ {"changed","already","kept","deleted","errors":[{"index","kind"}],"log":[…]}
--   index 從 1 開始（第幾個場地）；kept：簡介是別的內容（創辦人寫過），以資料庫的為準；log：每一項的場地、名稱、行政區、
--   原本的簡介、寫入包寫的 from 與 to、出處網址、依據與結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_descriptions(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_aliases text[];
  v_old text;
  v_result text;
  v_kind text;
  v_counts jsonb := '{"changed":0,"already":0,"kept":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'descriptions', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_aliases := null;
    v_old := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個。
    -- 舊資料的簡介頭尾可能有空白（或只有空白）：整理過再比，和 admin_update_venue_about 相同
    select ve.id, ve.version, coalesce(ve.aliases, '{}'), private.trim_ws(ve.description)
      into v_vid, v_version, v_aliases, v_old
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_old is not distinct from (l ->> 'to') then
      v_result := 'already';             -- 已經是新的簡介：不動
    elsif v_old is distinct from (l ->> 'from') then
      v_result := 'kept';                -- 別的內容（創辦人寫過或改過）：以資料庫的為準
    else
      -- 子交易：RPC 擋下時只記「第幾個」（整包本來就會不寫；這一列剛鎖住、版本號也剛讀，照理不會被擋）
      begin
        perform public.admin_update_venue_about(v_vid, v_version, v_aliases, l ->> 'to');
        v_result := 'changed';
      exception
        when others then v_kind := '其他';
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'previous_description', v_old, 'from', l ->> 'from', 'to', l ->> 'to',
      'url', l ->> 'url', 'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 攤位清單（見檔頭）→ {"created","replaced","unchanged","deleted","errors":[{"group","index","kind"}],"log":[…]}
--   group：第幾組（從 1 開始）；index：那一組的第幾個場地（整組的問題，例如來源不對，是 null）；
--   kind：原因類別（RPC 的錯誤訊息含營業項目原文，只把類別印到公開紀錄）；
--   log：每一組的來源、種類、資料日期、來源代碼，與每個場地的名稱、行政區、結果
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_stall_lists(b jsonb) returns jsonb
language plpgsql as $$
declare
  g jsonb;
  l jsonb;
  v_gi int := 0;
  v_vi int;
  v_k int;
  v_vid uuid;
  v_result text;
  -- 這一組找到的場地：v_lists 是交給 admin_put_stall_lists 的清單，v_map[第幾筆清單]＝那一組的第幾個場地
  v_lists jsonb;
  v_map int[];
  v_vlog jsonb;
  v_res jsonb;
  v_msg text;
  v_state text;
  v_pos int;
  v_kind text;
  v_counts jsonb := '{"created":0,"replaced":0,"unchanged":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for g in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'stall_lists', '[]'::jsonb)) as e loop
    v_gi := v_gi + 1;
    v_vi := 0;
    v_lists := '[]'::jsonb;
    v_map := '{}';
    v_vlog := '[]'::jsonb;
    v_res := null;
    for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
      v_vi := v_vi + 1;
      v_vid := null;
      v_result := null;
      -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
      select ve.id into v_vid
      from public.venues ve
      where ve.deleted_at is null and ve.status <> 'merged'
        and ve.district_code = (l ->> 'district_code')
        and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name');
      if v_vid is not null then
        v_lists := v_lists || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'venue_id', v_vid, 'kind', g -> 'kind', 'is_complete', g -> 'is_complete', 'as_of', g -> 'as_of',
          'total_stalls', l -> 'total_stalls', 'vacant_stalls', l -> 'vacant_stalls', 'items', l -> 'items'));
        v_map := v_map || v_vi;
      elsif exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
        v_counts := v_counts || pg_catalog.jsonb_build_object('deleted', (v_counts ->> 'deleted')::int + 1);
      else
        v_result := '找不到場地';
        v_errors := v_errors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('group', v_gi, 'index', v_vi, 'kind', v_result));
      end if;
      -- 結果晚點再填（找到的場地要等 RPC 回來）；v_vlog 的第 v_vi - 1 項＝這個場地
      v_vlog := v_vlog || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'index', v_vi, 'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
        'result', v_result));
    end loop;

    if pg_catalog.jsonb_array_length(v_lists) > 0 then
      -- 子交易：RPC 擋下時只記類別與第幾個場地（整包本來就會不寫）
      begin
        v_res := public.admin_put_stall_lists(g -> 'source', v_lists);
      exception
        when others then
          get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
          -- 訊息開頭「第 n 筆清單」的 n 是交給 RPC 的第幾筆（只含找到的場地），換回那一組的第幾個場地
          v_pos := pg_catalog.substring(v_msg, '^第 ([0-9]+) 筆清單')::int;
          -- 順序有關係：種類的訊息裡有「營業項目」，逐攤清單加總的訊息也有「營業項目」
          v_kind := case
            when v_state = 'PT404' then '找不到場地'
            when v_state = 'PT403' then '權限不足'
            when v_state <> 'PT400' then '其他'
            when v_msg ~ '種類|涵蓋整個場地' then '清單種類不對'
            when v_msg ~ '資料日期' then '資料日期不對'
            when v_msg ~ '個營業項目|營業項目重複|營業項目要|沒有營業項目' then '營業項目不對'
            when v_msg ~ '攤數' then '攤數不對'
            when v_msg ~ '來源|資料名稱|發布|網址' then '資料來源不對'
            when v_msg ~ '出現兩次' then '同一個場地出現兩次'
            else '其他' end;
          v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'group', v_gi, 'index', case when v_pos between 1 and pg_catalog.cardinality(v_map) then v_map[v_pos] end,
            'kind', v_kind));
      end;
    end if;

    if v_res is not null then
      v_counts := v_counts || pg_catalog.jsonb_build_object(
        'created', (v_counts ->> 'created')::int + (v_res ->> 'created')::int,
        'replaced', (v_counts ->> 'replaced')::int + (v_res ->> 'replaced')::int,
        'unchanged', (v_counts ->> 'unchanged')::int + (v_res ->> 'unchanged')::int);
      -- RPC 回傳的 lists 順序同 v_lists：第 k 筆是那一組的第 v_map[k] 個場地
      for v_k in 1 .. pg_catalog.jsonb_array_length(v_res -> 'lists') loop
        v_vlog := pg_catalog.jsonb_set(v_vlog, array[(v_map[v_k] - 1)::text, 'result'],
                                       v_res -> 'lists' -> (v_k - 1) -> 'action');
        v_vlog := pg_catalog.jsonb_set(v_vlog, array[(v_map[v_k] - 1)::text, 'list_id'],
                                       v_res -> 'lists' -> (v_k - 1) -> 'list_id');
      end loop;
    end if;

    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'group', v_gi, 'source', g -> 'source', 'kind', g ->> 'kind', 'is_complete', g -> 'is_complete',
      'as_of', g ->> 'as_of', 'source_id', v_res -> 'source_id', 'venues', v_vlog));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 招商（見檔頭）→ {"created","replaced","unchanged","deleted","errors":[{"group","index","kind"}],"log":[…]}
--   replaced：把舊公告寫的那一筆換成新內容（場地有寫 replaces 的）；
--   group：第幾組（一份公告，從 1 開始）；index：那一組的第幾個場地（整組的問題，例如來源不對，是 null）；
--   kind：原因類別（RPC 的錯誤訊息含招商內容的原文，只把類別印到公開紀錄）；
--   log：每一組的來源、來源代碼，與每個場地的名稱、行政區、結果、招商代碼
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄；招商內容本身由 recruitments 的稽核 trigger 記下）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_recruitments(b jsonb) returns jsonb
language plpgsql as $$
declare
  g jsonb;
  l jsonb;
  v_gi int := 0;
  v_vi int;
  v_k int;
  v_vid uuid;
  v_result text;
  -- 要換掉的那一筆招商（場地有寫 replaces 的）
  v_olds int;
  v_old_id uuid;
  v_old_version int;
  v_old_level public.verification_level;
  -- 這一組找到的場地：v_items 是交給 admin_put_recruitments 的招商，v_map[第幾筆招商]＝那一組的第幾個場地
  v_items jsonb;
  v_map int[];
  v_vlog jsonb;
  v_res jsonb;
  v_msg text;
  v_state text;
  v_pos int;
  v_kind text;
  v_counts jsonb := '{"created":0,"replaced":0,"unchanged":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for g in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'recruitments', '[]'::jsonb)) as e loop
    v_gi := v_gi + 1;
    v_vi := 0;
    v_items := '[]'::jsonb;
    v_map := '{}';
    v_vlog := '[]'::jsonb;
    v_res := null;
    for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
      v_vi := v_vi + 1;
      v_vid := null;
      v_result := null;
      v_old_id := null;
      -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
      select ve.id into v_vid
      from public.venues ve
      where ve.deleted_at is null and ve.status <> 'merged'
        and ve.district_code = (l ->> 'district_code')
        and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name');
      -- 要換掉舊的：用「這個場地＋那份公告的網址」找沒刪除的那一筆。找不到就停下來（不改成新增）：
      -- 創辦人刪掉的不該又長回來；網址寫錯的話，舊的那筆會留著、又多一筆新的
      if v_vid is not null and l ? 'replaces' then
        select pg_catalog.count(*) into v_olds
        from public.recruitments r join public.data_sources s on s.id = r.source_id
        where r.venue_id = v_vid and r.deleted_at is null and s.url = (l ->> 'replaces');
        if v_olds = 1 then
          select r.id, r.version, r.verification_level into v_old_id, v_old_version, v_old_level
          from public.recruitments r join public.data_sources s on s.id = r.source_id
          where r.venue_id = v_vid and r.deleted_at is null and s.url = (l ->> 'replaces')
          for update of r;
          if v_old_level <> 'unverified' then
            v_result := '創辦人確認或改過這筆招商';  -- 以創辦人的為準，要人看過
          end if;
        else
          v_result := case when v_olds = 0 then '找不到要換的招商' else '要換的招商不只一筆' end;
        end if;
      end if;
      if v_result is not null then
        v_errors := v_errors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('group', v_gi, 'index', v_vi, 'kind', v_result));
      elsif v_vid is not null then
        v_items := v_items || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('venue_id', v_vid, 'recruitment', l -> 'recruitment')
          || case when v_old_id is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object(
                    'replaces', pg_catalog.jsonb_build_object('id', v_old_id, 'version', v_old_version)) end);
        v_map := v_map || v_vi;
      elsif exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
        v_counts := v_counts || pg_catalog.jsonb_build_object('deleted', (v_counts ->> 'deleted')::int + 1);
      else
        v_result := '找不到場地';
        v_errors := v_errors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('group', v_gi, 'index', v_vi, 'kind', v_result));
      end if;
      -- 結果晚點再填（找到的場地要等 RPC 回來）；v_vlog 的第 v_vi - 1 項＝這個場地
      v_vlog := v_vlog || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'index', v_vi, 'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
        'result', v_result)
        || case when l ? 'replaces' then pg_catalog.jsonb_build_object('replaces', l ->> 'replaces') else '{}'::jsonb end);
    end loop;

    if pg_catalog.jsonb_array_length(v_items) > 0 then
      -- 子交易：RPC 擋下時只記類別與第幾個場地（整包本來就會不寫）
      begin
        v_res := public.admin_put_recruitments(g -> 'source', v_items);
      exception
        when others then
          get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
          -- 訊息開頭「第 n 筆招商」的 n 是交給 RPC 的第幾筆（只含找到的場地），換回那一組的第幾個場地；
          -- 沒有這個開頭的是整組的問題（資料來源）
          v_pos := pg_catalog.substring(v_msg, '^第 ([0-9]+) 筆招商')::int;
          -- 順序有關係：「請選招商狀態（招商中、…）」「常態招商沒有截止日；…請選「招商中」」都有「招商中」，
          -- 「「招商中」要寫報名結束日或截止時間」有日期的字，所以狀態要先判斷
          v_kind := case
            when v_state = 'PT404' then '找不到場地'
            when v_state = 'PT403' then '權限不足'
            -- 換掉舊的：版本號、可信度剛剛才讀過，會走到這裡的只有「別筆已經一樣」
            when v_state = 'PT409' and v_msg ~ '另一筆內容一樣' then '已經有另一筆一樣的招商'
            when v_state <> 'PT400' then '其他'
            when v_pos is null then case when v_msg ~ '來源|公告名稱|發布|網址' then '資料來源不對' else '欄位不對' end
            when v_msg ~ '請選招商狀態|常態招商沒有截止日' then '狀態不對'
            when v_msg ~ '「招商中」要寫' then '招商中沒有結束日'
            when v_msg ~ '報名網址' then '報名網址不對'
            when v_msg ~ '報名方式|甄選方式' then '報名或甄選方式不對'
            when v_msg ~ '名額' then '名額不對'
            when v_msg ~ '應備文件' then '應備文件不對'
            when v_msg ~ '品項限制|食安要求|聯絡說明|必須是文字' then '文字欄位不對'
            when v_msg ~ '報名開始日|報名結束日|截止時間|結果公告' then '日期不對'
            when v_msg ~ '出現兩次' then '同一個場地出現兩次'
            else '欄位不對' end;
          v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'group', v_gi, 'index', case when v_pos between 1 and pg_catalog.cardinality(v_map) then v_map[v_pos] end,
            'kind', v_kind));
      end;
    end if;

    if v_res is not null then
      v_counts := v_counts || pg_catalog.jsonb_build_object(
        'created', (v_counts ->> 'created')::int + (v_res ->> 'created')::int,
        'replaced', (v_counts ->> 'replaced')::int + (v_res ->> 'replaced')::int,
        'unchanged', (v_counts ->> 'unchanged')::int + (v_res ->> 'unchanged')::int);
      -- RPC 回傳的 items 順序同 v_items：第 k 筆是那一組的第 v_map[k] 個場地
      for v_k in 1 .. pg_catalog.jsonb_array_length(v_res -> 'items') loop
        v_vlog := pg_catalog.jsonb_set(v_vlog, array[(v_map[v_k] - 1)::text, 'result'],
                                       v_res -> 'items' -> (v_k - 1) -> 'action');
        v_vlog := pg_catalog.jsonb_set(v_vlog, array[(v_map[v_k] - 1)::text, 'recruitment_id'],
                                       v_res -> 'items' -> (v_k - 1) -> 'recruitment_id');
      end loop;
    end if;

    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'group', v_gi, 'source', g -> 'source', 'source_id', v_res -> 'source_id', 'venues', v_vlog));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 休市（見檔頭）→ {"created","venues","unchanged","overlapping","past","deleted",
--                  "overlaps":[{"group","index","periods":[第幾段,…]}],"errors":[{"group","index","period","kind"}],"log":[…]}
--   created：新增幾段（場地 × 段）；venues：其中有幾個場地；unchanged：場地已經有同一段；overlapping：和場地現有的休市
--   重疊、日期不一樣，不寫；past：寫入時已經過了，不寫（這四個都是場地 × 段）；deleted：刪掉或合併了、不動的場地數；
--   overlaps：重疊的是第幾組第幾個場地的第幾段（位置印到公開紀錄，要人看過；名稱不印）；
--   errors：index＝那一組的第幾個場地，period＝第幾段；兩個都是 null 的是整組的問題（資料來源）；
--   kind：原因類別（RPC 的錯誤訊息可能含寫入包的原文，只把類別印到公開紀錄）；
--   log：每一組的來源、來源代碼，與每個場地的名稱、行政區、結果
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄；每一段休市本身由 venue_closures 的稽核 trigger 記下）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_closures(b jsonb) returns jsonb
language plpgsql as $$
declare
  g jsonb;
  l jsonb;
  v_gi int := 0;
  v_vi int;
  v_k int;
  v_vid uuid;
  v_result text;
  -- 這一組找到的場地：v_ids 交給 admin_put_closures，v_map[第幾個]＝那一組的第幾個場地
  v_ids uuid[];
  v_map int[];
  v_vlog jsonb;
  v_res jsonb;
  v_item jsonb;
  v_msg text;
  v_state text;
  v_pos int;
  v_period int;
  v_kind text;
  v_created int := 0;
  v_unchanged int := 0;
  v_overlapping int := 0;
  v_past int := 0;
  v_deleted int := 0;
  v_overlaps jsonb := '[]'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
  -- 真的有新增的場地（同一個場地可以在好幾組，只算一個）
  v_written uuid[] := '{}';
begin
  for g in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'closures', '[]'::jsonb)) as e loop
    v_gi := v_gi + 1;
    v_vi := 0;
    v_ids := '{}';
    v_map := '{}';
    v_vlog := '[]'::jsonb;
    v_res := null;
    for l in select e from pg_catalog.jsonb_array_elements(g -> 'venues') as e loop
      v_vi := v_vi + 1;
      v_vid := null;
      v_result := null;
      -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
      select ve.id into v_vid
      from public.venues ve
      where ve.deleted_at is null and ve.status <> 'merged'
        and ve.district_code = (l ->> 'district_code')
        and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name');
      if v_vid is not null then
        v_ids := v_ids || v_vid;
        v_map := v_map || v_vi;
      elsif exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
        v_deleted := v_deleted + 1;
      else
        v_result := '找不到場地';
        v_errors := v_errors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('group', v_gi, 'index', v_vi, 'period', null, 'kind', v_result));
      end if;
      -- 找到的場地，結果晚點再填（要等 RPC 回來）；v_vlog 的第 v_vi - 1 項＝這個場地
      v_vlog := v_vlog || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'index', v_vi, 'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
        'result', v_result));
    end loop;

    if pg_catalog.cardinality(v_ids) > 0 then
      -- 子交易：RPC 擋下時只記類別與第幾段（整包本來就會不寫）
      begin
        v_res := public.admin_put_closures(g -> 'source', v_ids, g -> 'periods');
      exception
        when others then
          get stacked diagnostics v_msg = message_text, v_state = returned_sqlstate;
          -- 訊息開頭「第 n 段休市」的 n 就是寫入包的第幾段；「第 n 個場地找不到」的 n 是交給 RPC 的第幾個場地（只含找到的），
          -- 換回那一組的第幾個；都沒有的是整組的問題（資料來源）。後面的字可能是寫入包的原文，所以只比開頭
          v_period := pg_catalog.substring(v_msg, '^第 ([0-9]+) 段休市')::int;
          v_pos := pg_catalog.substring(v_msg, '^第 ([0-9]+) 個場地')::int;
          v_kind := case
            when v_state = 'PT404' then '找不到場地'
            when v_state = 'PT403' then '權限不足'
            when v_state <> 'PT400' then '其他'
            when v_period is null then
              case when v_msg ~ '來源|公告名稱|發布|網址' then '資料來源不對' else '欄位不對' end
            when v_msg ~ '^第 [0-9]+ 段休市的日期和第 [0-9]+ 段重疊' then '兩段日期重疊'
            when v_msg ~ '^第 [0-9]+ 段休市(要寫|的)原因' then '原因不對'
            when v_msg ~ '^第 [0-9]+ 段休市的公開說明' then '公開說明不對'
            when v_msg ~ '^第 [0-9]+ 段休市(要是物件|不收這些欄位)' then '欄位不對'
            else '日期不對' end;
          v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'group', v_gi, 'index', case when v_pos between 1 and pg_catalog.cardinality(v_map) then v_map[v_pos] end,
            'period', v_period, 'kind', v_kind));
      end;
    end if;

    if v_res is not null then
      v_created := v_created + (v_res ->> 'created')::int;
      v_unchanged := v_unchanged + (v_res ->> 'unchanged')::int;
      v_overlapping := v_overlapping + (v_res ->> 'overlapping')::int;
      -- RPC 回的 past 是「幾段已經過了」，每個場地都沒寫：換成和其他數字一樣的「場地 × 段」
      v_past := v_past + (v_res ->> 'past')::int * pg_catalog.cardinality(v_ids);
      -- RPC 回傳的 items 順序同 v_ids：第 k 個是那一組的第 v_map[k] 個場地
      for v_k in 1 .. pg_catalog.jsonb_array_length(v_res -> 'items') loop
        v_item := v_res -> 'items' -> (v_k - 1);
        v_vlog := pg_catalog.jsonb_set(v_vlog, array[(v_map[v_k] - 1)::text, 'result'], v_item - 'venue_id');
        if (v_item ->> 'created')::int > 0 and v_ids[v_k] <> all (v_written) then
          v_written := v_written || v_ids[v_k];
        end if;
        if pg_catalog.jsonb_array_length(v_item -> 'overlaps') > 0 then
          v_overlaps := v_overlaps || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'group', v_gi, 'index', v_map[v_k], 'periods', v_item -> 'overlaps'));
        end if;
      end loop;
    end if;

    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'group', v_gi, 'source', g -> 'source', 'source_id', v_res -> 'source_id', 'venues', v_vlog));
  end loop;

  return pg_catalog.jsonb_build_object(
    'created', v_created, 'venues', pg_catalog.cardinality(v_written), 'unchanged', v_unchanged,
    'overlapping', v_overlapping, 'past', v_past,
    'deleted', v_deleted, 'overlaps', v_overlaps, 'errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 歇業註記（見檔頭）→ {"closed","paused","resumed","already","confirmed","draft","deleted","errors":[{"index","kind"}],"log":[…]}
--   closed：標成已歇業；paused：標成暫停營業；resumed：恢復營業；already：本來就是這個狀態；confirmed：有人查證過、不動；
--   draft：還是草稿、不動；deleted：刪掉或合併了、不動；index 從 1 開始（第幾個歇業註記）；
--   log：每一項的場地、名稱、行政區、要改成的狀態、原本的狀態與資料來源、新的資料來源、依據與結果
--   （只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_closed(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_status public.venue_status;
  v_level public.verification_level;
  v_old_source uuid;
  -- 要改成哪個狀態（沒寫 to＝已歇業；值已經由 vl_check_bundle 檢查過）
  v_to text;
  v_res jsonb;
  v_result text;
  v_kind text;
  v_state text;
  v_counts jsonb := '{"closed":0,"paused":0,"resumed":0,"already":0,"confirmed":0,"draft":0,"deleted":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'closed_venues', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_to := coalesce(l ->> 'to', 'permanently_closed');
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_status := null;
    v_level := null;
    v_old_source := null;
    v_res := null;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個
    select ve.id, ve.version, ve.status, ve.verification_level, ve.source_id
      into v_vid, v_version, v_status, v_level, v_old_source
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_status::text = v_to then
      v_result := 'already';             -- 已經是這個狀態（創辦人在 App 標的，連來源也留著）：不動
    elsif v_status = 'draft' then
      v_result := 'draft';               -- 還沒公開，沒有人看得到：不動
    elsif v_level <> 'unverified' then
      v_result := 'confirmed';           -- 有人打電話或到現場確認過現在的狀態：以查證的為準
    else
      -- 子交易：RPC 擋下時只記「第幾個」與類別（這一列剛鎖住、狀態與可信度剛看過，會擋的只剩來源）
      begin
        if v_to = 'permanently_closed' then
          v_res := public.admin_mark_venue_closed(v_vid, v_version, l -> 'source');
          v_result := 'closed';
        else
          v_res := public.admin_mark_venue_paused(v_vid, v_version, v_to = 'temporarily_closed', l -> 'source');
          v_result := case when v_to = 'temporarily_closed' then 'paused' else 'resumed' end;
        end if;
      exception
        when others then
          get stacked diagnostics v_state = returned_sqlstate;
          v_kind := case when v_state = 'PT400' then '資料來源不對' else '其他' end;
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code', 'to', v_to,
      'previous_status', v_status, 'previous_source_id', v_old_source,
      'source', l -> 'source', 'source_id', v_res -> 'source_id',
      'basis', l ->> 'basis', 'result', coalesce(v_result, v_kind)));
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 管理單位與電話（見檔頭）→ {"filled","already","kept","deleted","phones","corrected","errors":[{"index","kind"}],"log":[…]}
--   filled：補了幾個場地（管理單位、電話至少補了一欄）；phones：其中補了電話的有幾個；corrected：之前寫入包寫錯的電話改正了
--   幾個（那一項有寫 from_phone）；already：要補的、正確的都已經有了、不動；
--   kept：有人查證過、已歇業、已經有不同的管理單位或電話（改正的：現在的電話不是寫錯的那一支，或不是寫入包寫的）、不動；
--   deleted：刪掉或合併了、不動；index 從 1 開始（第幾個）；log：每一項的場地、名稱、行政區、原本的與要補的管理單位與電話、
--   補了哪幾欄、寫錯的那一支、出處、依據、結果（只寫進稽核紀錄，不印到公開的 Actions 紀錄）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_contacts(b jsonb) returns jsonb
language plpgsql as $$
declare
  l jsonb;
  v_i int := 0;
  -- 找到的場地（純量變數：找不到場地時稽核紀錄也要寫得出 null）
  v_vid uuid;
  v_version int;
  v_status public.venue_status;
  v_level public.verification_level;
  v_org text;
  v_phone text;
  v_new_phone text;
  v_problem text;
  v_res jsonb;
  v_result text;
  v_kind text;
  v_state text;
  v_by_bundle boolean;
  v_counts jsonb := '{"filled":0,"already":0,"kept":0,"deleted":0,"phones":0,"corrected":0}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_log jsonb := '[]'::jsonb;
begin
  for l in select e from pg_catalog.jsonb_array_elements(coalesce(b -> 'contacts', '[]'::jsonb)) as e loop
    v_i := v_i + 1;
    v_result := null;
    v_kind := null;
    v_vid := null;
    v_version := null;
    v_status := null;
    v_level := null;
    v_org := null;
    v_phone := null;
    v_res := null;
    -- 統一寫法再比（資料庫存的就是統一寫法）；看不懂的留給 RPC 擋下
    select p.phone, p.problem into v_new_phone, v_problem from private.parse_contact_phone(l ->> 'contact_phone') as p;
    -- 同一區、同名（臺／台互通）：venues_district_name_uidx 保證沒刪除、沒合併的最多一個。只有空白的當成沒有（RPC 也這樣看）
    select ve.id, ve.version, ve.status, ve.verification_level, private.trim_ws(ve.manager_org), private.trim_ws(ve.contact_phone)
      into v_vid, v_version, v_status, v_level, v_org, v_phone
    from public.venues ve
    where ve.deleted_at is null and ve.status <> 'merged'
      and ve.district_code = (l ->> 'district_code')
      and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')
    for update;

    if v_vid is null then
      if exists (
        select 1 from public.venues ve
        where (ve.deleted_at is not null or ve.status = 'merged')
          and ve.district_code = (l ->> 'district_code')
          and public.normalize_zh(ve.name) = public.normalize_zh(l ->> 'name')) then
        v_result := 'deleted';           -- 創辦人刪掉或合併了：不動
      else
        v_kind := '找不到場地';
      end if;
    elsif v_problem is null
          and public.normalize_zh(v_org) = public.normalize_zh(l ->> 'manager_org')
          and (v_new_phone is null or v_phone = v_new_phone) then
      v_result := 'already';             -- 要補的都已經有了（創辦人自己填好了也算）：不動
    elsif l ? 'from_phone' then
      -- 改正之前寫錯的：最後一次改這個場地電話的，是不是寫入包。寫入包的整包是一個交易，它改的欄位和 data_sync 那一列的時間
      -- （交易開始的時間）相同；創辦人在 App 改的是另一個交易，對不到
      select exists (
        select 1
        from (select a.at from private.audit_log a
              where a.table_name = 'venues' and a.row_id = v_vid and a.diff ? 'contact_phone'
              order by a.id desc limit 1) as last_change
          join private.audit_log s on s.table_name = 'data_sync' and s.at = last_change.at)
        into v_by_bundle;
      if v_status = 'permanently_closed' or v_level <> 'unverified'
         or v_phone is distinct from (l ->> 'from_phone')
         or v_org is null or public.normalize_zh(v_org) <> public.normalize_zh(l ->> 'manager_org')
         or not v_by_bundle then
        v_result := 'kept';              -- 有人查證過、已歇業、創辦人改過或自己填的、管理單位不一樣：以資料庫的為準
      else
        begin
          v_res := public.admin_correct_venue_phone(v_vid, v_version, l ->> 'from_phone', l ->> 'contact_phone');
          v_result := 'corrected';
        exception
          when others then
            get stacked diagnostics v_state = returned_sqlstate;
            v_kind := case when v_state = 'PT400' then '管理單位或電話不對' else '其他' end;
        end;
      end if;
    elsif v_status = 'permanently_closed' or v_level <> 'unverified'
          or (v_org is not null and public.normalize_zh(v_org) <> public.normalize_zh(l ->> 'manager_org'))
          or (v_problem is null and v_phone is not null and v_new_phone is not null and v_phone <> v_new_phone) then
      v_result := 'kept';                -- 有人查證過、已歇業、已經有不同的管理單位或電話：以資料庫的為準
    else
      -- 子交易：RPC 擋下時只記「第幾個」與類別（這一列剛鎖住、狀態與可信度剛看過，會擋的只剩內容）
      begin
        v_res := public.admin_fill_venue_contact(v_vid, v_version,
          pg_catalog.jsonb_build_object('manager_org', l -> 'manager_org', 'contact_phone', l -> 'contact_phone'));
        v_result := 'filled';
        if v_res -> 'filled' ? 'contact_phone' then
          v_counts := v_counts || pg_catalog.jsonb_build_object('phones', (v_counts ->> 'phones')::int + 1);
        end if;
      exception
        when others then
          get stacked diagnostics v_state = returned_sqlstate;
          v_kind := case when v_state = 'PT400' then '管理單位或電話不對' else '其他' end;
      end;
    end if;

    if v_kind is not null then
      v_errors := v_errors || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('index', v_i, 'kind', v_kind));
    else
      v_counts := v_counts || pg_catalog.jsonb_build_object(v_result, (v_counts ->> v_result)::int + 1);
    end if;
    v_log := v_log || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'venue_id', v_vid, 'name', l ->> 'name', 'district_code', l ->> 'district_code',
      'previous_manager_org', v_org, 'previous_contact_phone', v_phone,
      'manager_org', l ->> 'manager_org', 'contact_phone', l ->> 'contact_phone',
      'filled', v_res -> 'filled', 'url', l ->> 'url', 'basis', l ->> 'basis',
      'result', coalesce(v_result, v_kind))
      || case when l ? 'from_phone' then pg_catalog.jsonb_build_object('from_phone', l ->> 'from_phone') else '{}'::jsonb end);
  end loop;

  return v_counts || pg_catalog.jsonb_build_object('errors', v_errors, 'log', v_log);
end
$$;

-- ---------------------------------------------------------------------
-- 發佈這包新建的場地與確認了位置的場地（p_extra）
--   → {"published","failed","failed_kinds":{代碼:數量},"kept_estimated"}
-- ---------------------------------------------------------------------
create function pg_temp.vl_publish(p_batches uuid[], p_extra uuid[]) returns jsonb
language plpgsql as $$
declare
  v_items jsonb;
  v_estimated int;
  v_n int;
  v_i int := 0;
  v_res jsonb;
  v_ok int := 0;
  v_failed int := 0;
  v_kinds jsonb := '{}'::jsonb;
  v_code text;
begin
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', ve.id, 'version', ve.version) order by ve.id)
                    filter (where not private.is_estimated_location(ve.needs_review, ve.location_method)), '[]'::jsonb),
         pg_catalog.count(*) filter (where private.is_estimated_location(ve.needs_review, ve.location_method))
    into v_items, v_estimated
  from public.venues ve
  where ve.deleted_at is null
    and ve.status = 'draft'
    and (ve.id = any (p_extra)
         or ve.id in (
           select ir.match_venue_id
           from private.import_rows ir
           join private.import_batches ib on ib.id = ir.batch_id
           where ir.batch_id = any (p_batches) and ib.entity_type = 'venues'
             and ir.applied_at is not null and ir.error is null and coalesce(ir.action, 'insert') = 'insert'));

  v_n := pg_catalog.jsonb_array_length(v_items);
  while v_i < v_n loop
    v_res := public.admin_publish_venues(
      (select pg_catalog.jsonb_agg(e order by o)
         from pg_catalog.jsonb_array_elements(v_items) with ordinality as t(e, o)
        where o > v_i and o <= v_i + 50));
    v_ok := v_ok + (v_res ->> 'published')::int;
    v_failed := v_failed + (v_res ->> 'failed')::int;
    for v_code in
      select x ->> 'code' from pg_catalog.jsonb_array_elements(v_res -> 'results') as x
      where (x ->> 'ok')::boolean is not true
    loop
      v_kinds := v_kinds || pg_catalog.jsonb_build_object(
        coalesce(v_code, '?'), coalesce((v_kinds ->> coalesce(v_code, '?'))::int, 0) + 1);
    end loop;
    v_i := v_i + 50;
  end loop;

  return pg_catalog.jsonb_build_object(
    'published', v_ok, 'failed', v_failed, 'failed_kinds', v_kinds,
    'kept_estimated', v_estimated);
end
$$;

-- ---------------------------------------------------------------------
-- 一包 → {"id","ok","status":"written"|"already","replace":{…},"session_removals":{…}?,"fee_ends":{…}?,"files":[…],"locations":{…}?,
--          "legal_bases":{…}?,"venue_kinds":{…}?,"addresses":{…}?,"aliases":{…}?,"descriptions":{…}?,"contacts":{…}?,
--          "stall_lists":{…}?,"recruitments":{…}?,"closures":{…}?,"closed_venues":{…}?,"districts":{…}?,"publish":{…}}
--   不 ok 的時候多 "reason"：invalid（結構不對，"detail" 是白話說明）／row_errors（有列、位置確認、分類調整、
--   類型調整、地址改正、行政區指定、營業時段刪除、攤位費方案結束、別名補充、簡介更新、管理單位與電話、攤位清單、招商、
--   休市或歇業註記失敗）
--   session_removals、fee_ends、locations、legal_bases、venue_kinds、addresses、aliases、descriptions、contacts、stall_lists、
--   recruitments、closures、closed_venues、districts 只在寫入包有那一段時出現（舊的寫入包輸出不變）
-- ---------------------------------------------------------------------
create function pg_temp.vl_apply_bundle(b jsonb) returns jsonb
language plpgsql as $$
declare
  v_problem text := pg_temp.vl_check_bundle(b);
  v_id text;
  v_replace jsonb;
  f jsonb;
  v_fr jsonb;
  v_files jsonb := '[]'::jsonb;
  v_batches uuid[] := '{}';
  v_failed boolean := false;
  v_loc jsonb := null;
  v_loc_ids uuid[] := '{}';
  v_legal jsonb := null;
  v_vkinds jsonb := null;
  v_districts jsonb := null;
  v_removals jsonb := null;
  v_fee_ends jsonb := null;
  v_addresses jsonb := null;
  v_aliases jsonb := null;
  v_descriptions jsonb := null;
  v_contacts jsonb := null;
  v_stall jsonb := null;
  v_recruit jsonb := null;
  v_closures jsonb := null;
  v_closed jsonb := null;
  v_publish jsonb := null;
begin
  if v_problem is not null then
    return pg_catalog.jsonb_build_object('ok', false, 'reason', 'invalid', 'detail', v_problem);
  end if;
  v_id := b ->> 'id';
  if exists (select 1 from private.audit_log a where a.table_name = 'data_sync' and a.diff ->> 'bundle' = v_id) then
    return pg_catalog.jsonb_build_object('id', v_id, 'ok', true, 'status', 'already');
  end if;

  v_replace := pg_temp.vl_replace_drafts(b);

  -- 營業時段刪除在檔案之前：建錯的時段先刪掉，正確的時段再由同一包的營業時段檔案寫入
  -- （有錯也照跑後面的，一次回報所有問題）
  if b ? 'session_removals' then
    v_removals := pg_temp.vl_apply_session_removals(b);
    if pg_catalog.jsonb_array_length(v_removals -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 攤位費方案結束也在檔案之前：同名的現行方案還在，同一包的新方案會被當成重複而略過
  if b ? 'fee_ends' then
    v_fee_ends := pg_temp.vl_apply_fee_ends(b);
    if pg_catalog.jsonb_array_length(v_fee_ends -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;

  for f in select e from pg_catalog.jsonb_array_elements(b -> 'files') as e loop
    v_fr := pg_temp.vl_import_file(f);
    if v_fr ->> 'batch_id' is not null and v_fr ->> 'entity_type' = 'venues' then
      v_batches := v_batches || (v_fr ->> 'batch_id')::uuid;
    end if;
    v_files := v_files || pg_catalog.jsonb_build_array(v_fr - 'batch_id');
    if pg_catalog.jsonb_array_length(v_fr -> 'errors') > 0 then
      v_failed := true;
    end if;
  end loop;
  -- 位置確認在檔案之後：同一包新建的場地也能確認（檔案有錯也照跑，一次回報所有問題）
  if b ? 'locations' then
    v_loc := pg_temp.vl_apply_locations(b);
    v_loc_ids := array(select x::uuid from pg_catalog.jsonb_array_elements_text(v_loc -> 'ids') as x);
    if pg_catalog.jsonb_array_length(v_loc -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 分類調整、類型調整在位置確認之後（同一包新建的場地也找得到；有錯也照跑，一次回報所有問題）
  if b ? 'legal_bases' then
    v_legal := pg_temp.vl_apply_reclassify(b, 'legal_bases');
    if pg_catalog.jsonb_array_length(v_legal -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  if b ? 'venue_kinds' then
    v_vkinds := pg_temp.vl_apply_reclassify(b, 'venue_kinds');
    if pg_catalog.jsonb_array_length(v_vkinds -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 地址改正在位置確認之後（搬到別區的場地，同一包的位置確認先把區改好，這裡用新的區找）、行政區指定之前
  -- （有錯也照跑，一次回報所有問題）
  if b ? 'addresses' then
    v_addresses := pg_temp.vl_apply_addresses(b);
    if pg_catalog.jsonb_array_length(v_addresses -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 別名補充在行政區指定之前（用原本的區找場地；有錯也照跑，一次回報所有問題）
  if b ? 'aliases' then
    v_aliases := pg_temp.vl_apply_aliases(b);
    if pg_catalog.jsonb_array_length(v_aliases -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 簡介更新在別名補充之後、行政區指定之前（整份換掉別名與簡介的 RPC，所以要讀到剛加好的別名；有錯也照跑）
  if b ? 'descriptions' then
    v_descriptions := pg_temp.vl_apply_descriptions(b);
    if pg_catalog.jsonb_array_length(v_descriptions -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 管理單位與電話在別名補充之後、行政區指定之前（同一包新建的場地也找得到；用原本的區找場地；有錯也照跑）
  if b ? 'contacts' then
    v_contacts := pg_temp.vl_apply_contacts(b);
    if pg_catalog.jsonb_array_length(v_contacts -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 攤位清單在別名補充之後、行政區指定之前（同一包新建的場地也找得到；用原本的區找場地；有錯也照跑）
  if b ? 'stall_lists' then
    v_stall := pg_temp.vl_apply_stall_lists(b);
    if pg_catalog.jsonb_array_length(v_stall -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 招商在攤位清單之後、行政區指定之前（同一包新建的場地也找得到；用原本的區找場地；有錯也照跑）
  if b ? 'recruitments' then
    v_recruit := pg_temp.vl_apply_recruitments(b);
    if pg_catalog.jsonb_array_length(v_recruit -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 休市在招商之後、歇業註記與行政區指定之前（同一包新建的場地也找得到；用原本的區找場地；有錯也照跑）
  if b ? 'closures' then
    v_closures := pg_temp.vl_apply_closures(b);
    if pg_catalog.jsonb_array_length(v_closures -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 歇業註記在招商、休市之後、行政區指定之前（用原本的區找場地；有錯也照跑，一次回報所有問題）
  if b ? 'closed_venues' then
    v_closed := pg_temp.vl_apply_closed(b);
    if pg_catalog.jsonb_array_length(v_closed -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  -- 行政區指定最後做：位置確認核對的、分類調整與類型調整用來找場地的，都是原本的區；同一個場地要先在原本的區改完
  if b ? 'districts' then
    v_districts := pg_temp.vl_apply_districts(b);
    if pg_catalog.jsonb_array_length(v_districts -> 'errors') > 0 then
      v_failed := true;
    end if;
  end if;
  if v_failed then
    return pg_catalog.jsonb_build_object(
      'id', v_id, 'ok', false, 'reason', 'row_errors', 'replace', v_replace, 'files', v_files)
      || case when v_loc is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('locations', v_loc - 'ids' - 'log') end
      || case when v_legal is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('legal_bases', v_legal - 'log') end
      || case when v_vkinds is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('venue_kinds', v_vkinds - 'log') end
      || case when v_addresses is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('addresses', v_addresses - 'log') end
      || case when v_districts is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('districts', v_districts - 'log') end
      || case when v_removals is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('session_removals', v_removals - 'log') end
      || case when v_fee_ends is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('fee_ends', v_fee_ends - 'log') end
      || case when v_aliases is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('aliases', v_aliases - 'log') end
      || case when v_descriptions is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('descriptions', v_descriptions - 'log') end
      || case when v_contacts is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('contacts', v_contacts - 'log') end
      || case when v_stall is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('stall_lists', v_stall - 'log') end
      || case when v_recruit is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('recruitments', v_recruit - 'log') end
      || case when v_closures is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('closures', v_closures - 'log') end
      || case when v_closed is null then '{}'::jsonb
              else pg_catalog.jsonb_build_object('closed_venues', v_closed - 'log') end;
  end if;

  if (b ->> 'publish')::boolean
     and (pg_catalog.cardinality(v_batches) > 0 or pg_catalog.cardinality(v_loc_ids) > 0) then
    v_publish := pg_temp.vl_publish(v_batches, v_loc_ids);
  end if;

  insert into private.audit_log (table_name, row_id, action, diff, actor_id)
  values ('data_sync', null, 'insert',
          pg_catalog.jsonb_build_object(
            'bundle', v_id, 'label', b ->> 'label', 'made_on', b ->> 'made_on',
            'via', 'Claude 直接寫入（GitHub Actions Data Sync；用第一位管理員的權限呼叫匯入 RPC）',
            'replace', v_replace, 'files', v_files, 'publish', v_publish)
          || case when v_loc is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('locations', v_loc - 'ids') end
          || case when v_legal is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('legal_bases', v_legal) end
          || case when v_vkinds is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('venue_kinds', v_vkinds) end
          || case when v_addresses is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('addresses', v_addresses) end
          || case when v_districts is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('districts', v_districts) end
          || case when v_removals is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('session_removals', v_removals) end
          || case when v_fee_ends is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('fee_ends', v_fee_ends) end
          || case when v_aliases is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('aliases', v_aliases) end
          || case when v_descriptions is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('descriptions', v_descriptions) end
          || case when v_contacts is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('contacts', v_contacts) end
          || case when v_stall is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('stall_lists', v_stall) end
          || case when v_recruit is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('recruitments', v_recruit) end
          || case when v_closures is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('closures', v_closures) end
          || case when v_closed is null then '{}'::jsonb
                  else pg_catalog.jsonb_build_object('closed_venues', v_closed) end,
          null);

  return pg_catalog.jsonb_build_object(
    'id', v_id, 'ok', true, 'status', 'written', 'replace', v_replace, 'files', v_files, 'publish', v_publish)
    || case when v_loc is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('locations', v_loc - 'ids' - 'log') end
    || case when v_legal is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('legal_bases', v_legal - 'log') end
    || case when v_vkinds is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('venue_kinds', v_vkinds - 'log') end
    || case when v_addresses is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('addresses', v_addresses - 'log') end
    || case when v_districts is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('districts', v_districts - 'log') end
    || case when v_removals is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('session_removals', v_removals - 'log') end
    || case when v_fee_ends is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('fee_ends', v_fee_ends - 'log') end
    || case when v_aliases is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('aliases', v_aliases - 'log') end
    || case when v_descriptions is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('descriptions', v_descriptions - 'log') end
    || case when v_contacts is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('contacts', v_contacts - 'log') end
    || case when v_stall is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('stall_lists', v_stall - 'log') end
    || case when v_recruit is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('recruitments', v_recruit - 'log') end
    || case when v_closures is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('closures', v_closures - 'log') end
    || case when v_closed is null then '{}'::jsonb
            else pg_catalog.jsonb_build_object('closed_venues', v_closed - 'log') end;
end
$$;

-- ---------------------------------------------------------------------
-- 全部的寫入包 → {"ok","apply","reason"?,"bundles":[…],"totals":{…}}
-- ---------------------------------------------------------------------
create function pg_temp.vl_sync(p_bundles jsonb, p_apply boolean) returns jsonb
language plpgsql as $$
declare
  v_admin uuid;
  v_b jsonb;
  v_r jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  -- 有沒有部署在檔案開頭查過（還沒部署的話根本走不到這裡）
  if pg_catalog.jsonb_typeof(p_bundles) is distinct from 'array' or pg_catalog.jsonb_array_length(p_bundles) = 0 then
    return pg_catalog.jsonb_build_object('ok', false, 'apply', p_apply, 'reason', 'no_bundles');
  end if;

  -- 同一時間只有一個寫入（GitHub Actions 的 concurrency 之外再一道；鍵的寫法與其他 RPC 相同）
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('vl_data_sync', 0));

  select ur.user_id into v_admin
  from private.user_roles ur
  where ur.role = 'admin'
  order by ur.granted_at, ur.user_id
  limit 1;
  if v_admin is null then
    return pg_catalog.jsonb_build_object('ok', false, 'apply', p_apply, 'reason', 'no_admin');
  end if;
  perform pg_catalog.set_config(
    'request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', v_admin, 'role', 'authenticated', 'aal', 'aal2')::text,
    true);
  if not public.is_admin() then
    return pg_catalog.jsonb_build_object('ok', false, 'apply', p_apply, 'reason', 'admin_check_failed');
  end if;

  for v_b in select e from pg_catalog.jsonb_array_elements(p_bundles) as e loop
    v_r := pg_temp.vl_apply_bundle(v_b);
    v_out := v_out || pg_catalog.jsonb_build_array(v_r);
    if not (v_r ->> 'ok')::boolean then
      return pg_catalog.jsonb_build_object('ok', false, 'apply', p_apply, 'reason', 'bundle_failed', 'bundles', v_out);
    end if;
  end loop;

  return pg_catalog.jsonb_build_object(
    'ok', true, 'apply', p_apply, 'bundles', v_out,
    'totals', (
      select pg_catalog.jsonb_build_object(
        'published', pg_catalog.count(*) filter (where ve.status = 'published'),
        'closed', pg_catalog.count(*) filter (where ve.status in ('temporarily_closed', 'permanently_closed')),
        'draft', pg_catalog.count(*) filter (where ve.status = 'draft'),
        'draft_estimated', pg_catalog.count(*) filter (
          where ve.status = 'draft' and private.is_estimated_location(ve.needs_review, ve.location_method)),
        'sessions', (select pg_catalog.count(*) from public.venue_sessions s
                      join public.venues sv on sv.id = s.venue_id
                     where s.deleted_at is null and sv.deleted_at is null),
        -- 攤位清單：沒刪除、沒合併的場地上有幾份（一個場地可能有不同資料集的好幾份）
        'stall_lists', (select pg_catalog.count(*) from public.venue_stall_lists sl
                         join public.venues lv on lv.id = sl.venue_id
                        where lv.deleted_at is null and lv.status <> 'merged'),
        -- 招商：沒刪除、沒合併的場地上沒刪除的招商（不分狀態；一個場地可能有好幾次招商）
        'recruitments', (select pg_catalog.count(*) from public.recruitments rc
                          join public.venues rv on rv.id = rc.venue_id
                         where rc.deleted_at is null and rv.deleted_at is null and rv.status <> 'merged'),
        -- 休市：沒刪除、沒合併的場地上有幾段（已經過了的也算；取消的休市是整列刪掉）
        'closures', (select pg_catalog.count(*) from public.venue_closures vc
                      join public.venues cv on cv.id = vc.venue_id
                     where cv.deleted_at is null and cv.status <> 'merged'))
      from public.venues ve
      where ve.deleted_at is null and ve.status <> 'merged'));
end
$$;

select r::text as vl_result, (r ->> 'ok')::boolean as vl_ok
from (select pg_temp.vl_sync(:'bundles'::jsonb, :'apply'::boolean) as r) as s \gset
\echo :vl_result
\if :vl_ok
  \if :apply
    commit;
  \else
    rollback;
  \endif
\else
  rollback;
\endif
