/**
 * 寫入包（ADR-0017）：轉檔程式產生的匯入 CSV → 直接寫入正式資料庫用的 JSON（supabase/data/<代碼>.json）。
 *
 * 為什麼有寫入包：創辦人 2026-12-09 決定「網路上找得到的開放資料由 Claude 直接寫進 App，不要再用 App 匯入」。
 *   寫入由 GitHub Actions 的 Data Sync 執行（scripts/data/apply-bundles.sh），走的是 App「CSV 匯入」同一組伺服器 RPC
 *   （admin_start_import → admin_import_rows → admin_apply_import_batch），所以這裡產生的每一列，必須和 App 讀同一個
 *   CSV 送出去的一模一樣：直接用 App 自己的匯入檢查（prepareImport、validateImportSource），不另寫一套轉換——
 *   兩套規則遲早會不一樣，錯的資料就會繞過 App 的檢查寫進正式資料庫。
 *
 * 比 App 嚴格（寫入包沒有人會再看預覽、按「略過有問題的列」）：
 *   - 任何一列在 App 會被擋下（issues），整包不產生。
 *   - 手機號碼（可能是自然人的電話，CLAUDE.md §8）、座標小數不到 4 位（位置不夠準，卻會直接發佈）、
 *     App 不會匯入的欄位（資料會默默不見），都當成問題。
 *   - 資料來源一定要說得出來：核對過的政府開放資料集（檔名）或明確指定的來源；說不出來就不產生。
 *   - 來源只收政府開放資料、官方網站、主辦單位公告，而且一定要附網址（directWriteSourceProblem，ADR-0017 補充二）。
 *     攤位費、營業時段另外收新聞報導（2026-12-26 加入，ADR-0017 補充四十三）：很多公有市場的租金公所網站沒寫，只有報導引用
 *     公所的說法。要寫是哪一家媒體，每一列的備註要寫哪一天的報導；場地清單照舊不收（場地要有政府、管理或主辦單位的資料）。
 *
 * 位置確認（locations，2026-12-09 加入）：門牌對不到、用「估計的位置」寫入的場地，之後對照官方底圖找到確切位置時，
 *   用同一個寫入包把位置改好（伺服器走 App「改位置」／「位置沒錯」同一組 RPC，再發佈）。不用另一套管道，
 *   創辦人也不用在 iPhone 上一個一個拖標記。規則見 checkLocations 與 apply-bundles.sql 的 vl_apply_locations。
 *   2026-12-11 加 `from`（ADR-0017 補充二十一）：開放資料本身的座標就錯（例：臺北市攤販集中場 121594 的建國假日玉市
 *   落在隔壁路段），當初照抄成「確切位置」寫入，沒有 from 的位置確認會當成「已經確認過」不動。from 寫當初寫入的座標，
 *   資料庫裡還是這個座標（沒人改過）才改；創辦人改過就不一樣，不動。
 *
 * 分類調整（legal_bases，2026-12-09 加入，ADR-0018）：新增「民有市場」分類後，把當初寫成「私人場地」的民有市場
 *   改過去（之後要在這兩個之間改也一樣）。伺服器走 admin_reclassify_legal_basis：只改分類，來源、可信度、確認時間、
 *   狀態都不動。2026-12-11 多一種改法：「待驗證」的公有市場改成民有市場（經濟部公有零售市場資料把民有市場也列進去，
 *   轉檔照抄成公有市場；ADR-0018 補充二）。2026-12-12 再多一種：「待驗證」的合法夜市改成合法性未查證（經濟部夜市清單
 *   沒寫合不合法，轉檔一律標成合法夜市；ADR-0021 補充一）。2026-12-25 又多一種：「待驗證」的攤販集中區改成合法性未查證
 *   （臺北市開放資料把市場處寫明的「無證攤販聚集區」也列在攤販集中場；ADR-0021 補充十三）。
 *   只收 LEGAL_BASIS_RECLASSIFICATIONS 這幾種——其他合法性的
 *   修改要有人確認，用 App「修改基本資料」。規則見 checkLegalBases 與 apply-bundles.sql 的 vl_apply_reclassify。
 *
 * 類型調整（venue_kinds，2026-12-10 加入，ADR-0018 補充一）：新增「民有市場」場地類型後，把當初類型寫成「其他」的
 *   民有市場改過去。伺服器走 admin_reclassify_venue_kind：只改類型，來源、可信度、確認時間、狀態、合法性都不動。
 *   類型只是顯示用的分類（不是合法性主張），所以任何兩個類型之間都可以改。找場地、創辦人改過的不動、
 *   找不到整包不寫，都和分類調整相同（checkVenueKinds、vl_apply_reclassify）。
 *
 * 行政區指定（districts，2026-12-11 加入，ADR-0017 補充十一）：場地的行政區由座標自動判定，判定用的區界是簡化過的
 *   （scripts/map 的 DB_KEEP），場地剛好在兩區交界時會判到隔壁區（例：門牌檔寫大安區，點在界線上判成中正區）。
 *   伺服器走 App「改行政區」同一支 admin_set_venue_district（人工指定；位置、來源、可信度、確認時間、狀態都不動）。
 *   用名稱＋現在的區（from）找場地；已經在 to、創辦人自己指定過 from、刪掉的：不動；找不到：整包不寫。
 *   規則見 checkDistricts 與 apply-bundles.sql 的 vl_apply_districts。
 *
 * 營業時段刪除（session_removals，2026-12-11 加入，ADR-0017 補充十二）：轉檔時建錯的時段（例：時間是 06:00–13:00
 *   卻建成「夜市」）要換成對的。寫入包本來只會新增，舊的那一筆會一直留著；營業時段不能「改」（App 的「更正」要選
 *   確認方式、會把可信度變成官方確認，不是這種情況），所以先刪掉建錯的（App「刪除（建錯了）」同一支
 *   admin_delete_fact：當作沒建過、要寫原因），同一包的 files 再用原本的資料集匯入對的。
 *   只刪「內容完全相同（類型、營業日、時間）、來源還是當初 Claude 寫入的那一份」的時段：創辦人按過「仍正確」、
 *   更正過、自己建的都不刪；找不到要刪的時段整包不寫（不然對的時段加進去，錯的那一筆還在）。
 *   規則見 checkSessionRemovals 與 apply-bundles.sql 的 vl_apply_session_removals（在 files 之前做）。
 *
 * 別名補充（aliases，2026-12-11 加入，ADR-0017 補充十二）：官方名冊的名稱常常不是大家搜尋的叫法
 *   （名冊寫「六合二路攤販臨時集中場」，攤販搜「六合夜市」），搜尋找不到。走 App「別名與簡介」同一支
 *   admin_update_venue_about（不算重新確認）：只加新的別名，原本的別名、簡介都不動；已經都有了就不動。
 *   別名一定要出自官方資料（依據寫在 basis）。規則見 checkAliases 與 apply-bundles.sql 的 vl_apply_aliases。
 *
 * 簡介更新（descriptions，2026-12-26 加入，ADR-0017 補充四十）：市場正在改建、快要停用、現在的位置只是改建期間的中繼市場，
 *   攤販要先知道，不然跑一趟才發現沒開、或租了攤位沒多久就要搬。這些事沒有自己的欄位，寫在場地頁名稱下方的簡介：一兩句
 *   現況、哪一天、哪個機關說的、要先問誰。伺服器走 App「別名與簡介」同一支 admin_update_venue_about（不算重新確認；別名照
 *   原本的送）：簡介還是 from（null＝沒有）才換成 to（null＝拿掉：完工、搬回去以後清掉）；已經是 to、創辦人寫過別的、刪掉的：
 *   不動（只回報數量）；找不到：整包不寫。場地頁不列簡介的出處，所以每一項都要附網址，寫進稽核紀錄。
 *   規則見 checkDescriptions 與 apply-bundles.sql 的 vl_apply_descriptions。
 *
 * 攤位清單（stall_lists，2026-12-11 加入，ADR-0020）：政府開放資料裡「場地的每一攤賣什麼」（逐攤營業項目）或
 *   「各分類幾攤」（分類攤數），寫進場地頁的「攤位營業項目」，也給「我要賣什麼」查詢用。一組＝一份資料集（同一個來源、
 *   種類、資料日期），裡面每個場地一份清單。伺服器走 admin_put_stall_lists：同一個場地、同一份資料集（網址）已經有清單時，
 *   內容一樣的不動、不一樣的整份換掉。用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到：整包不寫。
 *   不存攤號、攤商姓名、電話（APP_SPEC：第三方不替自然人攤商建檔），轉檔時就拿掉。
 *   規則見 checkStallLists 與 apply-bundles.sql 的 vl_apply_stall_lists。
 *
 * 招商（recruitments，2026-12-11 加入，ADR-0017 補充二十）：管理或主辦單位公告的攤位招商（報名期間、名額、甄選方式、
 *   應備文件），寫進場地頁的「招商資訊」。一組＝一份公告，裡面每個場地一筆招商。伺服器走寫入包專用的
 *   admin_put_recruitments（App 的「新增招商」選官方公告會標成「官方確認」；Claude 寫入的一律「待驗證」）：
 *   同一個場地已經有內容完全一樣的招商就不寫，不一樣的另外新增（同一個場地可以有好幾次招商）。
 *   用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到：整包不寫。
 *   比 App 嚴格（寫入包不會回來改）：「招商中」一定要有報名結束日、而且寫入時還沒過；文字欄位不能有電話號碼或
 *   電子信箱（公告常列承辦人的分機與信箱，那是個人的聯絡方式；攤販從公告網址查）。
 *   場地可以多寫 replaces（舊公告的網址，2026-12-25 加入，ADR-0017 補充三十）：把那份公告寫的那一筆換成新內容，
 *   不是多加一筆。空攤表每個月換新版，「常態招商」又沒有截止日，舊的不換掉，租出去的攤位會一直掛著。
 *   規則見 checkRecruitments 與 apply-bundles.sql 的 vl_apply_recruitments。
 *
 * 休市（closures，2026-12-26 加入，ADR-0017 補充四十一）：市場處公布的整年休市日（例：臺北市 116 年公有市場休市日）、
 *   春節營業時間公告。App 的「新增休市」是給人一段一段登的，30 座市場一年九百多段登不完。一組＝一份公告裡日期完全相同的
 *   那幾個場地：同一份公告各市場日期不一樣，就分成好幾組（網址相同沒關係）。伺服器走寫入包專用的 admin_put_closures：
 *   場地已經有同一段就不寫；和場地現有的休市重疊、日期又不一樣的那一段不寫、回報是哪一段（先登錄的可能是創辦人打電話
 *   問到的）；寫入時已經過了的不寫。用名稱＋行政區找場地；刪掉、合併的：不動（只回報數量）；找不到：整包不寫。
 *   一定要有最後一天（寫入包不會回來改，「恢復日期未定」會讓場地頁一直標今天休市）；只是每週固定休哪一天的，那是營業日，
 *   寫在營業時段，不寫成休市。規則見 checkClosures 與 apply-bundles.sql 的 vl_apply_closures。
 *
 * 地址改正（addresses，2026-12-13 加入，ADR-0017 補充二十三）：場地搬家（例：芎林鄉公有零售市場搬進重劃區的新大樓）、
 *   名冊寫的地址根本不是場地所在（例：水湳市場的名冊地址在北屯區的住宅區，市場在西屯區），寫入包本來改不了地址，
 *   場地頁會一直顯示舊地址。伺服器走 App「只改錯字（不算重新確認）」同一支 admin_fix_venue_typo：只改地址，
 *   名稱、管理單位、來源、可信度、確認時間都不動（Claude 寫入的資料一律待驗證，不能算有人確認過）。
 *   用名稱＋行政區找場地，地址還是 from 才改（創辦人改過的不動）；搬到別區的場地，同一包的位置確認先把區改好，
 *   所以 district_code 寫改完位置後的區。規則見 checkAddresses 與 apply-bundles.sql 的 vl_apply_addresses。
 *
 * 歇業註記（closed_venues，2026-12-24 加入，ADR-0017 補充二十六）：整個場地已經結束營業，App 卻還照舊清單公開著的
 *   （例：經濟部 2018 年夜市清單裡的屏東市瑞光夜市），標成「已歇業」：地圖、搜尋、找攤位不再列，收藏與舊連結還打得開。
 *   伺服器走寫入包專用的 admin_mark_venue_closed（App 的「下架」是有人確認過的；Claude 寫入的一律「待驗證」）。
 *   每個場地各附一筆來源，換成場地的資料來源；這裡也收「新聞報導」（判斷現況，ADR-0017 補充二）：
 *   私人經營的夜市收掉通常沒有官方公告。只收寫明「已經結束營業」的，「傳出要收」「可能搬遷」不收。
 *   用名稱＋行政區找場地；已經歇業、還是草稿、有人查證過、刪掉的：不動（只回報數量）；找不到：整包不寫。
 *   每一項可以多寫 to（2026-12-26 加入，ADR-0017 補充四十二）：整座拆掉重建、沒有中繼市場的標「暫停營業」
 *   （temporarily_closed），蓋好又開了再用一包「恢復營業」（published）；沒寫＝已歇業。走 admin_mark_venue_paused。
 *   標暫停時要把「什麼時候回來看」記進 docs/DATA_SOURCES.md「到期要重看」：沒有人回來改，蓋好了場地還是找不到。
 *   規則見 checkClosedVenues 與 apply-bundles.sql 的 vl_apply_closed。
 *
 * 管理單位與電話（contacts，2026-12-25 加入，ADR-0017 補充二十九）：攤販看完場地頁，下一步是打電話問有沒有攤位，可是場地的
 *   來源名冊大多沒寫電話。市場處的市場頁、各公所的總機名單是公開資料，照著補進還沒有的場地。伺服器走寫入包專用的
 *   admin_fill_venue_contact（App 的「修改基本資料」會標成有人確認過、換掉來源；Claude 寫入的一律「待驗證」）：只補空白的，
 *   已經有的一個字都不改。一定要寫管理單位（攤販要知道電話是打給誰）；手機不收；電話的區碼要和場地的縣市對得上。
 *   用名稱＋行政區找場地；都已經有了、有人查證過、已歇業、已經有不同的管理單位或電話、刪掉的：不動（只回報數量）；
 *   找不到：整包不寫。場地頁不列電話的來源，所以每一項都要附出處的網址，寫進稽核紀錄；政府開放資料的授權標示列在
 *   App「關於」頁（src/constants/attribution.ts）。規則見 checkContacts 與 apply-bundles.sql 的 vl_apply_contacts。
 *   改正之前寫錯的電話（那一項多寫 from_phone，2026-12-25 加入，ADR-0017 補充三十四）：名單抄錯列，寫成了別的單位的電話。
 *   伺服器走寫入包專用的 admin_correct_venue_phone：只改寫入包自己寫的、之後沒有人動過的；創辦人改過或查證過的不動。
 *
 * 攤位費方案結束（fee_ends，2026-12-25 加入，ADR-0017 補充三十）：市場處的空攤表換新版時，把之前寫入包寫的舊方案結束，
 *   新的由同一包的攤位費 CSV 寫入（同名的現行方案還在，匯入會當成重複而略過）。伺服器走寫入包專用的 admin_end_fee_plan：
 *   有效到昨天，舊的留著當紀錄（改價＝關閉舊期間＋新增一列）；今天才開始的沒有有效過，直接刪掉（軟刪除）。
 *   用名稱＋行政區找場地，再用方案名稱與品項範圍找現行的方案；只動 Claude 寫入後沒人確認或改過的。
 *   規則見 checkFeeEnds 與 apply-bundles.sql 的 vl_apply_fee_ends。
 *
 * 純函式：讀檔、寫檔在 make-bundle.gen.ts；結構檢查 checkBundle 也給 __tests__ 驗證 repo 裡每一份寫入包。
 */

import {
  type ImportEntityType,
  type ImportSource,
  type ImportSourceForm,
  type ImportSourceKind,
  initialImportSourceForm,
  knownImportSource,
  validateImportSource,
} from '@/lib/adminImport';
import { isSafeHttpsUrl } from '@/lib/adminVenue';
import { CLOSURE_REASONS, SESSION_TYPE_ORDER, VENUE_KINDS } from '@/constants/kinds';
import { parseContactPhone } from '@/lib/contactPhone';
import { decodeCsvBytes } from '@/lib/csvFile';
import { addDays, diffDays, isDateOnly } from '@/lib/datetime';
import { FEE_PLAN_LIMITS, GOODS_SCOPE_ORDER } from '@/lib/feeInput';
import { haversineMeters, isInTaiwanBounds } from '@/lib/geo';
import { toHalfWidth } from '@/lib/halfWidth';
import { type PreparedImport, prepareImport, preparedIssues, preparedRows } from '@/lib/importKinds';
import { normalizeZh } from '@/lib/normalizeZh';
import { APPLY_METHOD_LABEL, SELECTION_LABEL, STATUS_PRIORITY } from '@/lib/recruitment';
import { RECRUITMENT_LIMITS, type RecruitmentPayload } from '@/lib/recruitmentInput';
import type { ClosureReason, GoodsScope, LegalBasis, SessionType, VenueKind } from '@/types/domain';

// ---------------------------------------------------------------------------
// 格式
// ---------------------------------------------------------------------------

/** 寫入包格式版本（apply-bundles.sql 只認得這一版） */
export const BUNDLE_FORMAT = 1;

/**
 * 寫入包代碼：日期＋小寫英數與連字號（例 20261209-taichung-open-data）。
 * 也是檔名；寫入過的代碼記在稽核紀錄，同一個代碼不會寫第二次（要改資料就做新的寫入包）。
 */
export const BUNDLE_ID_RE = /^20\d{6}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 上限與 apply-bundles.sql 相同（伺服器也會再擋） */
export const BUNDLE_LIMITS = {
  /** 代碼 */
  id: 80,
  /** 說明（稽核紀錄、Actions 紀錄看得到） */
  label: 100,
  /** 一包最多幾個檔案（一個檔案＝一次匯入＝一個資料來源） */
  files: 100,
  /** 一個檔案最多幾列（App 匯入的上限 IMPORT_MAX_ROWS 相同） */
  rows: 1000,
  /** 檔名（伺服器上限 200，前面還會加「Claude 寫入：」） */
  fileName: 150,
  /** 要換掉的舊草稿最多幾個 */
  replaceDrafts: 50,
  /** 場地名稱（與匯入相同） */
  name: 100,
  /** 一包最多確認幾個場地的位置 */
  locations: 100,
  /** 位置依據、分類調整的依據（稽核紀錄） */
  basis: 200,
  /** 一包最多調整幾個場地的合法性分類 */
  legalBases: 100,
  /** 一包最多調整幾個場地的類型 */
  venueKinds: 100,
  /** 一包最多指定幾個場地的行政區 */
  districts: 100,
  /** 一包最多刪除幾個營業時段 */
  sessionRemovals: 100,
  /** 刪除原因（與 admin_delete_fact 相同） */
  reason: 200,
  /** 一包最多補幾個場地的別名 */
  aliases: 100,
  /** 一個場地一次最多加幾個別名（admin_update_venue_about 整個場地最多 20 個） */
  aliasAdds: 10,
  /** 一個別名最多幾個字（與 admin_update_venue_about 相同） */
  alias: 100,
  /** 一包最多更新幾個場地的簡介 */
  descriptions: 100,
  /** 簡介最多幾個字：在場地頁名稱下方、營業時段上面，太長會把營業時段擠出第一頁（App 自己寫的上限是 1000） */
  description: 300,
  /** 一包最多幾組攤位清單（一組＝一份資料集） */
  stallLists: 20,
  /** 一組最多幾個場地（與 admin_put_stall_lists 一次的上限相同） */
  stallListVenues: 200,
  /** 一個場地的清單最多幾種營業項目（與 admin_put_stall_lists 相同） */
  stallItems: 1000,
  /** 營業項目最多幾個字（與資料庫相同） */
  stallLabel: 40,
  /** 攤數上限：總攤數、空攤數、每一項的攤數（與資料庫相同） */
  stalls: 5000,
  /** 一包最多幾份公告的招商（一組＝一份公告） */
  recruitments: 20,
  /** 一份公告最多幾個場地（與 admin_put_recruitments 一次的上限相同） */
  recruitmentVenues: 200,
  /** 一包最多幾組休市（一組＝同一份公告裡日期相同的幾個場地） */
  closures: 20,
  /** 一組最多幾段休市、幾個場地（與 admin_put_closures 一次的上限相同） */
  closurePeriods: 60,
  closureVenues: 200,
  /** 一段休市最長幾天（與 admin_put_closures 相同） */
  closureDays: 366,
  /** 休市的公開說明最多幾個字（與 admin_put_closures 相同） */
  closureNote: 200,
  /** 一包最多改幾個場地的地址 */
  addresses: 100,
  /** 地址最多幾個字（與 admin_fix_venue_typo 相同） */
  address: 200,
  /** 一包最多標幾個場地已歇業 */
  closedVenues: 100,
  /** 歇業來源的標題、發布單位最多幾個字（與 admin_mark_venue_closed 相同） */
  closedTitle: 200,
  closedPublisher: 100,
  /** 一包最多補幾個場地的管理單位與電話 */
  contacts: 200,
  /** 管理單位最少、最多幾個字（上限與 admin_fill_venue_contact 相同；下限只在這裡：見 checkContacts） */
  managerOrgMin: 5,
  managerOrg: 100,
  /** 一包最多結束幾個攤位費方案（空攤表一次換新版，一份可能有好幾十個方案） */
  feeEnds: 200,
} as const;

/** 匯入紀錄檔名的前綴（App「最近的匯入」看得到，分得出是 Claude 直接寫入的；與 apply-bundles.sql 相同） */
export const BUNDLE_FILE_PREFIX = 'Claude 寫入：';

/**
 * 直接寫入收的資料來源類型（比 App 嚴格，ADR-0017 補充二）。
 * 「其他」（實地、電話確認等）是人做的確認，Claude 直接寫入時拿不出來，不收。
 */
const DIRECT_WRITE_SOURCE_KINDS: readonly ImportSource['kind'][] = ['gov_open_data', 'official_site', 'organizer_notice'];

/**
 * App 的 validateImportSource 通過之後，直接寫入還要符合的條件；沒問題回傳 null。
 * 一定要附網址：寫入包沒有人看預覽就發佈，創辦人和攤販要能自己點開出處查證
 * （App 允許主辦單位公告不附網址，因為那是創辦人手上的紙本或訊息）。
 */
function directWriteSourceProblem(source: ImportSource): string | null {
  if (!DIRECT_WRITE_SOURCE_KINDS.includes(source.kind)) return '直接寫入只收政府開放資料、官方網站、主辦單位公告';
  if (!source.url) return '直接寫入的資料來源一定要附網址（讓人能自己點開查證）';
  return null;
}

/** 檔案的來源收的種類：直接寫入收的三種，再加新聞報導（只有攤位費、營業時段；App 的「CSV 匯入」沒有這個選項） */
export type BundleFileSourceKind = Exclude<ImportSourceKind, 'other'> | 'news';

/** 檔案的來源（admin_start_import 的 p_source） */
export interface BundleFileSource {
  kind: BundleFileSourceKind;
  title: string;
  publisher: string | null;
  url: string | null;
}

/** 還沒檢查的檔案來源（sources.json 裡寫的）：App 匯入表單的欄位，種類多一個新聞報導 */
export interface BundleFileSourceForm extends Omit<ImportSourceForm, 'kind'> {
  kind: ImportSourceForm['kind'] | 'news';
}

/** 新聞報導可以當出處的檔案；場地清單不行（伺服器 admin_start_import 也會擋） */
const NEWS_FILE_TYPES: readonly ImportEntityType[] = ['venue_sessions', 'stall_fee_plans'];

/**
 * 一個檔案的來源對不對：App 自己的檢查（validateImportSource）＋直接寫入的規則。
 * 新聞報導另外要寫是哪一家媒體；名稱、發布單位、網址的規則都一樣，所以借用主辦單位公告那一項來檢查。
 */
function checkFileSource(
  form: BundleFileSourceForm,
  type: ImportEntityType,
): { ok: true; source: BundleFileSource } | { ok: false; message: string } {
  const isNews = form.kind === 'news';
  if (isNews && !NEWS_FILE_TYPES.includes(type)) {
    return { ok: false, message: '新聞報導只能當攤位費、營業時段的出處；場地要有政府、管理或主辦單位的資料' };
  }
  const v = validateImportSource({ ...form, kind: form.kind === 'news' ? 'organizer_notice' : form.kind });
  if (!v.ok) return { ok: false, message: Object.values(v.errors).join(' ') };
  const strict = directWriteSourceProblem(v.source);
  if (strict) return { ok: false, message: strict };
  if (isNews && !v.source.publisher) return { ok: false, message: '新聞報導要寫是哪一家媒體（發布單位）' };
  const kind = isNews ? 'news' : (v.source.kind as BundleFileSourceKind);
  return { ok: true, source: { ...v.source, kind } };
}

/** 新聞報導的每一列，備註都要寫哪一天的報導：場地頁的攤位費旁邊就看得出是多久以前的說法 */
function newsNoteProblem(raw: Record<string, unknown>): string | null {
  return typeof raw.note === 'string' && YEAR_RE.test(raw.note)
    ? null
    : '來源是新聞報導，備註要寫哪一天的報導（西元年，例「中央社 2025/10/30 報導」）';
}

export interface BundleRow {
  row_no: number;
  raw: Record<string, unknown>;
  source_crs?: number;
  raw_x?: number;
  raw_y?: number;
}

export interface BundleFile {
  entity_type: ImportEntityType;
  /** 匯入紀錄上的檔名（前面會加 BUNDLE_FILE_PREFIX） */
  file_name: string;
  /** 這個檔案的資料來源（admin_start_import 的 p_source；場地頁公開的出處） */
  source: BundleFileSource;
  rows: BundleRow[];
}

/**
 * 位置確認：把「位置是估計的」場地（匯入時 location_estimated，伺服器 location_method＝geocode＋needs_review）
 * 改成對照官方底圖找到的確切位置。伺服器的做法（apply-bundles.sql vl_apply_locations）：
 *   - 用名稱＋新位置 3 公里內找場地（估計的位置可能偏很多；和匯入「疑似重複」對估計位置用的範圍相同）；
 *   - 位置還是估計的：座標一樣＝「位置沒錯」，不一樣＝「改位置」的「只修正標記」（來源、確認時間不動）；
 *   - 創辦人已經確認或改過位置、或刪掉了：不動（只回報數量）；找不到、同名不只一個、改完的行政區不對：整包不寫。
 * 有 from（改正開放資料原本就錯的座標）：不看位置是不是估計的，只看資料庫的座標還是不是 from（小數 6 位相同）——
 *   是：「只修正標記」改到新位置；不是（創辦人改過、之前的包改過）：不動，算「已經確認過」。
 */
export interface BundleLocation {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 改好之後應該在的行政區（內政部 8 碼）：伺服器判定的區不一樣就整包不寫（防止點到別的地方去） */
  district_code: string;
  /** WGS84 經度（小數 4–6 位） */
  lng: number;
  /** WGS84 緯度（小數 4–6 位） */
  lat: number;
  /** 位置依據（例：內政部國土測繪中心通用版電子地圖標示「春社市場」）；寫進稽核紀錄，不印到公開的 Actions 紀錄 */
  basis: string;
  /**
   * 選填：當初寫入的（錯的）座標。有它才會改「確切位置」的場地；資料庫的座標要和它一樣（小數 6 位）才改，
   * 防止蓋掉創辦人在 App 上改好的位置。只在開放資料本身座標就錯、而且有官方依據（底圖標示、主管機關寫的路段）時用。
   */
  from?: BundleLngLat;
}

/** WGS84 經緯度（位置確認的 from） */
export interface BundleLngLat {
  lng: number;
  lat: number;
}

/**
 * 分類調整可以做的改法（[from, to]；和 admin_reclassify_legal_basis 的 v_moves、apply-bundles.sql 相同，Jest 比對）：
 *   - 私人場地 ↔ 民有市場：都是民間經營，差別只在有沒有列管為零售市場（ADR-0018）。
 *   - 公有市場 → 民有市場：只限可信度是「待驗證」的場地（伺服器檢查；有人查證過的不動、只回報數量）。
 *     經濟部「公有零售市場基本資料」把一些民有市場也列進去，轉檔照抄成公有市場（ADR-0018 補充二）。
 *   - 合法夜市 → 合法性未查證：只限可信度是「待驗證」的場地（同上）。經濟部「各縣市夜市基本資料」沒寫合不合法，
 *     轉檔一律標成合法夜市，是猜的分類（ADR-0021 補充一）。改完卡片與場地頁標「合法性未查證」。
 *   - 攤販集中區 → 合法性未查證：只限可信度是「待驗證」的場地（同上）。臺北市「攤販集中場」開放資料也列了市場處寫明的
 *     「無證攤販聚集區」，表上分不出來，轉檔一律標成攤販集中區（ADR-0021 補充十三）。
 * 其他合法性的修改（改成公有市場、合法夜市，未查證改成任何分類…）是實質變更，要有人確認，用 App「修改基本資料」。
 */
export const LEGAL_BASIS_RECLASSIFICATIONS = [
  ['private_land', 'private_market'],
  ['private_market', 'private_land'],
  ['public_market', 'private_market'],
  ['licensed_night_market', 'unknown'],
  ['vendor_zone', 'unknown'],
] as const satisfies readonly (readonly [LegalBasis, LegalBasis])[];
type LegalBasisReclassification = (typeof LEGAL_BASIS_RECLASSIFICATIONS)[number];

/**
 * 只限可信度是「待驗證」的改法（from>to；和 admin_reclassify_legal_basis 的 v_unverified_only、apply-bundles.sql 的
 * vl_apply_reclassify 相同，Jest 比對）。改前的分類是開放資料照抄或轉檔猜的：還沒有人查證過才能直接改；
 * 有人查證過的以查證的為準，寫入包不動、只回報數量。
 */
export const LEGAL_BASIS_UNVERIFIED_ONLY = [
  'public_market>private_market',
  'licensed_night_market>unknown',
  'vendor_zone>unknown',
] as const;

/**
 * 分類調整：把場地的合法性分類照 LEGAL_BASIS_RECLASSIFICATIONS 改過去。伺服器的做法（apply-bundles.sql vl_apply_reclassify）：
 *   - 用名稱（normalize_zh，臺／台互通）＋行政區找場地：資料庫保證同一區沒刪除的場地不會同名（venues_district_name_uidx），
 *     所以最多找到一個，不會改到別的區的同名場地；
 *   - 現在的分類是 from：改成 to（admin_reclassify_legal_basis）；已經是 to：不動（之前改過）；
 *     兩個都不是：創辦人改成別的分類了，以創辦人的為準，不動；刪掉的、合併的：不動（只回報數量）；
 *     LEGAL_BASIS_UNVERIFIED_ONLY 的改法（公有市場 → 民有市場、合法夜市或攤販集中區 → 合法性未查證）、但場地已經有人查證過
 *     （可信度不是待驗證）：以查證的為準，不動（只回報數量）；
 *   - 找不到場地：整包不寫。
 */
export interface BundleLegalBasis {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 現在的分類（正式資料庫不是這個就不動：以創辦人改的為準） */
  from: LegalBasisReclassification[0];
  /** 要改成的分類（from → to 要是 LEGAL_BASIS_RECLASSIFICATIONS 其中一種） */
  to: LegalBasisReclassification[1];
  /** 依據（例：臺中市民有零售市場概況表列為民有市場）；寫進稽核紀錄，不印到公開的 Actions 紀錄 */
  basis: string;
}

/** 類型調整的 from、to：任何一種場地類型的代碼（順序和 App 的選項、資料庫 enum 相同） */
export const VENUE_KIND_CODES = Object.keys(VENUE_KINDS) as VenueKind[];

/**
 * 類型調整：把場地類型改過去（例：「其他」→「民有市場」）。伺服器的做法和分類調整相同
 * （apply-bundles.sql vl_apply_reclassify）：用名稱＋行政區找場地；現在的類型是 from 才改成 to
 * （admin_reclassify_venue_kind）；已經是 to、創辦人改成別的類型、刪掉的：不動（只回報數量）；找不到場地：整包不寫。
 */
export interface BundleVenueKind {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 現在的類型（正式資料庫不是這個就不動：以創辦人改的為準） */
  from: VenueKind;
  /** 要改成的類型 */
  to: VenueKind;
  /** 依據（例：臺中市民有零售市場概況表列為民有零售市場）；寫進稽核紀錄，不印到公開的 Actions 紀錄 */
  basis: string;
}

/**
 * 行政區指定：場地在兩區交界、伺服器用簡化過的區界判到隔壁區時，改成門牌檔與地址寫的區。
 * 伺服器的做法（apply-bundles.sql vl_apply_districts）：
 *   - 用名稱（normalize_zh）＋現在的區（from）找場地（同一區沒刪除的場地不會同名，最多找到一個）；
 *   - 找到、而且區是自動判定的：走 App「改行政區」的 admin_set_venue_district 指定成 to（人工指定，之後改位置也不會
 *     自動換區；伺服器只讓指定場地位置 2 公里內的區、to 那一區已經有同名場地就擋）；
 *   - 找到、但創辦人自己指定過 from：以創辦人的為準，不動；已經在 to（創辦人改好了）、刪掉的：不動（只回報數量）；
 *   - 找不到（也不在 to）、伺服器擋下：整包不寫。
 */
export interface BundleDistrict {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 伺服器現在判的區（內政部 8 碼）：和名稱一起找場地 */
  from: string;
  /** 要指定的區（內政部 8 碼；門牌檔與地址寫的區） */
  to: string;
  /** 依據（例：門牌檔寫大安區光明里杭州南路二段33號）；寫進稽核紀錄，不印到公開的 Actions 紀錄 */
  basis: string;
}

/** 營業時段的類型代碼（順序和 App 的選項、資料庫 enum 相同） */
export const SESSION_TYPE_CODES: readonly SessionType[] = SESSION_TYPE_ORDER;

/**
 * 營業時段刪除：刪掉轉檔時建錯的時段（同一包的 files 再匯入對的）。伺服器的做法（apply-bundles.sql
 * vl_apply_session_removals，在 files 之前做）：
 *   - 用名稱＋行政區找場地（同一區沒刪除的場地不會同名）；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 場地上類型、營業日（兩邊都轉成資料庫的固定寫法再比，例：週一到週日＝每天）、開始與結束時間都相同、
 *     還沒刪除的時段剛好一個，而且是「Claude 寫入後沒動過」的（版本號還是 1、來源是「Claude 寫入：」的匯入紀錄）：
 *     走 admin_delete_fact 刪除；
 *   - 找不到這個時段、創辦人確認或改過（「仍正確」、改時段、結束都會讓版本號變大）、創辦人自己建的、同樣的時段
 *     不只一個：整包不寫（要先查清楚，免得對的加進去、錯的還在）；已經刪掉的：不動（只回報數量）。
 */
export interface BundleSessionRemoval {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 現在的時段類型（建錯的那一筆） */
  session_type: SessionType;
  /** 現在的營業日：資料庫 recurrence 欄位的 JSON（例 {"kind":"daily","except_byday":[1]}；寫法要是資料庫認得的） */
  recurrence: Record<string, unknown>;
  /** 現在的開始時間 'HH:MM'（沒有填就是 null） */
  opens_at: string | null;
  /** 現在的結束時間 'HH:MM'（沒有填就是 null） */
  closes_at: string | null;
  /** 刪除原因（admin_delete_fact 的 p_reason，1–200 字；稽核紀錄看得到，不印到公開的 Actions 紀錄） */
  reason: string;
}

/**
 * 別名補充：把官方資料裡的其他叫法加進場地的別名（搜尋用）。伺服器的做法（apply-bundles.sql vl_apply_aliases）：
 *   - 用名稱＋行政區找場地；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 原本的別名後面接上 add 裡還沒有的（臺／台、全形半形當成一樣，和搜尋的比對相同；原本的順序、簡介都不動），
 *     走 admin_update_venue_about；全部都已經有了：不動；加完超過 20 個（資料庫上限）：整包不寫。
 */
export interface BundleAlias {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 要加的別名（1–10 個；每個 1–100 字，不能有逗號、頓號、分號、換行：匯入匯出用這些符號切別名） */
  add: string[];
  /** 依據（例：經濟部「夜市資料」的市集特色寫「六合觀光夜市位於本市新興區六合二路」）；寫進稽核紀錄 */
  basis: string;
}

/**
 * 簡介更新：場地頁名稱下方的說明（現況：改建中、快要停用、中繼市場）。伺服器的做法（apply-bundles.sql
 * vl_apply_descriptions，在別名補充之後、管理單位與電話之前）：
 *   - 用名稱＋行政區找場地；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 簡介還是 from：走 admin_update_venue_about 換成 to（別名照原本的送；來源、可信度、確認時間、狀態都不動）；
 *     已經是 to：不動；是別的內容（創辦人寫過）：以資料庫的為準，不動（只回報數量）。
 */
export interface BundleDescription {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 現在的簡介（資料庫還是這個才改）；沒有簡介寫 null */
  from: string | null;
  /** 新的簡介（1–300 字、一段、不能有電話、信箱、網址；要寫是哪一年的消息）；拿掉簡介寫 null */
  to: string | null;
  /** 公布這件事的網頁網址；寫進稽核紀錄（場地頁不列簡介的出處） */
  url: string;
  /** 依據（例：市場處哪一天的公告、原文怎麼寫）；寫進稽核紀錄 */
  basis: string;
}

/** 攤位清單的種類（資料庫 stall_list_kind）：items＝逐攤營業項目（每一攤賣什麼）；categories＝分類攤數（蔬菜幾攤） */
export const STALL_LIST_KINDS = ['items', 'categories'] as const;
export type StallListKind = (typeof STALL_LIST_KINDS)[number];

/** 攤位清單裡一個場地的清單（admin_put_stall_lists 的一筆；場地用名稱＋行政區找） */
export interface BundleStallListVenue {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 清單上有營業項目的攤數（逐攤清單＝各項攤數加總；分類攤數＝總計，可以比各分類加總多） */
  total_stalls: number;
  /** 清單上標成空攤的攤數；清單沒寫就是 null */
  vacant_stalls: number | null;
  /**
   * [營業項目原文, 攤數]：1–1000 種。原文 1–40 字、前後不能有空白、不能有換行；
   * 寫法只差臺／台、全半形、空白標點的算同一項（伺服器用 normalize_zh 比對），要先合併成一項
   */
  items: [string, number][];
}

/**
 * 攤位清單（一組＝一份資料集）。伺服器的做法（apply-bundles.sql vl_apply_stall_lists）：
 *   - 每個場地用名稱（normalize_zh，臺／台互通）＋行政區找（同一區沒刪除的場地不會同名）；
 *     刪掉、合併的：不動（只回報數量）；找不到：整包不寫；
 *   - 找到的一次交給 admin_put_stall_lists：同一個場地、同一份資料集（網址）已經有清單時，內容一樣的不動、
 *     不一樣的整份換掉；沒有的新增。資料來源一組建一筆（真的有寫入才建）。
 */
export interface BundleStallList {
  /** 資料來源（只收政府開放資料、官方網站、管理／主辦單位公告，一定要附網址；網址也用來認出同一份資料集） */
  source: ImportSource;
  /** 清單種類 */
  kind: StallListKind;
  /** 清單是不是涵蓋整個場地（完整的逐攤清單才能說「清冊上沒有人賣」） */
  is_complete: boolean;
  /** 清單的資料日期 'YYYY-MM-DD'（資料集標示的日期，不是抓下來的日期；不能晚於寫入包的產生日期） */
  as_of: string;
  /** 每個場地一份清單（1–200 個） */
  venues: BundleStallListVenue[];
}

/** 招商裡一個場地的招商（admin_put_recruitments 的一筆；場地用名稱＋行政區找） */
export interface BundleRecruitmentVenue {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /**
   * 招商內容：欄位和 App「新增招商」送出的相同（RecruitmentPayload；伺服器 private.parse_recruitment_input），
   * 每個欄位都要寫，沒有的寫 null（應備文件沒有寫 []）。截止時間的日期要等於報名結束日（App 的表單也是這樣存）。
   */
  recruitment: RecruitmentPayload;
  /**
   * 要換掉的那一筆招商當初寫的公告網址（沒有就不寫這個鍵＝新增一筆）。這個場地從那份公告寫的招商（還沒有人確認或
   * 改過的）整筆換成上面的內容與這一組的來源。空攤都租出去了：換成狀態 full（已額滿）。公告網址沒變（同一頁更新內容）
   * 也可以寫，和這一組的 source.url 相同。
   */
  replaces?: string;
}

/**
 * 招商（一組＝一份公告）。伺服器的做法（apply-bundles.sql vl_apply_recruitments）：
 *   - 每個場地用名稱（normalize_zh，臺／台互通）＋行政區找；刪掉、合併的：不動（只回報數量）；找不到：整包不寫；
 *   - 找到的一次交給 admin_put_recruitments：同一個場地已經有內容完全一樣的招商（沒刪除的）就不寫，其他新增
 *     （一律待驗證、沒有確認時間）。資料來源一組建一筆（真的有寫入才建）；
 *   - 場地有寫 replaces：不新增，把這個場地從那份公告寫的招商換掉。找不到那一筆、不只一筆、創辦人確認或改過、
 *     場地已經有另一筆一樣的：整包不寫（悄悄略過的話，舊的會一直掛著）。
 */
export interface BundleRecruitmentNotice {
  /** 公告（只收政府開放資料、官方網站、管理／主辦單位公告，一定要附網址） */
  source: ImportSource;
  /** 每個場地一筆招商（1–200 個） */
  venues: BundleRecruitmentVenue[];
}

/** 一段休市（admin_put_closures 的一段）；最後一天含當天，只休一天就寫同一天 */
export interface BundleClosurePeriod {
  /** 第一天 'YYYY-MM-DD' */
  first_day: string;
  /** 最後一天 'YYYY-MM-DD'；一定要寫 */
  last_day: string;
  /** 原因：公告有寫才寫春節、整修…，沒寫就是 other（場地頁只寫「休市」），不自己猜是哪個節日 */
  reason: ClosureReason;
  /** 公開說明（場地頁「近期休市」看得到）；沒有寫 null。同一組各段寫同一句時，場地頁只寫一次 */
  note: string | null;
}

/** 休市裡的一個場地（用名稱＋行政區找） */
export interface BundleClosureVenue {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
}

/**
 * 休市（一組＝同一份公告裡日期完全相同的幾個場地）。伺服器的做法（apply-bundles.sql vl_apply_closures）：
 *   - 每個場地用名稱（normalize_zh，臺／台互通）＋行政區找；刪掉、合併的：不動（只回報數量）；找不到：整包不寫；
 *   - 找到的一次交給 admin_put_closures：已經有同一段的不寫；和還沒結束的休市重疊、日期不一樣的那一段不寫（回報第幾組
 *     第幾個場地第幾段）；寫入時已經過了的不寫；其他新增。資料來源一組建一筆（真的有寫入才建）。
 */
export interface BundleClosureNotice {
  /** 公告（只收政府開放資料、官方網站、管理／主辦單位公告，一定要附網址） */
  source: ImportSource;
  /** 這一組每個場地都休的日期（1–60 段，彼此不能重疊） */
  periods: BundleClosurePeriod[];
  /** 日期相同的場地（1–200 個） */
  venues: BundleClosureVenue[];
}

/**
 * 地址改正：場地搬家、名冊地址不是場地所在時，把地址改成官方資料寫的。伺服器的做法（apply-bundles.sql
 * vl_apply_addresses，在位置確認、分類調整、類型調整之後，別名補充、行政區指定之前）：
 *   - 用名稱＋行政區找場地（同一區沒刪除的場地不會同名）；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 地址（臺／台、全形半形、空白標點當成一樣，和搜尋的比對相同）是 from：走 admin_fix_venue_typo 改成 to；
 *     已經是 to：不動；是別的地址（創辦人改過）或沒有地址（只改錯字不能從沒有改成有）：不動（只回報數量）。
 */
export interface BundleAddress {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地。同一包有位置確認把場地搬到別區時，寫搬過去的區 */
  district_code: string;
  /** 現在的地址（當初寫入的；資料庫還是這個才改） */
  from: string;
  /** 新的地址（1–200 字，前後不能有空白、不能換行） */
  to: string;
  /** 依據（例：觀光署觀光資訊資料庫寫的地址、門牌檔有這個門牌、底圖的市場標示在這裡）；寫進稽核紀錄 */
  basis: string;
}

/** 歇業註記收的來源種類：直接寫入收的三種，再加新聞報導（見檔頭） */
export type ClosedSourceKind = 'gov_open_data' | 'official_site' | 'organizer_notice' | 'news';

/** 憑什麼說它歇業：場地頁「資料來源」會列出來，讓人能自己點開查證 */
export interface ClosedVenueSource {
  kind: ClosedSourceKind;
  /** 公告或報導的標題（1–200 字） */
  title: string;
  /** 發布單位（≤100 字）；政府開放資料要寫發布機關、新聞要寫是哪一家媒體，其他沒有寫 null */
  publisher: string | null;
  /** 一定要有，https:// 開頭 */
  url: string;
}

/** 歇業註記要改成的狀態：暫停營業（之後會再開）、恢復營業。沒寫＝已歇業 */
export type ClosedVenueTarget = 'temporarily_closed' | 'published';

/**
 * 歇業註記：把已經結束營業的公開場地標成「已歇業」；寫了 to 的是「暫停營業」或「恢復營業」。伺服器的做法
 * （apply-bundles.sql vl_apply_closed，在招商之後、行政區指定之前）：
 *   - 用名稱＋行政區找場地（同一區沒刪除的場地不會同名）；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 已經公開過、還沒有人查證過的：走 admin_mark_venue_closed（已歇業）或 admin_mark_venue_paused（暫停、恢復營業），
 *     資料來源換成這裡的 source（可信度、確認時間、名稱、位置、營業時段都不動；標錯了創辦人也能在 App「下架」畫面恢復營業）；
 *   - 已經是要改成的狀態、還是草稿、有人查證過（以查證的為準）：不動（只回報數量）。
 */
export interface BundleClosedVenue {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 暫停營業或恢復營業才寫；已歇業不寫這個鍵（之前的寫入包格式不變） */
  to?: ClosedVenueTarget;
  source: ClosedVenueSource;
  /** 依據（例：哪一天結束營業、哪一天動工拆除、報導怎麼寫、官方名冊還有沒有列）；寫進稽核紀錄 */
  basis: string;
}

/**
 * 管理單位與電話：把場地空白的管理單位、電話補上。伺服器的做法（apply-bundles.sql vl_apply_contacts，
 * 在別名補充之後、攤位清單之前）：
 *   - 用名稱＋行政區找場地（同一區沒刪除的場地不會同名）；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 兩個都是空白，或已經有的和這裡寫的一樣：走 admin_fill_venue_contact 把空白的補上（可信度、確認時間、來源都不動）；
 *   - 要補的都已經有了、已經有不同的管理單位或電話（創辦人填過）、有人查證過、已歇業：不動（只回報數量）；
 *   - 有寫 from_phone 的＝改正之前寫入包寫錯的電話：現在的電話剛好是 from_phone、而且是寫入包寫的、之後沒有人動過，才走
 *     admin_correct_venue_phone 換成 contact_phone；管理單位要和現有的一樣；其他情形不動（只回報數量）。
 */
export interface BundleContact {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地；電話的區碼也用它核對 */
  district_code: string;
  /** 管理單位的全名（例：臺北市市場處、羅東鎮公所）：場地頁顯示，讓攤販知道電話是打給誰 */
  manager_org: string;
  /** 管理單位公開的一支電話，要是統一寫法（04-722-2151）；沒有電話、只補管理單位寫 null。手機不收 */
  contact_phone: string | null;
  /** 選填：之前的寫入包寫錯的那一支（統一寫法）；有寫就是把它改成 contact_phone，不是補空白 */
  from_phone?: string;
  /** 公布這支電話（或管理單位）的網頁或資料集網址；寫進稽核紀錄 */
  url: string;
  /** 依據（例：市場處網站的市場頁寫的電話、公所總機名單的電話）；寫進稽核紀錄 */
  basis: string;
}

/**
 * 攤位費方案結束：把之前寫入包寫的方案結束（同一包的攤位費 CSV 再寫入新的）。伺服器的做法（apply-bundles.sql
 * vl_apply_fee_ends，在 files 之前做）：
 *   - 用名稱＋行政區找場地；找不到：整包不寫；刪掉或合併了：不動（只回報數量）；
 *   - 場地上名稱與品項範圍都相同、現行（或還沒開始）的方案剛好一個，而且是「Claude 寫入後沒動過」的（待驗證、版本號還是
 *     1、來源是「Claude 寫入：」的匯入紀錄）：走 admin_end_fee_plan 結束（有效到昨天；今天才開始的改成軟刪除）；
 *   - 找不到這個方案、創辦人確認、改過或刪掉的、創辦人自己建的、同名的不只一個：整包不寫（刪掉的若只是略過，
 *     同一包的攤位費 CSV 又會把它寫回來）；已經結束的：不動（只回報數量）。
 */
export interface BundleFeeEnd {
  /** 場地名稱（和正式資料庫的名稱相同） */
  name: string;
  /** 場地所在的行政區（內政部 8 碼）：和名稱一起找場地 */
  district_code: string;
  /** 現在的方案名稱（1–60 字，和資料庫一字不差） */
  plan_label: string;
  /** 現在的品項範圍代碼（any 不限、food 食品、non_food 非食品、drink 飲料、other 其他） */
  goods_scope: GoodsScope;
  /** 為什麼結束（1–200 字；寫進稽核紀錄，例：市場處 2027-01-05 版空攤明細表沒有這一種了） */
  reason: string;
}

export interface WriteBundle {
  format: typeof BUNDLE_FORMAT;
  id: string;
  label: string;
  /** 產生日期（台灣日期；營業時段、攤位費用來擋已結束的列） */
  made_on: string;
  /** 寫入後發佈這包新建的場地與確認了位置的場地（位置是估計的不發佈，留在草稿；合法性未查證的照樣發佈，ADR-0021） */
  publish: boolean;
  /**
   * 要換掉的舊草稿（場地名稱）：同名、在這包同名場地 150 公尺內、從 CSV 匯入後沒改過、資料來源不是政府開放資料、
   * 沒有任何營業時段等資料的草稿，先刪掉再由這包重建（例：2026-12-06 來源選錯、少了授權標示的 2 個場地）。
   * 條件不符的不刪（apply-bundles.sql 檢查並回報）。
   */
  replace_drafts: string[];
  /** 要匯入的檔案；只有位置確認、分類調整等其他段落的寫入包可以是空的 */
  files: BundleFile[];
  /** 位置確認（沒有就不寫這個鍵：舊的寫入包格式不變） */
  locations?: BundleLocation[];
  /** 分類調整（沒有就不寫這個鍵：舊的寫入包格式不變） */
  legal_bases?: BundleLegalBasis[];
  /** 類型調整（沒有就不寫這個鍵：舊的寫入包格式不變） */
  venue_kinds?: BundleVenueKind[];
  /** 行政區指定（沒有就不寫這個鍵：舊的寫入包格式不變） */
  districts?: BundleDistrict[];
  /** 營業時段刪除（沒有就不寫這個鍵：舊的寫入包格式不變） */
  session_removals?: BundleSessionRemoval[];
  /** 別名補充（沒有就不寫這個鍵：舊的寫入包格式不變） */
  aliases?: BundleAlias[];
  /** 簡介更新（沒有就不寫這個鍵：舊的寫入包格式不變） */
  descriptions?: BundleDescription[];
  /** 攤位清單（沒有就不寫這個鍵：舊的寫入包格式不變） */
  stall_lists?: BundleStallList[];
  /** 招商（沒有就不寫這個鍵：舊的寫入包格式不變） */
  recruitments?: BundleRecruitmentNotice[];
  /** 休市（沒有就不寫這個鍵：舊的寫入包格式不變） */
  closures?: BundleClosureNotice[];
  /** 地址改正（沒有就不寫這個鍵：舊的寫入包格式不變） */
  addresses?: BundleAddress[];
  /** 歇業註記（沒有就不寫這個鍵：舊的寫入包格式不變） */
  closed_venues?: BundleClosedVenue[];
  /** 管理單位與電話（沒有就不寫這個鍵：舊的寫入包格式不變） */
  contacts?: BundleContact[];
  /** 攤位費方案結束（沒有就不寫這個鍵：舊的寫入包格式不變） */
  fee_ends?: BundleFeeEnd[];
}

// ---------------------------------------------------------------------------
// 產生
// ---------------------------------------------------------------------------

export interface BundleInputFile {
  /** 轉檔輸出的資料夾名稱（例「1 場地」；資料夾的編號就是匯入順序） */
  folder: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface BundleSpec {
  id: string;
  label: string;
  /** 台灣日期 'YYYY-MM-DD' */
  madeOn: string;
  publish: boolean;
  replaceDrafts: readonly string[];
  /** 不是核對過的政府開放資料集的檔案，要在這裡指定來源（鍵：「資料夾/檔名」或檔名） */
  sources?: Readonly<Record<string, BundleFileSourceForm>>;
  /** 位置確認（BundleLocation）；空的或沒填＝沒有 */
  locations?: readonly BundleLocation[];
  /** 分類調整（BundleLegalBasis）；空的或沒填＝沒有 */
  legalBases?: readonly BundleLegalBasis[];
  /** 類型調整（BundleVenueKind）；空的或沒填＝沒有 */
  venueKinds?: readonly BundleVenueKind[];
  /** 行政區指定（BundleDistrict）；空的或沒填＝沒有 */
  districts?: readonly BundleDistrict[];
  /** 營業時段刪除（BundleSessionRemoval）；空的或沒填＝沒有 */
  sessionRemovals?: readonly BundleSessionRemoval[];
  /** 別名補充（BundleAlias）；空的或沒填＝沒有 */
  aliases?: readonly BundleAlias[];
  /** 簡介更新（BundleDescription）；空的或沒填＝沒有 */
  descriptions?: readonly BundleDescription[];
  /** 攤位清單（BundleStallList）；空的或沒填＝沒有 */
  stallLists?: readonly BundleStallList[];
  /** 招商（BundleRecruitmentNotice）；空的或沒填＝沒有 */
  recruitments?: readonly BundleRecruitmentNotice[];
  /** 休市（BundleClosureNotice）；空的或沒填＝沒有 */
  closures?: readonly BundleClosureNotice[];
  /** 地址改正（BundleAddress）；空的或沒填＝沒有 */
  addresses?: readonly BundleAddress[];
  /** 歇業註記（BundleClosedVenue）；空的或沒填＝沒有 */
  closedVenues?: readonly BundleClosedVenue[];
  /** 管理單位與電話（BundleContact）；空的或沒填＝沒有 */
  contacts?: readonly BundleContact[];
  /** 攤位費方案結束（BundleFeeEnd）；空的或沒填＝沒有 */
  feeEnds?: readonly BundleFeeEnd[];
}

export type BuildResult =
  | { ok: true; bundle: WriteBundle; lines: string[] }
  | { ok: false; problems: string[] };

const KIND_LABEL: Readonly<Record<ImportEntityType, string>> = {
  venues: '場地',
  venue_sessions: '營業時段',
  stall_fee_plans: '攤位費',
};

/** 「1 場地」「12 攤位費」→ 1、12；沒有編號的資料夾排在最後 */
export function folderOrder(folder: string): number {
  const m = /^(\d{1,3})\s/.exec(folder);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/** 檔案的處理順序：資料夾編號 → 資料夾名稱 → 檔名（字碼順序固定，不受系統語系影響） */
export function sortInputFiles<T extends Pick<BundleInputFile, 'folder' | 'fileName'>>(files: readonly T[]): T[] {
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...files].sort(
    (a, b) => folderOrder(a.folder) - folderOrder(b.folder) || cmp(a.folder, b.folder) || cmp(a.fileName, b.fileName),
  );
}

function charCount(s: string): number {
  return Array.from(s).length;
}

function planExtraProblems(p: PreparedImport): string[] {
  const out: string[] = [];
  if (p.plan.ignoredColumns.length > 0) {
    out.push(`有 App 不會匯入的欄位：${p.plan.ignoredColumns.join('、')}（資料會默默不見，請先從轉檔程式拿掉或改名）`);
  }
  if (p.type === 'venues') {
    if (p.plan.mobileRows > 0) {
      out.push(`有 ${p.plan.mobileRows} 列的電話是手機號碼（可能是個人的電話，不能直接寫入；CLAUDE.md §8）`);
    }
    if (p.plan.coarseRows > 0) {
      out.push(`有 ${p.plan.coarseRows} 列的座標小數不到 4 位（位置不夠準，不能直接寫入）`);
    }
  }
  return out;
}

function sourceFor(spec: BundleSpec, folder: string, fileName: string): BundleFileSourceForm | null {
  const given = spec.sources?.[`${folder}/${fileName}`] ?? spec.sources?.[fileName];
  if (given) return given;
  return knownImportSource(fileName) ? initialImportSourceForm(fileName) : null;
}

/**
 * CSV 檔案（轉檔程式的輸出）→ 寫入包。files 的順序不重要（照資料夾編號排）；
 * 只要有一個問題就整包不產生（problems 每一項是一句白話說明）。
 */
export function buildBundle(spec: BundleSpec, files: readonly BundleInputFile[]): BuildResult {
  const problems: string[] = [];
  if (!BUNDLE_ID_RE.test(spec.id) || spec.id.length > BUNDLE_LIMITS.id) {
    problems.push(`寫入包代碼「${spec.id}」不對：要是「日期-英數小寫」，例 20261209-taichung-open-data`);
  }
  const label = spec.label.trim();
  if (!label || charCount(label) > BUNDLE_LIMITS.label) {
    problems.push(`說明要 1–${BUNDLE_LIMITS.label} 個字`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spec.madeOn)) problems.push(`產生日期「${spec.madeOn}」要是 YYYY-MM-DD`);
  // 位置檔是人寫的 JSON：先檢查原本的內容（多打的欄位、不是陣列都要擋），通過了才整理欄位順序
  const rawLocations: unknown = spec.locations ?? [];
  const hasLocations = !(Array.isArray(rawLocations) && rawLocations.length === 0);
  const locationProblems = hasLocations ? checkLocations(rawLocations) : [];
  problems.push(...locationProblems);
  const locations =
    hasLocations && locationProblems.length === 0 ? (rawLocations as BundleLocation[]).map(normalizeLocation) : [];
  // 分類調整檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawLegal: unknown = spec.legalBases ?? [];
  const hasLegal = !(Array.isArray(rawLegal) && rawLegal.length === 0);
  const legalProblems = hasLegal ? checkLegalBases(rawLegal) : [];
  problems.push(...legalProblems);
  const legalBases =
    hasLegal && legalProblems.length === 0 ? (rawLegal as BundleLegalBasis[]).map(normalizeReclass) : [];
  // 類型調整檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawKinds: unknown = spec.venueKinds ?? [];
  const hasKinds = !(Array.isArray(rawKinds) && rawKinds.length === 0);
  const kindProblems = hasKinds ? checkVenueKinds(rawKinds) : [];
  problems.push(...kindProblems);
  const venueKinds =
    hasKinds && kindProblems.length === 0 ? (rawKinds as BundleVenueKind[]).map(normalizeReclass) : [];
  // 行政區指定檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawDistricts: unknown = spec.districts ?? [];
  const hasDistricts = !(Array.isArray(rawDistricts) && rawDistricts.length === 0);
  const districtProblems = hasDistricts ? checkDistricts(rawDistricts) : [];
  problems.push(...districtProblems);
  const districts =
    hasDistricts && districtProblems.length === 0 ? (rawDistricts as BundleDistrict[]).map(normalizeDistrict) : [];
  // 營業時段刪除、別名補充檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawRemovals: unknown = spec.sessionRemovals ?? [];
  const hasRemovals = !(Array.isArray(rawRemovals) && rawRemovals.length === 0);
  const removalProblems = hasRemovals ? checkSessionRemovals(rawRemovals) : [];
  problems.push(...removalProblems);
  const sessionRemovals =
    hasRemovals && removalProblems.length === 0
      ? (rawRemovals as BundleSessionRemoval[]).map(normalizeSessionRemoval)
      : [];
  const rawAliases: unknown = spec.aliases ?? [];
  const hasAliases = !(Array.isArray(rawAliases) && rawAliases.length === 0);
  const aliasProblems = hasAliases ? checkAliases(rawAliases) : [];
  problems.push(...aliasProblems);
  const aliases = hasAliases && aliasProblems.length === 0 ? (rawAliases as BundleAlias[]).map(normalizeAlias) : [];
  // 簡介更新檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawDescriptions: unknown = spec.descriptions ?? [];
  const hasDescriptions = !(Array.isArray(rawDescriptions) && rawDescriptions.length === 0);
  const descriptionProblems = hasDescriptions ? checkDescriptions(rawDescriptions) : [];
  problems.push(...descriptionProblems);
  const descriptions =
    hasDescriptions && descriptionProblems.length === 0
      ? (rawDescriptions as BundleDescription[]).map(normalizeDescription)
      : [];
  // 攤位清單檔是轉檔程式寫的 JSON：同樣先檢查原本的內容（資料日期不能晚於產生日期）
  const rawStall: unknown = spec.stallLists ?? [];
  const hasStall = !(Array.isArray(rawStall) && rawStall.length === 0);
  const stallProblems = hasStall ? checkStallLists(rawStall, spec.madeOn) : [];
  problems.push(...stallProblems);
  const stallLists =
    hasStall && stallProblems.length === 0 ? (rawStall as BundleStallList[]).map(normalizeStallList) : [];
  // 招商檔也是人寫的 JSON：同樣先檢查原本的內容（招商中的報名結束日不能比產生日期早）
  const rawRecruit: unknown = spec.recruitments ?? [];
  const hasRecruit = !(Array.isArray(rawRecruit) && rawRecruit.length === 0);
  const recruitProblems = hasRecruit ? checkRecruitments(rawRecruit, spec.madeOn) : [];
  problems.push(...recruitProblems);
  const recruitments =
    hasRecruit && recruitProblems.length === 0
      ? (rawRecruit as BundleRecruitmentNotice[]).map(normalizeRecruitmentNotice)
      : [];
  // 休市檔也是人寫的 JSON：同樣先檢查原本的內容（已經過了的、年份打錯的不收）
  const rawClosures: unknown = spec.closures ?? [];
  const hasClosures = !(Array.isArray(rawClosures) && rawClosures.length === 0);
  const closureProblems = hasClosures ? checkClosures(rawClosures, spec.madeOn) : [];
  problems.push(...closureProblems);
  const closures =
    hasClosures && closureProblems.length === 0
      ? (rawClosures as BundleClosureNotice[]).map(normalizeClosureNotice)
      : [];
  // 地址改正檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawAddresses: unknown = spec.addresses ?? [];
  const hasAddresses = !(Array.isArray(rawAddresses) && rawAddresses.length === 0);
  const addressProblems = hasAddresses ? checkAddresses(rawAddresses) : [];
  problems.push(...addressProblems);
  const addresses =
    hasAddresses && addressProblems.length === 0 ? (rawAddresses as BundleAddress[]).map(normalizeAddress) : [];
  // 歇業註記檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawClosed: unknown = spec.closedVenues ?? [];
  const hasClosed = !(Array.isArray(rawClosed) && rawClosed.length === 0);
  const closedProblems = hasClosed ? checkClosedVenues(rawClosed) : [];
  problems.push(...closedProblems);
  const closedVenues =
    hasClosed && closedProblems.length === 0 ? (rawClosed as BundleClosedVenue[]).map(normalizeClosedVenue) : [];
  // 管理單位與電話檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawContacts: unknown = spec.contacts ?? [];
  const hasContacts = !(Array.isArray(rawContacts) && rawContacts.length === 0);
  const contactProblems = hasContacts ? checkContacts(rawContacts) : [];
  problems.push(...contactProblems);
  const contacts =
    hasContacts && contactProblems.length === 0 ? (rawContacts as BundleContact[]).map(normalizeContact) : [];
  // 攤位費方案結束檔也是人寫的 JSON：同樣先檢查原本的內容
  const rawFeeEnds: unknown = spec.feeEnds ?? [];
  const hasFeeEnds = !(Array.isArray(rawFeeEnds) && rawFeeEnds.length === 0);
  const feeEndProblems = hasFeeEnds ? checkFeeEnds(rawFeeEnds) : [];
  problems.push(...feeEndProblems);
  const feeEnds =
    hasFeeEnds && feeEndProblems.length === 0 ? (rawFeeEnds as BundleFeeEnd[]).map(normalizeFeeEnd) : [];
  if (
    files.length === 0 &&
    !hasLocations &&
    !hasLegal &&
    !hasKinds &&
    !hasDistricts &&
    !hasRemovals &&
    !hasAliases &&
    !hasDescriptions &&
    !hasStall &&
    !hasRecruit &&
    !hasClosures &&
    !hasAddresses &&
    !hasClosed &&
    !hasContacts &&
    !hasFeeEnds
  ) {
    problems.push(
      '沒有任何 CSV 檔案，也沒有位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束',
    );
  }
  if (files.length > BUNDLE_LIMITS.files) problems.push(`一包最多 ${BUNDLE_LIMITS.files} 個檔案（這次 ${files.length} 個）`);

  const out: BundleFile[] = [];
  const lines: string[] = [];
  const venueNames = new Set<string>();
  for (const f of sortInputFiles(files)) {
    const where = `${f.folder}/${f.fileName}`;
    const fail = (msg: string): void => {
      problems.push(`${where}：${msg}`);
    };
    if (charCount(f.fileName) > BUNDLE_LIMITS.fileName) {
      fail(`檔名最多 ${BUNDLE_LIMITS.fileName} 個字`);
      continue;
    }
    const decoded = decodeCsvBytes(f.bytes);
    if (!decoded.ok) {
      fail(decoded.message);
      continue;
    }
    const prepared = prepareImport('venues', decoded.text, spec.madeOn);
    if (!prepared.ok) {
      fail(prepared.message);
      continue;
    }
    const p = prepared.prepared;
    const issues = preparedIssues(p);
    for (const i of issues) fail(`第 ${i.rowNo} 列「${i.name}」：${i.message}`);
    for (const msg of planExtraProblems(p)) fail(msg);
    const rows = preparedRows(p);
    if (rows.length === 0) fail('沒有可以匯入的列');
    if (rows.length > BUNDLE_LIMITS.rows) fail(`一個檔案最多 ${BUNDLE_LIMITS.rows} 列`);

    const form = sourceFor(spec, f.folder, f.fileName);
    if (!form) {
      fail('不是核對過的政府開放資料集（src/constants/openDataSources.ts），請用 sources 指定這個檔案的資料來源');
      continue;
    }
    const source = checkFileSource(form, p.type);
    if (!source.ok) {
      fail(`資料來源不對：${source.message}`);
      continue;
    }
    if (source.source.kind === 'news') {
      for (const r of rows) {
        const msg = newsNoteProblem({ ...r.raw });
        if (msg) fail(`第 ${r.row_no} 列：${msg}`);
      }
    }
    if (issues.length > 0 || rows.length === 0) continue;

    if (p.type === 'venues') {
      for (const r of p.plan.rows) venueNames.add(r.raw.name);
    }
    out.push({
      entity_type: p.type,
      file_name: f.fileName,
      source: source.source,
      rows: rows.map((r) => ({ ...r, raw: { ...r.raw } }) as BundleRow),
    });
    const estimated = p.type === 'venues' && p.plan.estimatedRows > 0 ? `（位置是估計的 ${p.plan.estimatedRows}）` : '';
    lines.push(`${where}：${KIND_LABEL[p.type]} ${rows.length} 筆${estimated}`);
  }

  const replace = spec.replaceDrafts.map((n) => n.trim()).filter((n) => n.length > 0);
  if (replace.length > BUNDLE_LIMITS.replaceDrafts) problems.push(`要換掉的舊草稿最多 ${BUNDLE_LIMITS.replaceDrafts} 個`);
  for (const name of replace) {
    if (!venueNames.has(name)) problems.push(`要換掉的舊草稿「${name}」不在這包的場地裡（名稱要和 CSV 完全相同）`);
  }
  if (new Set(replace).size !== replace.length) problems.push('要換掉的舊草稿有重複的名稱');

  if (problems.length > 0) return { ok: false, problems };
  if (locations.length > 0) {
    const fixes = locations.filter((l) => l.from !== undefined).length;
    lines.push(`位置確認：${locations.length} 個場地${fixes > 0 ? `（其中 ${fixes} 個改正開放資料原本的座標）` : ''}`);
  }
  if (legalBases.length > 0) lines.push(`分類調整：${legalBases.length} 個場地`);
  if (venueKinds.length > 0) lines.push(`類型調整：${venueKinds.length} 個場地`);
  if (districts.length > 0) lines.push(`行政區指定：${districts.length} 個場地`);
  if (sessionRemovals.length > 0) lines.push(`營業時段刪除：${sessionRemovals.length} 個時段`);
  if (aliases.length > 0) lines.push(`別名補充：${aliases.length} 個場地`);
  if (descriptions.length > 0) {
    const cleared = descriptions.filter((l) => l.to === null).length;
    lines.push(`簡介更新：${descriptions.length} 個場地${cleared > 0 ? `（其中 ${cleared} 個拿掉簡介）` : ''}`);
  }
  if (stallLists.length > 0) {
    const venues = stallLists.reduce((n, g) => n + g.venues.length, 0);
    lines.push(`攤位清單：${stallLists.length} 份資料集、${venues} 個場地`);
  }
  if (recruitments.length > 0) {
    const venues = recruitments.reduce((n, g) => n + g.venues.length, 0);
    const swaps = recruitments.reduce((n, g) => n + g.venues.filter((v) => v.replaces !== undefined).length, 0);
    lines.push(`招商：${recruitments.length} 份公告、${venues} 個場地${swaps > 0 ? `（其中 ${swaps} 個換掉舊的）` : ''}`);
  }
  if (closures.length > 0) {
    const venues = closures.reduce((n, g) => n + g.venues.length, 0);
    const periods = closures.reduce((n, g) => n + g.venues.length * g.periods.length, 0);
    lines.push(`休市：${closures.length} 組、${venues} 個場地、合計 ${periods} 段`);
  }
  if (addresses.length > 0) lines.push(`地址改正：${addresses.length} 個場地`);
  for (const [to, what] of [[undefined, '歇業註記'], ...Object.entries(CLOSED_VENUE_TARGETS)] as const) {
    const n = closedVenues.filter((l) => l.to === to).length;
    if (n > 0) lines.push(`${what}：${n} 個場地`);
  }
  if (contacts.length > 0) {
    const fixes = contacts.filter((c) => c.from_phone !== undefined).length;
    lines.push(
      `管理單位與電話：${contacts.length} 個場地（有電話 ${contacts.filter((c) => c.contact_phone !== null).length}${fixes > 0 ? `，其中改正寫錯的 ${fixes}` : ''}）`,
    );
  }
  if (feeEnds.length > 0) lines.push(`攤位費方案結束：${feeEnds.length} 個方案`);
  return {
    ok: true,
    bundle: {
      format: BUNDLE_FORMAT,
      id: spec.id,
      label,
      made_on: spec.madeOn,
      publish: spec.publish,
      replace_drafts: replace,
      files: out,
      ...(locations.length > 0 ? { locations } : {}),
      ...(legalBases.length > 0 ? { legal_bases: legalBases } : {}),
      ...(venueKinds.length > 0 ? { venue_kinds: venueKinds } : {}),
      ...(districts.length > 0 ? { districts } : {}),
      ...(sessionRemovals.length > 0 ? { session_removals: sessionRemovals } : {}),
      ...(aliases.length > 0 ? { aliases } : {}),
      ...(descriptions.length > 0 ? { descriptions } : {}),
      ...(stallLists.length > 0 ? { stall_lists: stallLists } : {}),
      ...(recruitments.length > 0 ? { recruitments } : {}),
      ...(closures.length > 0 ? { closures } : {}),
      ...(addresses.length > 0 ? { addresses } : {}),
      ...(closedVenues.length > 0 ? { closed_venues: closedVenues } : {}),
      ...(contacts.length > 0 ? { contacts } : {}),
      ...(feeEnds.length > 0 ? { fee_ends: feeEnds } : {}),
    },
    lines,
  };
}

// ---------------------------------------------------------------------------
// 位置確認
// ---------------------------------------------------------------------------

const LOCATION_KEYS = ['name', 'district_code', 'lng', 'lat', 'basis'] as const;
/** 有 from 的位置確認（改正開放資料原本就錯的座標） */
const LOCATION_KEYS_WITH_FROM = [...LOCATION_KEYS, 'from'] as const;
const LNG_LAT_KEYS = ['lng', 'lat'] as const;

/** 內政部鄉鎮市區代碼（8 碼，例 66000020 臺中市東區） */
const DISTRICT_CODE_RE = /^\d{8}$/;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；前後空白不在這裡拿掉——checkLocations 會擋，名稱要和資料庫一字不差 */
function normalizeLocation(l: BundleLocation): BundleLocation {
  const base = { name: l.name, district_code: l.district_code, lng: l.lng, lat: l.lat, basis: l.basis };
  return l.from === undefined ? base : { ...base, from: { lng: l.from.lng, lat: l.from.lat } };
}

/** 位置確認的新位置和 from 最遠可以差多少（公尺）：伺服器用「名稱＋新位置 3 公里內」找場地，超過就找不到、整包不寫 */
const LOCATION_FROM_MAX_M = 3000;

/** from 的結構：剛好 {lng, lat} 兩個數字 */
function lngLatObjectProblem(v: unknown): string | null {
  return isObject(v) && sameKeys(v, LNG_LAT_KEYS) ? coordProblem(v.lng, v.lat, 0) : '要是 {lng, lat}';
}

/**
 * 經緯度在臺灣、小數 minDecimals–6 位（資料庫存 6 位）。新位置至少 4 位（不夠準）；
 * from 是資料庫印出來的座標，尾數的 0 會不見（例 25.036000 印成 25.036），所以 from 不設下限。
 */
function coordProblem(lng: unknown, lat: unknown, minDecimals: number): string | null {
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    !isInTaiwanBounds(lng, lat)
  ) {
    return '的經緯度不在臺灣（經度 118–122.5、緯度 21.5–26.5）';
  }
  if ([lng, lat].some((n) => decimals(n) < minDecimals || decimals(n) > 6)) {
    return minDecimals > 0
      ? `的經緯度小數要 ${minDecimals}–6 位（不到 ${minDecimals} 位不夠準；超過 6 位伺服器也只存 6 位）`
      : '的經緯度小數最多 6 位（資料庫只存 6 位，多的比不到）';
  }
  return null;
}

/** 小數 6 位相同（和伺服器 round(…, 6) 的比法一樣） */
function sameAt6(a: number, b: number): boolean {
  return Math.round(a * 1e6) === Math.round(b * 1e6);
}

/** JSON 數字的小數位數；科學記號（1e-7）當成不合格 */
function decimals(n: number): number {
  const s = String(n);
  if (/e/i.test(s)) return Number.POSITIVE_INFINITY;
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

/**
 * 位置確認的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - 座標：在臺灣範圍內（與資料庫 CHECK 相同），小數 4–6 位（不到 4 位不夠準，和 CSV 匯入的規則相同；
 *     超過 6 位伺服器只存 6 位，「位置一樣」的判斷會和看到的數字不同）。
 *   - 同一個場地只能出現一次（第二次會變成「已經確認過」，看起來像沒做）；伺服器用 normalize_zh 比名稱，
 *     這裡也用同一套正規化（normalizeZh）判斷重複，「臺中」「台中」算同一個。
 *   - from（選填）：{lng, lat}，小數最多 6 位；不能和新位置一樣（沒有要改）；離新位置 3 公里內（伺服器找場地的範圍）。
 */
export function checkLocations(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.locations) {
    return [`locations 要是 1–${BUNDLE_LIMITS.locations} 個位置確認`];
  }
  const p: string[] = [];
  const names = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `locations[${i}]`;
    if (!isObject(l) || !(sameKeys(l, LOCATION_KEYS) || sameKeys(l, LOCATION_KEYS_WITH_FROM))) {
      p.push(`${at} 的欄位要剛好是 ${LOCATION_KEYS.join('、')}（改正原本就錯的座標再加 from）`);
      return;
    }
    const { name, lng, lat } = l;
    if (typeof name !== 'string' || !name || name.trim() !== name || charCount(name) > BUNDLE_LIMITS.name) {
      p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    } else if (names.has(normalizeZh(name))) {
      p.push(`${at}.name「${name}」重複了（同一個場地只能確認一次）`);
    } else {
      names.add(normalizeZh(name));
    }
    if (typeof l.district_code !== 'string' || !DISTRICT_CODE_RE.test(l.district_code)) {
      p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    }
    const coord = coordProblem(lng, lat, 4);
    if (coord) p.push(`${at} ${coord}`);
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫位置依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
    if ('from' in l) {
      const from = l.from;
      const fromProblem = lngLatObjectProblem(from);
      if (fromProblem) {
        p.push(`${at}.from ${fromProblem}`);
      } else if (
        isObject(from) &&
        typeof from.lng === 'number' &&
        typeof from.lat === 'number' &&
        typeof lng === 'number' &&
        typeof lat === 'number' &&
        !coord
      ) {
        if (sameAt6(from.lng, lng) && sameAt6(from.lat, lat)) {
          p.push(`${at}.from 和新位置一樣（沒有要改，拿掉 from）`);
        } else if (haversineMeters(from.lng, from.lat, lng, lat) > LOCATION_FROM_MAX_M) {
          p.push(`${at}.from 離新位置超過 ${LOCATION_FROM_MAX_M / 1000} 公里（伺服器用新位置找場地，會找不到）`);
        }
      }
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 分類調整、類型調整（同一套規則，只差 from、to 可以填什麼）
// ---------------------------------------------------------------------------

const RECLASS_KEYS = ['name', 'district_code', 'from', 'to', 'basis'] as const;

/** from、to 分開的型別參數：分類調整的 from、to 可以填的值不一樣（公有市場只能當 from），合成一個會讓 to 也收公有市場 */
interface ReclassItem<F extends string, T extends string> {
  name: string;
  district_code: string;
  from: F;
  to: T;
  basis: string;
}

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeReclass<F extends string, T extends string>(l: ReclassItem<F, T>): ReclassItem<F, T> {
  return { name: l.name, district_code: l.district_code, from: l.from, to: l.to, basis: l.basis };
}

interface ReclassRule {
  /** 寫入包裡的鍵 */
  key: 'legal_bases' | 'venue_kinds';
  /** 一包最多幾個 */
  limit: number;
  /** 白話名稱（錯誤訊息用） */
  noun: string;
  /** from、to 可以填的值 */
  allowed: readonly string[];
  /** 有的話：from → to 還要是其中一組（沒有＝allowed 裡任何兩個不同的值都可以） */
  pairs?: readonly (readonly [string, string])[];
  /** from、to 不合規則時的說明（接在「from、to 」後面） */
  allowedHint: string;
}

/**
 * 分類調整、類型調整的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - from、to 只能是 rule.allowed 裡的值，而且不一樣；有 rule.pairs 時，from → to 還要是其中一組。
 *   - 同一個場地（同一區、同名；名稱用 normalizeZh，和伺服器的 normalize_zh 相同）只能出現一次：
 *     第二次會變成「已經改過」，看起來像沒做。
 */
function checkReclass(value: unknown, rule: ReclassRule): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > rule.limit) {
    return [`${rule.key} 要是 1–${rule.limit} 個${rule.noun}`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  const ok = (v: unknown): boolean => typeof v === 'string' && rule.allowed.includes(v);
  const pairOk = (from: unknown, to: unknown): boolean =>
    !rule.pairs || from === to || rule.pairs.some(([f, t]) => f === from && t === to);
  value.forEach((l: unknown, i) => {
    const at = `${rule.key}[${i}]`;
    if (!isObject(l) || !sameKeys(l, RECLASS_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${RECLASS_KEYS.join('、')}`);
      return;
    }
    const { name, district_code: code } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
    if (!codeOk) p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    if (nameOk && codeOk) {
      const key = `${code}|${normalizeZh(name)}`;
      if (seen.has(key)) p.push(`${at}.name「${name}」重複了（同一個場地只能調整一次）`);
      seen.add(key);
    }
    if (!ok(l.from) || !ok(l.to) || !pairOk(l.from, l.to)) {
      p.push(`${at} 的 from、to ${rule.allowedHint}`);
    } else if (l.from === l.to) {
      p.push(`${at} 的 from 和 to 一樣，沒有要改的`);
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫調整的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

/**
 * 分類調整（legal_bases）：from → to 只能是 LEGAL_BASIS_RECLASSIFICATIONS 其中一種（admin_reclassify_legal_basis
 * 只收這幾種；其他合法性的修改是實質變更，要有人確認）。
 */
export function checkLegalBases(value: unknown): string[] {
  return checkReclass(value, {
    key: 'legal_bases',
    limit: BUNDLE_LIMITS.legalBases,
    noun: '分類調整',
    allowed: [...new Set(LEGAL_BASIS_RECLASSIFICATIONS.flat())],
    pairs: LEGAL_BASIS_RECLASSIFICATIONS,
    allowedHint: `只能是 ${LEGAL_BASIS_RECLASSIFICATIONS.map(([f, t]) => `${f}→${t}`).join('、')}（公有市場、合法夜市、攤販集中區只限待驗證的場地；其他合法性的修改要有人確認，用 App「修改基本資料」）`,
  });
}

/** 類型調整（venue_kinds）：from、to 是任何一種場地類型的代碼（admin_reclassify_venue_kind 用資料庫 enum 檢查） */
export function checkVenueKinds(value: unknown): string[] {
  return checkReclass(value, {
    key: 'venue_kinds',
    limit: BUNDLE_LIMITS.venueKinds,
    noun: '類型調整',
    allowed: VENUE_KIND_CODES,
    allowedHint: `要是場地類型的代碼（${VENUE_KIND_CODES.join('、')}）`,
  });
}

// ---------------------------------------------------------------------------
// 行政區指定
// ---------------------------------------------------------------------------

const DISTRICT_KEYS = ['name', 'from', 'to', 'basis'] as const;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeDistrict(l: BundleDistrict): BundleDistrict {
  return { name: l.name, from: l.from, to: l.to, basis: l.basis };
}

/**
 * 行政區指定的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - from、to 是 8 碼的鄉鎮市區代碼，而且不一樣（一樣＝沒有要改的，伺服器的 RPC 也會擋）。
 *     to 是不是場地位置 2 公里內的區、那一區有沒有同名場地，要連資料庫才知道，由伺服器判斷。
 *   - 同一個場地（同一個 from、同名；名稱用 normalizeZh，和伺服器的 normalize_zh 相同）只能出現一次：
 *     第二次會變成「已經在新的區」，看起來像沒做。
 */
export function checkDistricts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.districts) {
    return [`districts 要是 1–${BUNDLE_LIMITS.districts} 個行政區指定`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `districts[${i}]`;
    if (!isObject(l) || !sameKeys(l, DISTRICT_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${DISTRICT_KEYS.join('、')}`);
      return;
    }
    const { name, from, to } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const fromOk = typeof from === 'string' && DISTRICT_CODE_RE.test(from);
    const toOk = typeof to === 'string' && DISTRICT_CODE_RE.test(to);
    if (!fromOk || !toOk) p.push(`${at} 的 from、to 要是 8 碼的行政區代碼`);
    else if (from === to) p.push(`${at} 的 from 和 to 一樣，沒有要改的`);
    if (nameOk && fromOk) {
      const key = `${from}|${normalizeZh(name)}`;
      if (seen.has(key)) p.push(`${at}.name「${name}」重複了（同一個場地只能指定一次）`);
      seen.add(key);
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫指定的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 營業時段刪除
// ---------------------------------------------------------------------------

const SESSION_REMOVAL_KEYS = [
  'name',
  'district_code',
  'session_type',
  'recurrence',
  'opens_at',
  'closes_at',
  'reason',
] as const;

/** 'HH:MM'（00:00–23:59；和資料庫 time 欄位比對，秒數一律 0） */
const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** 資料庫營業日的 kind（public.is_valid_recurrence 認得的五種；其他欄位對不對由伺服器檢查） */
const RECURRENCE_KINDS: readonly string[] = ['weekly', 'daily', 'lunar_monthly', 'irregular', 'unknown'];

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeSessionRemoval(l: BundleSessionRemoval): BundleSessionRemoval {
  return {
    name: l.name,
    district_code: l.district_code,
    session_type: l.session_type,
    recurrence: l.recurrence,
    opens_at: l.opens_at,
    closes_at: l.closes_at,
    reason: l.reason,
  };
}

/** 鍵排好順序的 JSON（判斷兩個營業日是不是同一個：資料庫的 jsonb 比對也不管鍵的順序） */
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (isObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/**
 * 營業時段刪除的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - session_type 是時段類型的代碼；recurrence 是資料庫營業日的 JSON 物件（kind 是 weekly／daily／lunar_monthly／
 *     irregular／unknown；其他欄位由伺服器的 is_valid_recurrence 檢查，對不上那個時段伺服器會整包不寫）；
 *     opens_at、closes_at 是 'HH:MM' 或 null。
 *   - reason 要寫（去頭尾空白後 1–200 字，和 admin_delete_fact 相同）：稽核紀錄看得到為什麼刪。
 *   - 同一個時段（同一區、同名、類型、營業日、時間都相同）只能出現一次：第二次會找不到，整包不寫。
 */
export function checkSessionRemovals(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.sessionRemovals) {
    return [`session_removals 要是 1–${BUNDLE_LIMITS.sessionRemovals} 個營業時段刪除`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `session_removals[${i}]`;
    if (!isObject(l) || !sameKeys(l, SESSION_REMOVAL_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${SESSION_REMOVAL_KEYS.join('、')}`);
      return;
    }
    const { name, district_code: code, session_type: type, recurrence, opens_at: opens, closes_at: closes } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
    if (!codeOk) p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    const typeOk = typeof type === 'string' && (SESSION_TYPE_CODES as readonly string[]).includes(type);
    if (!typeOk) p.push(`${at}.session_type 要是時段類型的代碼（${SESSION_TYPE_CODES.join('、')}）`);
    const recOk = isObject(recurrence) && typeof recurrence.kind === 'string' && RECURRENCE_KINDS.includes(recurrence.kind);
    if (!recOk) p.push(`${at}.recurrence 要是資料庫營業日的 JSON 物件（kind 是 ${RECURRENCE_KINDS.join('、')}）`);
    const timeOk = (t: unknown): boolean => t === null || (typeof t === 'string' && HHMM_RE.test(t));
    if (!timeOk(opens) || !timeOk(closes)) p.push(`${at} 的 opens_at、closes_at 要是 'HH:MM' 或 null`);
    if (typeof l.reason !== 'string' || !l.reason.trim() || charCount(l.reason.trim()) > BUNDLE_LIMITS.reason) {
      p.push(`${at}.reason 要寫刪除原因（1–${BUNDLE_LIMITS.reason} 個字）`);
    }
    if (nameOk && codeOk && typeOk && recOk) {
      const key = [code, normalizeZh(name), type, canonicalJson(recurrence), String(opens), String(closes)].join('|');
      if (seen.has(key)) p.push(`${at} 重複了（同一個時段只能刪一次）`);
      seen.add(key);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 攤位費方案結束
// ---------------------------------------------------------------------------

const FEE_END_KEYS = ['name', 'district_code', 'plan_label', 'goods_scope', 'reason'] as const;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeFeeEnd(l: BundleFeeEnd): BundleFeeEnd {
  return {
    name: l.name,
    district_code: l.district_code,
    plan_label: l.plan_label,
    goods_scope: l.goods_scope,
    reason: l.reason,
  };
}

/**
 * 攤位費方案結束的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - plan_label 要和資料庫的方案名稱一字不差（資料庫存的是去頭尾空白、最多 60 字的樣子）；goods_scope 是品項範圍的代碼。
 *   - reason 要寫（1–200 字）：稽核紀錄看得到為什麼結束。
 *   - 同一個方案（同一區、同名、方案名稱、品項範圍都相同）只能出現一次：第二次會變成「已經結束了」，看起來像沒做。
 */
export function checkFeeEnds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.feeEnds) {
    return [`fee_ends 要是 1–${BUNDLE_LIMITS.feeEnds} 個攤位費方案結束`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `fee_ends[${i}]`;
    if (!isObject(l) || !sameKeys(l, FEE_END_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${FEE_END_KEYS.join('、')}`);
      return;
    }
    const { name, district_code: code, plan_label: label, goods_scope: scope } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
    if (!codeOk) p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    const labelOk = isTidyText(label, FEE_PLAN_LIMITS.planLabel);
    if (!labelOk) p.push(`${at}.plan_label 要是 1–${FEE_PLAN_LIMITS.planLabel} 個字的方案名稱（和資料庫一字不差、前後不能有空白）`);
    const scopeOk = typeof scope === 'string' && (GOODS_SCOPE_ORDER as readonly string[]).includes(scope);
    if (!scopeOk) p.push(`${at}.goods_scope 要是品項範圍的代碼（${GOODS_SCOPE_ORDER.join('、')}）`);
    if (typeof l.reason !== 'string' || !l.reason.trim() || charCount(l.reason.trim()) > BUNDLE_LIMITS.reason) {
      p.push(`${at}.reason 要寫結束原因（1–${BUNDLE_LIMITS.reason} 個字）`);
    }
    if (nameOk && codeOk && labelOk && scopeOk) {
      const key = [code, normalizeZh(name), scope, label].join('|');
      if (seen.has(key)) p.push(`${at} 重複了（同一個方案只能結束一次）`);
      seen.add(key);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 別名補充
// ---------------------------------------------------------------------------

const ALIAS_KEYS = ['name', 'district_code', 'add', 'basis'] as const;

/** 匯入匯出用來切別名的符號（admin_update_venue_about 也擋）：逗號、頓號、分號、換行、tab */
const ALIAS_SEPARATOR_RE = /[,、;；，\r\n\t]/;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeAlias(l: BundleAlias): BundleAlias {
  return { name: l.name, district_code: l.district_code, add: [...l.add], basis: l.basis };
}

/**
 * 別名補充的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - add 是 1–10 個別名：每個 1–100 字、前後不能有空白、不能有切別名的符號、不能和場地名稱相同、不能重複
 *     （臺／台、全形半形當成一樣，和搜尋的比對相同）。場地原本就有的別名伺服器會略過，不算錯。
 *   - 同一個場地（同一區、同名）只能出現一次：要加的別名寫在同一項。
 */
export function checkAliases(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.aliases) {
    return [`aliases 要是 1–${BUNDLE_LIMITS.aliases} 個別名補充`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `aliases[${i}]`;
    if (!isObject(l) || !sameKeys(l, ALIAS_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${ALIAS_KEYS.join('、')}`);
      return;
    }
    const { name, district_code: code, add } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
    if (!codeOk) p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    if (nameOk && codeOk) {
      const key = `${code}|${normalizeZh(name)}`;
      if (seen.has(key)) p.push(`${at}.name「${name}」重複了（同一個場地的別名寫在同一項）`);
      seen.add(key);
    }
    if (!Array.isArray(add) || add.length === 0 || add.length > BUNDLE_LIMITS.aliasAdds) {
      p.push(`${at}.add 要是 1–${BUNDLE_LIMITS.aliasAdds} 個別名`);
    } else {
      const own = new Set<string>();
      add.forEach((a: unknown, j) => {
        if (typeof a !== 'string' || !a || a.trim() !== a || charCount(a) > BUNDLE_LIMITS.alias) {
          p.push(`${at}.add[${j}] 要是 1–${BUNDLE_LIMITS.alias} 個字（前後不能有空白）`);
        } else if (ALIAS_SEPARATOR_RE.test(a)) {
          p.push(`${at}.add[${j}]「${a}」不能有逗號、頓號、分號、換行（匯入匯出用這些符號切別名）`);
        } else if (typeof name === 'string' && normalizeZh(a) === normalizeZh(name)) {
          p.push(`${at}.add[${j}]「${a}」和場地名稱一樣，不用當別名`);
        } else if (own.has(normalizeZh(a))) {
          p.push(`${at}.add[${j}]「${a}」重複了（臺／台、全形半形當成一樣）`);
        } else {
          own.add(normalizeZh(a));
        }
      });
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫別名的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 攤位清單
// ---------------------------------------------------------------------------

const STALL_LIST_KEYS = ['source', 'kind', 'is_complete', 'as_of', 'venues'] as const;
const STALL_VENUE_KEYS = ['name', 'district_code', 'total_stalls', 'vacant_stalls', 'items'] as const;
const SOURCE_KEYS = ['kind', 'title', 'publisher', 'url'] as const;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；內容不在這裡改——checkStallLists 會擋沒整理好的 */
function normalizeStallList(g: BundleStallList): BundleStallList {
  return {
    source: { kind: g.source.kind, title: g.source.title, publisher: g.source.publisher, url: g.source.url },
    kind: g.kind,
    is_complete: g.is_complete,
    as_of: g.as_of,
    venues: g.venues.map((v) => ({
      name: v.name,
      district_code: v.district_code,
      total_stalls: v.total_stalls,
      vacant_stalls: v.vacant_stalls,
      items: v.items.map(([label, n]) => [label, n] as [string, number]),
    })),
  };
}

/**
 * 換行等控制字元（C0、DEL、C1，加上行／段落分隔符 U+2028／U+2029）。資料庫用 [[:cntrl:]] 擋，
 * 那個字元類別涵蓋的範圍隨資料庫語系不同；這裡從嚴，寫入包過得了這關，伺服器就不會擋。
 */
function hasControlChar(s: string): boolean {
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

/** min–5000 的整數（攤數；與資料庫相同） */
function isStallCount(v: unknown, min: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= BUNDLE_LIMITS.stalls;
}

/** 真的有這一天的 'YYYY-MM-DD'（2026-02-30 不算），年份 2000–2099（與資料庫 parse_taipei_date 相同） */
function isRealDate(v: unknown): v is string {
  if (!isDateOnly(typeof v === 'string' ? v : null)) return false;
  const s = v as string;
  const year = Number(s.slice(0, 4));
  // addDays 用 UTC 換算：不存在的日期（2 月 30 日）會進位成別天，和原本的字串不同
  return year >= 2000 && year <= 2099 && addDays(s, 0) === s;
}

/**
 * 攤位清單、招商、休市這種「一組一個來源」的資料來源：規則和檔案的來源相同（App 的檢查＋直接寫入的規則），
 * 而且要寫成整理好的樣子
 */
function groupSourceProblems(src: unknown, at: string): string[] {
  if (!isObject(src) || !sameKeys(src, SOURCE_KEYS)) return [`${at}.source 的欄位要剛好是 ${SOURCE_KEYS.join('、')}`];
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const v = validateImportSource({
    kind: src.kind as ImportSourceForm['kind'],
    title: str(src.title),
    publisher: str(src.publisher),
    url: str(src.url),
  });
  if (!v.ok) return [`${at}.source 不對：${Object.values(v.errors).join(' ')}`];
  const strict = directWriteSourceProblem(v.source);
  if (strict) return [`${at}.source 不對：${strict}`];
  // 伺服器會去頭尾空白再存；網址是認出「同一份資料集」的鍵，寫入包裡就要是存進去的樣子，下一版才比得到
  if (src.title !== v.source.title || src.publisher !== v.source.publisher || src.url !== v.source.url) {
    return [`${at}.source 要寫成整理好的樣子（前後不能有空白；沒有發布單位寫 null）`];
  }
  return [];
}

/**
 * 寫入包用「名稱＋行政區」指到的場地（攤位清單、招商、休市、簡介更新、歇業註記、管理單位與電話）：格式對不對、同一組裡有沒有重複。
 * seen 記同一組已經出現的場地（同一區、名稱正規化後相同＝同一個場地）；dupHint 說明為什麼不能重複。
 */
function venueRefProblems(v: Record<string, unknown>, vat: string, seen: Set<string>, dupHint: string): string[] {
  const p: string[] = [];
  const { name, district_code: code } = v;
  const nameOk =
    typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
  if (!nameOk) p.push(`${vat}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
  const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
  if (!codeOk) p.push(`${vat}.district_code 要是 8 碼的行政區代碼`);
  if (nameOk && codeOk) {
    const key = `${code}|${normalizeZh(name)}`;
    if (seen.has(key)) p.push(`${vat}.name「${name}」重複了（${dupHint}）`);
    seen.add(key);
  }
  return p;
}

/**
 * 攤位清單的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 admin_put_stall_lists 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。madeOn：寫入包的產生日期（資料日期不能比它晚；不知道就不比）。
 *   - 一組＝一份資料集：來源（網址）不能和別組重複——同一份資料集的場地要寫在同一組，不然同一個場地會被寫兩次；
 *   - 同一組裡同一個場地（同一區、名稱正規化後相同）只能出現一次；
 *   - 營業項目：1–40 字、前後不能有空白、不能有換行等控制字元、不能只有標點；寫法只差臺／台、全半形、空白標點的
 *     算重複（伺服器用 normalize_zh 比對，這裡用同一套 normalizeZh）；
 *   - 攤數：逐攤清單的總攤數要等於各項加總；分類攤數的各分類加總不能超過總攤數（有些攤沒有分類）。
 */
export function checkStallLists(value: unknown, madeOn?: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.stallLists) {
    return [`stall_lists 要是 1–${BUNDLE_LIMITS.stallLists} 組攤位清單（一組＝一份資料集）`];
  }
  const p: string[] = [];
  const urls = new Set<string>();
  value.forEach((g: unknown, i) => {
    const at = `stall_lists[${i}]`;
    if (!isObject(g) || !sameKeys(g, STALL_LIST_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${STALL_LIST_KEYS.join('、')}`);
      return;
    }
    const sourceProblems = groupSourceProblems(g.source, at);
    p.push(...sourceProblems);
    if (sourceProblems.length === 0 && isObject(g.source) && typeof g.source.url === 'string') {
      if (urls.has(g.source.url)) p.push(`${at}.source.url 和前面的組重複了（同一份資料集的場地寫在同一組）`);
      urls.add(g.source.url);
    }
    const kindOk = typeof g.kind === 'string' && (STALL_LIST_KINDS as readonly string[]).includes(g.kind);
    if (!kindOk) p.push(`${at}.kind 要是 items（逐攤營業項目）或 categories（分類攤數）`);
    if (typeof g.is_complete !== 'boolean') p.push(`${at}.is_complete 要是 true 或 false（清單是不是涵蓋整個場地）`);
    if (!isRealDate(g.as_of)) p.push(`${at}.as_of 要是真的日期 YYYY-MM-DD（2000–2099 年）`);
    else if (madeOn && g.as_of > madeOn) p.push(`${at}.as_of「${g.as_of}」比產生日期 ${madeOn} 晚（資料日期不能是未來）`);
    const venues = g.venues;
    if (!Array.isArray(venues) || venues.length === 0 || venues.length > BUNDLE_LIMITS.stallListVenues) {
      p.push(`${at}.venues 要是 1–${BUNDLE_LIMITS.stallListVenues} 個場地`);
      return;
    }
    const seen = new Set<string>();
    venues.forEach((v: unknown, j) => {
      const vat = `${at}.venues[${j}]`;
      if (!isObject(v) || !sameKeys(v, STALL_VENUE_KEYS)) {
        p.push(`${vat} 的欄位要剛好是 ${STALL_VENUE_KEYS.join('、')}`);
        return;
      }
      p.push(...venueRefProblems(v, vat, seen, '同一份資料集裡一個場地只有一份清單'));
      const totalOk = isStallCount(v.total_stalls, 1);
      if (!totalOk) p.push(`${vat}.total_stalls 要是 1–${BUNDLE_LIMITS.stalls} 的整數`);
      if (v.vacant_stalls !== null && !isStallCount(v.vacant_stalls, 0)) {
        p.push(`${vat}.vacant_stalls 要是 0–${BUNDLE_LIMITS.stalls} 的整數，清單沒寫就是 null`);
      }
      const items = v.items;
      if (!Array.isArray(items) || items.length === 0 || items.length > BUNDLE_LIMITS.stallItems) {
        p.push(`${vat}.items 要是 1–${BUNDLE_LIMITS.stallItems} 種營業項目`);
        return;
      }
      let sum = 0;
      let itemsOk = true;
      const labels = new Set<string>();
      items.forEach((it: unknown, k) => {
        const iat = `${vat}.items[${k}]`;
        if (!Array.isArray(it) || it.length !== 2 || typeof it[0] !== 'string' || !isStallCount(it[1], 1)) {
          p.push(`${iat} 要寫成 ["營業項目", 攤數]，攤數是 1–${BUNDLE_LIMITS.stalls} 的整數`);
          itemsOk = false;
          return;
        }
        const [label, n] = it as [string, number];
        sum += n;
        if (!label || label.trim() !== label || charCount(label) > BUNDLE_LIMITS.stallLabel || hasControlChar(label)) {
          p.push(`${iat}「${label}」要 1–${BUNDLE_LIMITS.stallLabel} 個字（前後不能有空白、不能有換行等控制字元）`);
          itemsOk = false;
        } else if (normalizeZh(label) === '') {
          p.push(`${iat}「${label}」只有標點或空白`);
          itemsOk = false;
        } else if (labels.has(normalizeZh(label))) {
          p.push(`${iat}「${label}」重複了（寫法只差臺／台、全半形、空白標點也算重複，要合併成一項）`);
          itemsOk = false;
        } else {
          labels.add(normalizeZh(label));
        }
      });
      if (!itemsOk || !totalOk || !kindOk) return;
      const total = v.total_stalls as number;
      if (g.kind === 'items' && sum !== total) {
        p.push(`${vat}：逐攤清單的 total_stalls（${total}）要等於各項攤數加總（${sum}）`);
      }
      if (g.kind === 'categories' && sum > total) {
        p.push(`${vat}：各分類攤數加總（${sum}）比 total_stalls（${total}）多`);
      }
    });
  });
  return p;
}

// ---------------------------------------------------------------------------
// 招商
// ---------------------------------------------------------------------------

const RECRUITMENT_NOTICE_KEYS = ['source', 'venues'] as const;
const RECRUITMENT_VENUE_KEYS = ['name', 'district_code', 'recruitment'] as const;
/** replaces 可有可無：要換掉舊公告寫的那一筆才寫 */
const RECRUITMENT_VENUE_KEYS_WITH_REPLACES = [...RECRUITMENT_VENUE_KEYS, 'replaces'] as const;
/**
 * 招商內容的欄位：和 App 送出的 RecruitmentPayload 一一對應（那邊多一個或少一個欄位，這裡就編譯不過），
 * 也就是伺服器 private.parse_recruitment_input 收的欄位
 */
const RECRUITMENT_FIELDS: Readonly<Record<keyof RecruitmentPayload, true>> = {
  status: true,
  apply_start: true,
  apply_end: true,
  deadline_taipei: true,
  result_announce_taipei: true,
  apply_method: true,
  apply_url: true,
  selection: true,
  quota: true,
  goods_restrictions: true,
  food_safety_req: true,
  required_documents: true,
  contact_note: true,
};
const RECRUITMENT_KEYS = Object.keys(RECRUITMENT_FIELDS);
const RECRUITMENT_TEXT_FIELDS = [
  ['goods_restrictions', '品項限制'],
  ['food_safety_req', '食安要求'],
  ['contact_note', '聯絡說明'],
] as const;
/** 台灣時間 'YYYY-MM-DD HH:MM'（24 小時制；與伺服器 private.parse_taipei_datetime 相同） */
const TAIPEI_DATETIME_RE = /^(\d{4}-\d{2}-\d{2}) (?:[01]\d|2[0-3]):[0-5]\d$/;
/** 招商的日期最多寫到產生日期後幾天：再遠多半是年份打錯（App 的表單也會提醒，寫入包沒有人看，直接擋） */
const RECRUITMENT_FAR_DAYS = 365;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * 文字裡有沒有電話號碼或電子信箱（全形也算）。招商公告常列承辦人的姓名、分機、信箱：那是個人的聯絡方式，
 * 不寫進人人看得到的場地頁（CLAUDE.md §8 的精神；攤販要聯絡就從公告網址看）。
 * 市話、手機拿掉分隔符號後是 0 開頭的 9–10 碼（02-2276-5006、(02)22765006、0912-345-678）。
 */
function hasContactDetail(text: string): boolean {
  const s = toHalfWidth(text);
  return EMAIL_RE.test(s) || /0\d{8,9}/.test(s.replace(/[\s()#‐–—-]/g, ''));
}

/** 'YYYY-MM-DD HH:MM' 的日期部分；格式不對、沒有這一天回傳 null */
function taipeiDatetimeDate(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = TAIPEI_DATETIME_RE.exec(v);
  return m && isRealDate(m[1]) ? m[1] : null;
}

/** 整理好的文字：1–max 字、前後沒有空白、沒有換行等控制字元（伺服器會去頭尾空白再存，寫入包就寫存進去的樣子） */
function isTidyText(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.trim() === v && charCount(v) <= max && !hasControlChar(v);
}

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；內容不在這裡改——checkRecruitments 會擋沒整理好的 */
function normalizeRecruitmentNotice(g: BundleRecruitmentNotice): BundleRecruitmentNotice {
  return {
    source: { kind: g.source.kind, title: g.source.title, publisher: g.source.publisher, url: g.source.url },
    venues: g.venues.map((v) => {
      const r = v.recruitment;
      return {
        name: v.name,
        district_code: v.district_code,
        recruitment: {
          status: r.status,
          apply_start: r.apply_start,
          apply_end: r.apply_end,
          deadline_taipei: r.deadline_taipei,
          result_announce_taipei: r.result_announce_taipei,
          apply_method: r.apply_method,
          apply_url: r.apply_url,
          selection: r.selection,
          quota: r.quota,
          goods_restrictions: r.goods_restrictions,
          food_safety_req: r.food_safety_req,
          required_documents: [...r.required_documents],
          contact_note: r.contact_note,
        },
        ...(v.replaces !== undefined ? { replaces: v.replaces } : {}),
      };
    }),
  };
}

const hasKey = (o: object, k: unknown): boolean => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

/**
 * 一個場地的招商內容（at：例 recruitments[0].venues[1].recruitment）。規則和 App 的表單（validateRecruitmentForm）、
 * 伺服器（private.parse_recruitment_input＋admin_put_recruitments）相同，再嚴格幾條（寫入包不會有人回來改）：
 *   - 截止時間的日期要等於報名結束日（App 的表單也是這樣存；不然「更新這筆」帶入時會改掉其中一個）；
 *   - 招商中一定要有報名結束日，而且不能比產生日期早（已經截止了）；日期不能在產生日期一年以後（年份打錯）；
 *   - 文字要整理好（前後沒有空白、沒有換行）、不能有電話號碼或電子信箱；應備文件不能重複。
 */
function recruitmentProblems(r: unknown, at: string, madeOn?: string): string[] {
  if (!isObject(r) || !sameKeys(r, RECRUITMENT_KEYS)) {
    return [`${at} 的欄位要剛好是 ${RECRUITMENT_KEYS.join('、')}（沒有的寫 null，應備文件沒有寫 []）`];
  }
  const p: string[] = [];
  const status = r.status;
  if (!hasKey(STATUS_PRIORITY, status)) {
    p.push(`${at}.status 要是 ${Object.keys(STATUS_PRIORITY).join('、')} 其中一個`);
  }
  const dateOf = (key: 'apply_start' | 'apply_end'): string | null => {
    const v = r[key];
    if (v === null) return null;
    if (isRealDate(v)) return v;
    p.push(`${at}.${key} 要是真的日期 YYYY-MM-DD（2000–2099 年），沒有寫 null`);
    return null;
  };
  const start = dateOf('apply_start');
  const end = dateOf('apply_end');
  if (start && end && end < start) p.push(`${at}.apply_end 不能早於 apply_start`);
  const stampOf = (key: 'deadline_taipei' | 'result_announce_taipei'): string | null => {
    const v = r[key];
    if (v === null) return null;
    if (taipeiDatetimeDate(v) !== null) return v as string;
    p.push(`${at}.${key} 要寫成「2026-12-30 17:00」這樣的台灣時間（24 小時制），沒有寫 null`);
    return null;
  };
  const deadline = stampOf('deadline_taipei');
  const result = stampOf('result_announce_taipei');
  if (deadline && deadline.slice(0, 10) !== end) {
    p.push(`${at}.deadline_taipei 的日期要等於 apply_end（App 的表單也是這樣存：截止那天就是報名的最後一天）`);
  }
  // 同一種格式的字串照字碼比較＝照時間先後
  if (result && deadline && result < deadline) p.push(`${at}.result_announce_taipei 不能早於截止時間`);
  if (result && start && result.slice(0, 10) < start) p.push(`${at}.result_announce_taipei 不能早於報名開始日`);
  if (status === 'always_open' && (end || deadline)) {
    p.push(`${at}：常態招商（always_open）沒有報名結束日和截止時間；有截止日要寫成招商中（open）`);
  }
  if (status === 'open') {
    if (!end) {
      p.push(`${at}：招商中（open）一定要寫報名結束日（寫入包不會回來改狀態，沒有結束日會一直顯示招商中）`);
    } else if (madeOn && end < madeOn) {
      p.push(`${at}：報名結束日 ${end} 比產生日期 ${madeOn} 早（已經截止了），不能寫成招商中`);
    }
  }
  if (madeOn && isDateOnly(madeOn)) {
    const far = [start, end, result ? result.slice(0, 10) : null].find(
      (d): d is string => d !== null && diffDays(madeOn, d) > RECRUITMENT_FAR_DAYS,
    );
    if (far) p.push(`${at}：日期 ${far} 在產生日期一年以後，請確認年份`);
  }
  if (r.apply_method !== null && !hasKey(APPLY_METHOD_LABEL, r.apply_method)) {
    p.push(`${at}.apply_method 要是 ${Object.keys(APPLY_METHOD_LABEL).join('、')} 其中一個，沒有寫 null`);
  }
  if (r.selection !== null && !hasKey(SELECTION_LABEL, r.selection)) {
    p.push(`${at}.selection 要是 ${Object.keys(SELECTION_LABEL).join('、')} 其中一個，沒有寫 null`);
  }
  const url = r.apply_url;
  if (url !== null && !(typeof url === 'string' && url.trim() === url && isSafeHttpsUrl(url))) {
    p.push(`${at}.apply_url 要是 https:// 開頭的網址（前後不能有空白、不能有帳號密碼），沒有寫 null`);
  }
  const quota = r.quota;
  const quotaOk =
    quota === null ||
    (typeof quota === 'number' &&
      Number.isInteger(quota) &&
      quota >= RECRUITMENT_LIMITS.quotaMin &&
      quota <= RECRUITMENT_LIMITS.quotaMax);
  if (!quotaOk) {
    p.push(`${at}.quota 要是 ${RECRUITMENT_LIMITS.quotaMin}–${RECRUITMENT_LIMITS.quotaMax} 的整數，沒有寫 null`);
  }
  for (const [key, label] of RECRUITMENT_TEXT_FIELDS) {
    const v = r[key];
    if (v === null) continue;
    if (!isTidyText(v, RECRUITMENT_LIMITS.text)) {
      p.push(
        `${at}.${key}（${label}）要 1–${RECRUITMENT_LIMITS.text} 個字（前後不能有空白、不能有換行等控制字元），沒有寫 null`,
      );
    } else if (hasContactDetail(v)) {
      p.push(
        `${at}.${key}（${label}）不能寫電話號碼或電子信箱（承辦人的聯絡方式是個人資料；寫「電話聯絡市場管理室」這樣，攤販從公告網址查）`,
      );
    }
  }
  const docs = r.required_documents;
  if (!Array.isArray(docs) || docs.length > RECRUITMENT_LIMITS.documents) {
    p.push(`${at}.required_documents 要是最多 ${RECRUITMENT_LIMITS.documents} 項的陣列（沒有寫 []）`);
  } else {
    const seen = new Set<string>();
    docs.forEach((d: unknown, k) => {
      const dat = `${at}.required_documents[${k}]`;
      if (!isTidyText(d, RECRUITMENT_LIMITS.document)) {
        p.push(`${dat} 要 1–${RECRUITMENT_LIMITS.document} 個字（前後不能有空白、不能有換行等控制字元）`);
      } else if (hasContactDetail(d)) {
        p.push(`${dat} 不能寫電話號碼或電子信箱`);
      } else if (seen.has(d)) {
        p.push(`${dat}「${d}」重複了`);
      } else {
        seen.add(d);
      }
    });
  }
  return p;
}

/**
 * 招商的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 admin_put_recruitments 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。madeOn：寫入包的產生日期（招商中的報名結束日不能比它早；不知道就不比）。
 *   - 一組＝一份公告：來源（網址）不能和別組重複——同一份公告的場地寫在同一組；
 *   - 同一組裡同一個場地（同一區、名稱正規化後相同）只能出現一次（伺服器也會整批擋下）；
 *   - 每個場地的招商內容見 recruitmentProblems；replaces（要換掉的舊公告）有寫的話要是 https 網址。
 */
export function checkRecruitments(value: unknown, madeOn?: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.recruitments) {
    return [`recruitments 要是 1–${BUNDLE_LIMITS.recruitments} 份公告的招商（一組＝一份公告）`];
  }
  const p: string[] = [];
  const urls = new Set<string>();
  value.forEach((g: unknown, i) => {
    const at = `recruitments[${i}]`;
    if (!isObject(g) || !sameKeys(g, RECRUITMENT_NOTICE_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${RECRUITMENT_NOTICE_KEYS.join('、')}`);
      return;
    }
    const sourceProblems = groupSourceProblems(g.source, at);
    p.push(...sourceProblems);
    if (sourceProblems.length === 0 && isObject(g.source) && typeof g.source.url === 'string') {
      if (urls.has(g.source.url)) p.push(`${at}.source.url 和前面的組重複了（同一份公告的場地寫在同一組）`);
      urls.add(g.source.url);
    }
    const venues = g.venues;
    if (!Array.isArray(venues) || venues.length === 0 || venues.length > BUNDLE_LIMITS.recruitmentVenues) {
      p.push(`${at}.venues 要是 1–${BUNDLE_LIMITS.recruitmentVenues} 個場地`);
      return;
    }
    const seen = new Set<string>();
    venues.forEach((v: unknown, j) => {
      const vat = `${at}.venues[${j}]`;
      const replacing = isObject(v) && hasKey(v, 'replaces');
      if (!isObject(v) || !sameKeys(v, replacing ? RECRUITMENT_VENUE_KEYS_WITH_REPLACES : RECRUITMENT_VENUE_KEYS)) {
        p.push(`${vat} 的欄位要剛好是 ${RECRUITMENT_VENUE_KEYS.join('、')}（換掉舊招商時另加 replaces）`);
        return;
      }
      if (replacing && (typeof v.replaces !== 'string' || !isSafeHttpsUrl(v.replaces))) {
        p.push(`${vat}.replaces 要是舊公告的 https:// 網址`);
      }
      p.push(...venueRefProblems(v, vat, seen, '同一份公告裡一個場地只有一筆招商'));
      p.push(...recruitmentProblems(v.recruitment, `${vat}.recruitment`, madeOn));
    });
  });
  return p;
}

// ---------------------------------------------------------------------------
// 休市
// ---------------------------------------------------------------------------

const CLOSURE_NOTICE_KEYS = ['source', 'periods', 'venues'] as const;
const CLOSURE_PERIOD_KEYS = ['first_day', 'last_day', 'reason', 'note'] as const;
const CLOSURE_VENUE_KEYS = ['name', 'district_code'] as const;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；內容不在這裡改——checkClosures 會擋沒整理好的 */
function normalizeClosureNotice(g: BundleClosureNotice): BundleClosureNotice {
  return {
    source: { kind: g.source.kind, title: g.source.title, publisher: g.source.publisher, url: g.source.url },
    periods: g.periods.map((c) => ({ first_day: c.first_day, last_day: c.last_day, reason: c.reason, note: c.note })),
    venues: g.venues.map((v) => ({ name: v.name, district_code: v.district_code })),
  };
}

/** 兩段期間有沒有共同的日子（都含最後一天；YYYY-MM-DD 照字碼比較＝照先後） */
function daysOverlap(a: { first: string; last: string }, b: { first: string; last: string }): boolean {
  return a.first <= b.last && b.first <= a.last;
}

/**
 * 休市的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 admin_put_closures 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。madeOn：寫入包的產生日期（不是今天：repo 裡的寫入包過了多久都一樣通過；不知道就不比）。
 *   - 每一段：真的日期、最後一天不早於第一天、一段最多 366 天、同一組的各段不能重疊；
 *   - 產生日期之前就結束的不收（寫了也看不到，多半是拿到去年的公告）；最晚到產生日期的隔年年底（年份打成後年會擋下）；
 *   - 原因要是 closure_reason 的值；公開說明要整理好、不能有電話號碼或電子信箱（同招商的文字欄位）；
 *   - 同一組裡同一個場地只能出現一次；同一個場地在別組也有時，日期不能重疊（伺服器會略過後寫的那一段，看起來像寫了）。
 *     同一個網址可以有好幾組：同一份公告各市場休的日子不一樣。
 */
export function checkClosures(value: unknown, madeOn?: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.closures) {
    return [`closures 要是 1–${BUNDLE_LIMITS.closures} 組休市（一組＝同一份公告裡日期相同的幾個場地）`];
  }
  const p: string[] = [];
  const latest = madeOn && isDateOnly(madeOn) ? `${Number(madeOn.slice(0, 4)) + 1}-12-31` : null;
  /** 場地（行政區＋名稱）→ 前面幾組寫的期間：同一個場地可以在不同組，但日期不能重疊 */
  const byVenue = new Map<string, { at: string; first: string; last: string }[]>();
  value.forEach((g: unknown, i) => {
    const at = `closures[${i}]`;
    if (!isObject(g) || !sameKeys(g, CLOSURE_NOTICE_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${CLOSURE_NOTICE_KEYS.join('、')}`);
      return;
    }
    p.push(...groupSourceProblems(g.source, at));

    const spans: { at: string; first: string; last: string }[] = [];
    const periods = g.periods;
    if (!Array.isArray(periods) || periods.length === 0 || periods.length > BUNDLE_LIMITS.closurePeriods) {
      p.push(`${at}.periods 要是 1–${BUNDLE_LIMITS.closurePeriods} 段休市`);
    } else {
      periods.forEach((c: unknown, j) => {
        const cat = `${at}.periods[${j}]`;
        if (!isObject(c) || !sameKeys(c, CLOSURE_PERIOD_KEYS)) {
          p.push(`${cat} 的欄位要剛好是 ${CLOSURE_PERIOD_KEYS.join('、')}（沒有說明寫 null）`);
          return;
        }
        const { first_day: first, last_day: last, note } = c;
        if (!isRealDate(first) || !isRealDate(last)) {
          p.push(`${cat} 的 first_day、last_day 都要是真的日期 YYYY-MM-DD（2000–2099 年；只休一天就寫同一天）`);
        } else if (last < first) {
          p.push(`${cat}.last_day「${last}」不能早於 first_day「${first}」`);
        } else {
          if (diffDays(first, last) + 1 > BUNDLE_LIMITS.closureDays) {
            p.push(`${cat} 超過 ${BUNDLE_LIMITS.closureDays} 天：場地長期不開不是休市`);
          }
          if (madeOn && last < madeOn) p.push(`${cat}（到 ${last}）在產生日期 ${madeOn} 之前就結束了，不用寫`);
          if (latest && last > latest) p.push(`${cat}（到 ${last}）在產生日期的隔年以後，請確認年份`);
          const clash = spans.find((x) => daysOverlap(x, { first, last }));
          if (clash) p.push(`${cat}（${first}～${last}）和 ${clash.at}（${clash.first}～${clash.last}）重疊`);
          spans.push({ at: cat, first, last });
        }
        if (!hasKey(CLOSURE_REASONS, c.reason)) {
          p.push(`${cat}.reason 要是 ${Object.keys(CLOSURE_REASONS).join('、')} 其中一個（公告沒寫原因就寫 other）`);
        }
        if (note !== null) {
          if (!isTidyText(note, BUNDLE_LIMITS.closureNote)) {
            p.push(
              `${cat}.note 要 1–${BUNDLE_LIMITS.closureNote} 個字（前後不能有空白、不能有換行等控制字元），沒有寫 null`,
            );
          } else if (hasContactDetail(note)) {
            p.push(`${cat}.note 不能寫電話號碼或電子信箱（寫「請先問市場自治會」這樣，電話看場地頁）`);
          }
        }
      });
    }

    const venues = g.venues;
    if (!Array.isArray(venues) || venues.length === 0 || venues.length > BUNDLE_LIMITS.closureVenues) {
      p.push(`${at}.venues 要是 1–${BUNDLE_LIMITS.closureVenues} 個場地`);
      return;
    }
    const seen = new Set<string>();
    venues.forEach((v: unknown, j) => {
      const vat = `${at}.venues[${j}]`;
      if (!isObject(v) || !sameKeys(v, CLOSURE_VENUE_KEYS)) {
        p.push(`${vat} 的欄位要剛好是 ${CLOSURE_VENUE_KEYS.join('、')}`);
        return;
      }
      const problems = venueRefProblems(v, vat, seen, '同一組裡一個場地只寫一次');
      p.push(...problems);
      if (problems.length > 0 || typeof v.name !== 'string') return;
      const key = `${String(v.district_code)}|${normalizeZh(v.name)}`;
      const before = byVenue.get(key) ?? [];
      for (const span of spans) {
        const clash = before.find((x) => daysOverlap(x, span));
        if (clash) p.push(`${vat}「${v.name}」在 ${clash.at} 已經寫了 ${clash.first}～${clash.last}，和 ${span.at} 重疊`);
      }
      byVenue.set(key, [...before, ...spans]);
    });
  });
  return p;
}

// ---------------------------------------------------------------------------
// 地址改正
// ---------------------------------------------------------------------------

const ADDRESS_KEYS = ['name', 'district_code', 'from', 'to', 'basis'] as const;

/** 地址只有一行：不能有換行、tab（場地頁、匯出都照原樣顯示；apply-bundles.sql 也擋） */
const ADDRESS_BREAK_RE = /[\r\n\t]/;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeAddress(l: BundleAddress): BundleAddress {
  return { name: l.name, district_code: l.district_code, from: l.from, to: l.to, basis: l.basis };
}

/** from、to 是不是 1–200 字、前後沒有空白、沒有換行的地址 */
function isAddressText(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.trim() === v &&
    charCount(v) <= BUNDLE_LIMITS.address &&
    !ADDRESS_BREAK_RE.test(v)
  );
}

/**
 * 地址改正的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - from、to 都是 1–200 字的地址（前後不能有空白、不能換行）；兩個不能一樣（臺／台、全形半形、空白標點當成一樣，
 *     伺服器比對地址也是這樣：只差這些的改了也會被當成「已經是新的地址」）。
 *   - 同一個場地（同一區、同名）只能出現一次（改兩次，第二次會變成「地址被改過、不動」，看起來像沒做）。
 */
export function checkAddresses(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.addresses) {
    return [`addresses 要是 1–${BUNDLE_LIMITS.addresses} 個地址改正`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `addresses[${i}]`;
    if (!isObject(l) || !sameKeys(l, ADDRESS_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${ADDRESS_KEYS.join('、')}`);
      return;
    }
    const { name, district_code: code, from, to } = l;
    const nameOk = typeof name === 'string' && name.length > 0 && name.trim() === name && charCount(name) <= BUNDLE_LIMITS.name;
    if (!nameOk) p.push(`${at}.name 要是 1–${BUNDLE_LIMITS.name} 個字的場地名稱（前後不能有空白）`);
    const codeOk = typeof code === 'string' && DISTRICT_CODE_RE.test(code);
    if (!codeOk) p.push(`${at}.district_code 要是 8 碼的行政區代碼`);
    if (nameOk && codeOk) {
      const key = `${code}|${normalizeZh(name)}`;
      if (seen.has(key)) p.push(`${at}.name「${name}」重複了（同一個場地只能改一次地址）`);
      seen.add(key);
    }
    const fromOk = isAddressText(from);
    const toOk = isAddressText(to);
    if (!fromOk) p.push(`${at}.from 要是 1–${BUNDLE_LIMITS.address} 個字的地址（前後不能有空白、不能換行）`);
    if (!toOk) p.push(`${at}.to 要是 1–${BUNDLE_LIMITS.address} 個字的地址（前後不能有空白、不能換行）`);
    if (fromOk && toOk && normalizeZh(from) === normalizeZh(to)) {
      p.push(`${at} 的 from 和 to 一樣（臺／台、全形半形、空白標點當成一樣），沒有要改的`);
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫地址的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 簡介更新
// ---------------------------------------------------------------------------

const DESCRIPTION_KEYS = ['name', 'district_code', 'from', 'to', 'url', 'basis'] as const;
/** 網址（場地頁的簡介是純文字，網址不會變成連結；出處寫在 url） */
const URL_IN_TEXT_RE = /https?:\/\/|www\./i;
/** 西元年：「2026 年」「2026年」「2026/3/6」 */
const YEAR_RE = /20\d{2}(?: ?年|\/)/;

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定） */
function normalizeDescription(l: BundleDescription): BundleDescription {
  return { name: l.name, district_code: l.district_code, from: l.from, to: l.to, url: l.url, basis: l.basis };
}

/**
 * 簡介更新的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 會再檢查一次）。
 * 回傳問題清單，空的＝沒問題。
 *   - from、to 各是 null（沒有簡介）或 1–300 字的一段文字（前後不能有空白、不能換行）；兩個不能一樣；
 *   - to 要寫出是哪一年的消息：這段話會一直顯示在場地頁，只寫「預計年底完工」過了一年就看不出是舊消息；
 *   - to 不能有電話、信箱（公告常附承辦人的聯絡方式；管理單位的電話有自己的欄位）、不能有網址（不會變成連結）；
 *   - url 一定要有：場地頁不列簡介的出處，之後有人問「這是哪裡說的」要從稽核紀錄查得到；
 *   - 同一個場地（同一區、同名）只能出現一次（改兩次，第二次會變成「有人寫過別的簡介、不動」，看起來像沒做）。
 */
export function checkDescriptions(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.descriptions) {
    return [`descriptions 要是 1–${BUNDLE_LIMITS.descriptions} 個簡介更新`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `descriptions[${i}]`;
    if (!isObject(l) || !sameKeys(l, DESCRIPTION_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${DESCRIPTION_KEYS.join('、')}`);
      return;
    }
    p.push(...venueRefProblems(l, at, seen, '同一個場地的簡介只能改一次'));
    const { from, to } = l;
    for (const [key, v] of [['from', from], ['to', to]] as const) {
      if (v !== null && !isTidyText(v, BUNDLE_LIMITS.description)) {
        p.push(`${at}.${key} 要是 1–${BUNDLE_LIMITS.description} 個字的一段文字（前後不能有空白、不能換行）；沒有簡介寫 null`);
      }
    }
    if (from === to) p.push(`${at} 的 from 和 to 一樣，沒有要改的`);
    if (typeof to === 'string') {
      if (hasContactDetail(to)) p.push(`${at}.to 不能寫電話號碼或電子信箱`);
      if (URL_IN_TEXT_RE.test(toHalfWidth(to))) p.push(`${at}.to 不能寫網址（場地頁不會變成連結；出處寫在 url）`);
      if (!YEAR_RE.test(to)) p.push(`${at}.to 要寫出是哪一年的消息（例：2026 年 11 月、2026/3/6）：不然以後看不出是舊消息`);
    }
    if (!(typeof l.url === 'string' && l.url.trim() === l.url && isSafeHttpsUrl(l.url))) {
      p.push(`${at}.url 一定要有，要是 https:// 開頭的網址（前後不能有空白、不能有帳號密碼）`);
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫簡介的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 歇業註記
// ---------------------------------------------------------------------------

const CLOSED_VENUE_KEYS = ['name', 'district_code', 'source', 'basis'] as const;
/** 暫停或恢復營業時多一個 */
const CLOSED_VENUE_TO_KEY = 'to';
/** 要改成的狀態：和 ClosedVenueTarget 一一對應（那邊多一種或少一種，這裡就編譯不過） */
const CLOSED_VENUE_TARGETS: Readonly<Record<ClosedVenueTarget, string>> = {
  temporarily_closed: '暫停營業',
  published: '恢復營業',
};
/** 歇業來源的種類：和 ClosedSourceKind 一一對應（那邊多一種或少一種，這裡就編譯不過） */
const CLOSED_SOURCE_KINDS: Readonly<Record<ClosedSourceKind, string>> = {
  gov_open_data: '政府開放資料',
  official_site: '官方網站',
  organizer_notice: '管理／主辦單位公告',
  news: '新聞報導',
};

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；內容不在這裡改——checkClosedVenues 會擋沒整理好的 */
function normalizeClosedVenue(l: BundleClosedVenue): BundleClosedVenue {
  return {
    name: l.name,
    district_code: l.district_code,
    ...(l.to === undefined ? {} : { to: l.to }),
    source: { kind: l.source.kind, title: l.source.title, publisher: l.source.publisher, url: l.source.url },
    basis: l.basis,
  };
}

/** 歇業、暫停或恢復營業的來源（規則同伺服器的兩支函式，而且要寫成存進去的樣子：前後沒有空白） */
function closedSourceProblems(src: unknown, at: string): string[] {
  if (!isObject(src) || !sameKeys(src, SOURCE_KEYS)) return [`${at}.source 的欄位要剛好是 ${SOURCE_KEYS.join('、')}`];
  const p: string[] = [];
  const { kind, title, publisher, url } = src;
  const kindOk = hasKey(CLOSED_SOURCE_KINDS, kind);
  if (!kindOk) {
    p.push(
      `${at}.source.kind 要是 ${Object.keys(CLOSED_SOURCE_KINDS).join('、')} 其中一個（${Object.values(CLOSED_SOURCE_KINDS).join('、')}）`,
    );
  }
  if (!isTidyText(title, BUNDLE_LIMITS.closedTitle)) {
    p.push(
      `${at}.source.title 要是 1–${BUNDLE_LIMITS.closedTitle} 個字的標題（前後不能有空白、不能有換行等控制字元）`,
    );
  }
  if (publisher !== null && !isTidyText(publisher, BUNDLE_LIMITS.closedPublisher)) {
    p.push(
      `${at}.source.publisher 要是 1–${BUNDLE_LIMITS.closedPublisher} 個字（前後不能有空白、不能有換行等控制字元），沒有寫 null`,
    );
  }
  if (publisher === null && kind === 'gov_open_data') p.push(`${at}.source.publisher：政府開放資料要寫發布機關`);
  if (publisher === null && kind === 'news') p.push(`${at}.source.publisher：新聞報導要寫是哪一家媒體`);
  if (!(typeof url === 'string' && url.trim() === url && isSafeHttpsUrl(url))) {
    p.push(`${at}.source.url 一定要有，要是 https:// 開頭的網址（前後不能有空白、不能有帳號密碼）`);
  }
  return p;
}

/**
 * 歇業註記的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 與寫入包專用的兩支函式會再檢查）。
 * 回傳問題清單，空的＝沒問題。
 *   - 每個場地各附一筆來源（見 closedSourceProblems）：兩個場地可以是同一篇報導；
 *   - 同一個場地（同一區、同名）只能出現一次（標兩次，第二次會變成「已經是這個狀態、不動」，看起來像沒做）；
 *   - to 只能是暫停營業、恢復營業；已歇業不寫（同一件事只有一種寫法）；
 *   - 依據 1–200 字，寫得出哪一天、哪裡寫的（稽核紀錄，之後有人問「為什麼標歇業」查得到）。
 */
export function checkClosedVenues(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.closedVenues) {
    return [`closed_venues 要是 1–${BUNDLE_LIMITS.closedVenues} 個歇業註記`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  value.forEach((l: unknown, i) => {
    const at = `closed_venues[${i}]`;
    const targeted = isObject(l) && hasKey(l, CLOSED_VENUE_TO_KEY);
    if (!isObject(l) || !sameKeys(l, targeted ? [...CLOSED_VENUE_KEYS, CLOSED_VENUE_TO_KEY] : CLOSED_VENUE_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${CLOSED_VENUE_KEYS.join('、')}（暫停或恢復營業另加 ${CLOSED_VENUE_TO_KEY}）`);
      return;
    }
    if (targeted && !hasKey(CLOSED_VENUE_TARGETS, l.to)) {
      const allowed = Object.entries(CLOSED_VENUE_TARGETS).map(([to, what]) => `${to}（${what}）`);
      p.push(`${at}.to 只能是 ${allowed.join('或 ')}；已歇業不用寫 to`);
    }
    p.push(...venueRefProblems(l, at, seen, '同一個場地只要標一次'));
    p.push(...closedSourceProblems(l.source, at));
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫歇業的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 管理單位與電話
// ---------------------------------------------------------------------------

const CONTACT_KEYS = ['name', 'district_code', 'manager_org', 'contact_phone', 'url', 'basis'] as const;
/** 改正之前寫錯的電話時多一個 */
const CONTACT_FIX_KEY = 'from_phone';

/**
 * 各縣市的市話：[區碼, 連區碼幾碼]。電話和場地的縣市對不上，多半是名單抄錯列，或少打了一碼——解析電話的規則刻意寬鬆
 * （04-2222-333 也收），表單有人看著螢幕，寫入包沒有，所以在這裡逐縣市核對。
 * 有兩種的縣市：苗栗縣卓蘭鎮用臺中的 04、彰化縣芬園鄉用南投的 049。
 */
const COUNTY_LANDLINES: Readonly<Record<string, readonly (readonly [string, number])[]>> = {
  '63000': [['02', 10]], // 臺北市
  '65000': [['02', 10]], // 新北市
  '10017': [['02', 10]], // 基隆市
  '68000': [['03', 9]], // 桃園市
  '10004': [['03', 9]], // 新竹縣
  '10018': [['03', 9]], // 新竹市
  '10002': [['03', 9]], // 宜蘭縣
  '10015': [['03', 9]], // 花蓮縣
  '10005': [['037', 9], ['04', 10]], // 苗栗縣
  '66000': [['04', 10]], // 臺中市
  '10007': [['04', 9], ['049', 10]], // 彰化縣
  '10008': [['049', 10]], // 南投縣
  '10009': [['05', 9]], // 雲林縣
  '10010': [['05', 9]], // 嘉義縣
  '10020': [['05', 9]], // 嘉義市
  '67000': [['06', 9]], // 臺南市
  '10016': [['06', 9]], // 澎湖縣
  '64000': [['07', 9]], // 高雄市
  '10013': [['08', 9]], // 屏東縣
  '10014': [['089', 9]], // 臺東縣
  '09020': [['082', 9]], // 金門縣
  '09007': [['0836', 9]], // 連江縣
};

/** 電話（統一寫法的主號碼）和場地的縣市對不對得上；免付費電話全國都可以。localOffices.test.ts 也用這一套 */
export function phoneFitsCounty(number: string, districtCode: string): boolean {
  if (number.startsWith('080')) return true;
  const area = number.slice(0, number.indexOf('-'));
  const length = number.replace(/-/g, '').length;
  return (COUNTY_LANDLINES[districtCode.slice(0, 5)] ?? []).some(([code, n]) => code === area && n === length);
}

/** 固定欄位順序（formatBundle 的輸出、git diff 都穩定）；內容不在這裡改——checkContacts 會擋沒整理好的 */
function normalizeContact(l: BundleContact): BundleContact {
  return {
    name: l.name,
    district_code: l.district_code,
    manager_org: l.manager_org,
    contact_phone: l.contact_phone,
    ...(l.from_phone === undefined ? {} : { from_phone: l.from_phone }),
    url: l.url,
    basis: l.basis,
  };
}

/** 一支電話：null（只補管理單位）、統一寫法的市話或免付費電話；不是手機、區碼和場地的縣市對得上 */
function contactPhoneProblems(value: unknown, districtCode: unknown, at: string): string[] {
  if (value === null) return [];
  const r = typeof value === 'string' ? parseContactPhone(value) : null;
  if (r === null || r.kind === 'empty') return [`${at}.contact_phone 要是一支電話，沒有寫 null`];
  if (r.kind === 'invalid') return [`${at}.contact_phone 不對：${r.message}`];
  if (r.phone.text !== value) return [`${at}.contact_phone 要寫成統一寫法「${r.phone.text}」`];
  if (r.phone.mobile) return [`${at}.contact_phone 不能是手機號碼（可能是個人的電話；CLAUDE.md §8）`];
  if (typeof districtCode === 'string' && DISTRICT_CODE_RE.test(districtCode) && !phoneFitsCounty(r.phone.number, districtCode)) {
    return [`${at}.contact_phone 的區碼或位數和場地的縣市對不上（抄錯列，或少打一碼？）`];
  }
  return [];
}

/** 「臺北市政府工務局水利工程處」→「台北市政府」（台／臺算同一個）；不是縣市政府的局處 → null */
function governmentOf(org: string): string | null {
  return /^..[市縣]政府/.exec(normalizeZh(org))?.[0] ?? null;
}

/**
 * 改正之前寫錯的電話（from_phone）：要是資料庫裡現在的樣子（統一寫法），寫法不同伺服器會對不上、當成「有人改過」而不動；
 * 正確的電話一定要寫，兩支不能一樣。不檢查區碼：寫錯的可能就是別的縣市的電話。
 */
function contactFixProblems(l: Record<string, unknown>, at: string): string[] {
  const from = l[CONTACT_FIX_KEY];
  const r = typeof from === 'string' ? parseContactPhone(from) : null;
  if (r === null || r.kind !== 'ok' || r.phone.text !== from) {
    return [`${at}.from_phone 要是之前寫錯的那一支電話（統一寫法，和資料庫現在的一樣）`];
  }
  if (l.contact_phone === null) return [`${at}.contact_phone 改正電話時一定要寫正確的電話`];
  if (l.contact_phone === from) return [`${at}.contact_phone 和 from_phone 一樣，沒有要改的`];
  return [];
}

/**
 * 管理單位與電話的結構與內容（寫入包產生時、repo 檢查時都用；伺服器 apply-bundles.sql 與 admin_fill_venue_contact 會再檢查）。
 * 回傳問題清單，空的＝沒問題。
 *   - 管理單位要寫全名（5–100 字）：公所、市場處的名單旁邊常有首長、承辦人的姓名欄，抄錯欄會把人名寫上去
 *     （人名幾乎都不到 5 個字；「市場處」「公所」這種看不出是哪裡的寫法也擋）；不能有電話號碼或電子信箱；
 *   - 電話見 contactPhoneProblems；同一支電話不能寫成兩個單位（名單抄錯列）；
 *   - 出處一定要有 https:// 的網址：場地頁不列電話的來源，之後有人問「這支電話哪裡來的」要從稽核紀錄查得到；
 *   - 改正之前寫錯的電話多寫 from_phone（見 contactFixProblems）；
 *   - 同一個場地（同一區、同名）只能出現一次。
 */
export function checkContacts(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > BUNDLE_LIMITS.contacts) {
    return [`contacts 要是 1–${BUNDLE_LIMITS.contacts} 個管理單位與電話`];
  }
  const p: string[] = [];
  const seen = new Set<string>();
  const orgByPhone = new Map<string, string>();
  value.forEach((l: unknown, i) => {
    const at = `contacts[${i}]`;
    const fixing = isObject(l) && Object.prototype.hasOwnProperty.call(l, CONTACT_FIX_KEY);
    if (!isObject(l) || !sameKeys(l, fixing ? [...CONTACT_KEYS, CONTACT_FIX_KEY] : CONTACT_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${CONTACT_KEYS.join('、')}（改正之前寫錯的電話另加 ${CONTACT_FIX_KEY}）`);
      return;
    }
    p.push(...venueRefProblems(l, at, seen, '同一個場地只要補一次'));
    const org = l.manager_org;
    if (!isTidyText(org, BUNDLE_LIMITS.managerOrg) || charCount(org) < BUNDLE_LIMITS.managerOrgMin) {
      p.push(
        `${at}.manager_org 要是管理單位的全名，${BUNDLE_LIMITS.managerOrgMin}–${BUNDLE_LIMITS.managerOrg} 個字（例：臺北市市場處、羅東鎮公所；不是人名；前後不能有空白、不能有換行等控制字元）`,
      );
    } else if (hasContactDetail(org)) {
      p.push(`${at}.manager_org 不能寫電話號碼或電子信箱（電話寫在 contact_phone）`);
    }
    const phoneProblems = contactPhoneProblems(l.contact_phone, l.district_code, at);
    p.push(...phoneProblems);
    if (phoneProblems.length === 0 && typeof l.contact_phone === 'string' && typeof org === 'string') {
      const other = orgByPhone.get(l.contact_phone);
      // 同一個縣市政府的局處共用總機是正常的（臺北市政府的水利工程處和產業發展局都是 02-2720-8889），不是抄錯列
      const shared = governmentOf(org) !== null && governmentOf(org) === governmentOf(other ?? '');
      if (other !== undefined && normalizeZh(other) !== normalizeZh(org) && !shared) {
        p.push(`${at}.contact_phone 和前面「${other}」的電話一樣，管理單位卻寫「${org}」（抄錯列？）`);
      }
      orgByPhone.set(l.contact_phone, other ?? org);
    }
    if (fixing) p.push(...contactFixProblems(l, at));
    if (!(typeof l.url === 'string' && l.url.trim() === l.url && isSafeHttpsUrl(l.url))) {
      p.push(`${at}.url 一定要有，要是 https:// 開頭的網址（前後不能有空白、不能有帳號密碼）`);
    }
    if (typeof l.basis !== 'string' || !l.basis.trim() || charCount(l.basis) > BUNDLE_LIMITS.basis) {
      p.push(`${at}.basis 要寫管理單位與電話的依據（1–${BUNDLE_LIMITS.basis} 個字）`);
    }
  });
  return p;
}

// ---------------------------------------------------------------------------
// 結構檢查（repo 裡的每一份寫入包；伺服器端 apply-bundles.sql 會再檢查一次）
// ---------------------------------------------------------------------------

const BUNDLE_KEYS = ['format', 'id', 'label', 'made_on', 'publish', 'replace_drafts', 'files'] as const;
const FILE_KEYS = ['entity_type', 'file_name', 'source', 'rows'] as const;
const ROW_KEYS = new Set(['row_no', 'raw', 'source_crs', 'raw_x', 'raw_y']);
const ENTITY_TYPES: readonly ImportEntityType[] = ['venues', 'venue_sessions', 'stall_fee_plans'];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sameKeys(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const got = Object.keys(o).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((k, i) => k === want[i]);
}

/**
 * 寫入包的結構對不對（不連資料庫，不重新讀 CSV）。回傳問題清單，空的＝沒問題。
 * fileBase：檔名去掉 .json（要等於代碼）。
 */
export function checkBundle(value: unknown, fileBase: string): string[] {
  const p: string[] = [];
  if (!isObject(value)) return ['不是 JSON 物件'];
  const hasLocations = Object.prototype.hasOwnProperty.call(value, 'locations');
  const hasLegal = Object.prototype.hasOwnProperty.call(value, 'legal_bases');
  const hasKinds = Object.prototype.hasOwnProperty.call(value, 'venue_kinds');
  const hasDistricts = Object.prototype.hasOwnProperty.call(value, 'districts');
  const hasRemovals = Object.prototype.hasOwnProperty.call(value, 'session_removals');
  const hasAliases = Object.prototype.hasOwnProperty.call(value, 'aliases');
  const hasDescriptions = Object.prototype.hasOwnProperty.call(value, 'descriptions');
  const hasStall = Object.prototype.hasOwnProperty.call(value, 'stall_lists');
  const hasRecruit = Object.prototype.hasOwnProperty.call(value, 'recruitments');
  const hasClosures = Object.prototype.hasOwnProperty.call(value, 'closures');
  const hasAddresses = Object.prototype.hasOwnProperty.call(value, 'addresses');
  const hasClosed = Object.prototype.hasOwnProperty.call(value, 'closed_venues');
  const hasContacts = Object.prototype.hasOwnProperty.call(value, 'contacts');
  const hasFeeEnds = Object.prototype.hasOwnProperty.call(value, 'fee_ends');
  const keys = [
    ...BUNDLE_KEYS,
    ...(hasLocations ? ['locations'] : []),
    ...(hasLegal ? ['legal_bases'] : []),
    ...(hasKinds ? ['venue_kinds'] : []),
    ...(hasDistricts ? ['districts'] : []),
    ...(hasRemovals ? ['session_removals'] : []),
    ...(hasAliases ? ['aliases'] : []),
    ...(hasDescriptions ? ['descriptions'] : []),
    ...(hasStall ? ['stall_lists'] : []),
    ...(hasRecruit ? ['recruitments'] : []),
    ...(hasClosures ? ['closures'] : []),
    ...(hasAddresses ? ['addresses'] : []),
    ...(hasClosed ? ['closed_venues'] : []),
    ...(hasContacts ? ['contacts'] : []),
    ...(hasFeeEnds ? ['fee_ends'] : []),
  ];
  if (!sameKeys(value, keys)) {
    p.push(
      `最上層的欄位要剛好是 ${BUNDLE_KEYS.join('、')}（有位置確認時另加 locations、有分類調整時另加 legal_bases、有類型調整時另加 venue_kinds、有行政區指定時另加 districts、有營業時段刪除時另加 session_removals、有別名補充時另加 aliases、有簡介更新時另加 descriptions、有攤位清單時另加 stall_lists、有招商時另加 recruitments、有休市時另加 closures、有地址改正時另加 addresses、有歇業註記時另加 closed_venues、有管理單位與電話時另加 contacts、有攤位費方案結束時另加 fee_ends）`,
    );
  }
  if (hasLocations) p.push(...checkLocations(value.locations));
  if (hasLegal) p.push(...checkLegalBases(value.legal_bases));
  if (hasKinds) p.push(...checkVenueKinds(value.venue_kinds));
  if (hasDistricts) p.push(...checkDistricts(value.districts));
  if (hasRemovals) p.push(...checkSessionRemovals(value.session_removals));
  if (hasAliases) p.push(...checkAliases(value.aliases));
  if (hasDescriptions) p.push(...checkDescriptions(value.descriptions));
  // 攤位清單的資料日期、招商中的報名結束日、休市的日期都和寫入包自己的產生日期比（不是今天：repo 裡的寫入包過了多久都一樣通過）
  const madeOn = typeof value.made_on === 'string' && isDateOnly(value.made_on) ? value.made_on : undefined;
  if (hasStall) p.push(...checkStallLists(value.stall_lists, madeOn));
  if (hasRecruit) p.push(...checkRecruitments(value.recruitments, madeOn));
  if (hasClosures) p.push(...checkClosures(value.closures, madeOn));
  if (hasAddresses) p.push(...checkAddresses(value.addresses));
  if (hasClosed) p.push(...checkClosedVenues(value.closed_venues));
  if (hasContacts) p.push(...checkContacts(value.contacts));
  if (hasFeeEnds) p.push(...checkFeeEnds(value.fee_ends));
  if (value.format !== BUNDLE_FORMAT) p.push(`format 要是 ${BUNDLE_FORMAT}`);
  const id = value.id;
  if (typeof id !== 'string' || !BUNDLE_ID_RE.test(id) || id.length > BUNDLE_LIMITS.id) p.push('id 格式不對');
  else if (id !== fileBase) p.push(`id「${id}」要和檔名「${fileBase}」相同`);
  if (typeof value.label !== 'string' || !value.label.trim() || charCount(value.label) > BUNDLE_LIMITS.label) {
    p.push(`label 要是 1–${BUNDLE_LIMITS.label} 個字`);
  }
  if (typeof value.made_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.made_on)) p.push('made_on 要是 YYYY-MM-DD');
  if (typeof value.publish !== 'boolean') p.push('publish 要是 true 或 false');

  const replace = value.replace_drafts;
  if (!Array.isArray(replace) || replace.length > BUNDLE_LIMITS.replaceDrafts) {
    p.push(`replace_drafts 要是最多 ${BUNDLE_LIMITS.replaceDrafts} 個名稱的陣列`);
  } else if (!replace.every((n) => typeof n === 'string' && n.trim() === n && n.length > 0)) {
    p.push('replace_drafts 每一項都要是場地名稱（前後不能有空白）');
  }

  const files = value.files;
  if (
    !Array.isArray(files) ||
    files.length > BUNDLE_LIMITS.files ||
    (files.length === 0 &&
      !hasLocations &&
      !hasLegal &&
      !hasKinds &&
      !hasDistricts &&
      !hasRemovals &&
      !hasAliases &&
      !hasDescriptions &&
      !hasStall &&
      !hasRecruit &&
      !hasClosures &&
      !hasAddresses &&
      !hasClosed &&
      !hasContacts &&
      !hasFeeEnds)
  ) {
    p.push(
      `files 要是 1–${BUNDLE_LIMITS.files} 個檔案（只有位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、歇業註記、管理單位與電話或攤位費方案結束的寫入包可以是空的）`,
    );
    return p;
  }
  const venueNames = new Set<string>();
  files.forEach((f: unknown, i) => {
    const at = `files[${i}]`;
    if (!isObject(f) || !sameKeys(f, FILE_KEYS)) {
      p.push(`${at} 的欄位要剛好是 ${FILE_KEYS.join('、')}`);
      return;
    }
    if (!ENTITY_TYPES.includes(f.entity_type as ImportEntityType)) p.push(`${at}.entity_type 不對`);
    if (typeof f.file_name !== 'string' || !f.file_name || charCount(f.file_name) > BUNDLE_LIMITS.fileName) {
      p.push(`${at}.file_name 要是 1–${BUNDLE_LIMITS.fileName} 個字`);
    }
    const src = f.source;
    if (!isObject(src) || !sameKeys(src, ['kind', 'title', 'publisher', 'url'])) {
      p.push(`${at}.source 的欄位要剛好是 kind、title、publisher、url`);
    } else {
      const v = checkFileSource(
        {
          kind: src.kind as BundleFileSourceForm['kind'],
          title: typeof src.title === 'string' ? src.title : '',
          publisher: typeof src.publisher === 'string' ? src.publisher : '',
          url: typeof src.url === 'string' ? src.url : '',
        },
        f.entity_type as ImportEntityType,
      );
      if (!v.ok) p.push(`${at}.source 不對：${v.message}`);
    }
    const rows = f.rows;
    if (!Array.isArray(rows) || rows.length === 0 || rows.length > BUNDLE_LIMITS.rows) {
      p.push(`${at}.rows 要是 1–${BUNDLE_LIMITS.rows} 列`);
      return;
    }
    const seen = new Set<number>();
    rows.forEach((r: unknown, j) => {
      if (!isObject(r) || !Object.keys(r).every((k) => ROW_KEYS.has(k)) || !isObject(r.raw)) {
        p.push(`${at}.rows[${j}] 要有 raw 物件，而且只能有 ${[...ROW_KEYS].join('、')}`);
        return;
      }
      const n = r.row_no;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || seen.has(n)) {
        p.push(`${at}.rows[${j}].row_no 要是不重複的正整數`);
      } else seen.add(n);
      if (isObject(src) && src.kind === 'news') {
        const msg = newsNoteProblem(r.raw);
        if (msg) p.push(`${at}.rows[${j}]：${msg}`);
      }
      if (f.entity_type === 'venues' && typeof r.raw.name === 'string') venueNames.add(r.raw.name);
    });
  });
  if (Array.isArray(replace)) {
    for (const name of replace) {
      if (typeof name === 'string' && !venueNames.has(name)) p.push(`replace_drafts「${name}」不在這包的場地裡`);
    }
  }
  return p;
}

/**
 * 寫入包 → 檔案內容（固定格式：每一列一行，git diff 一眼看得出改了哪一列；__tests__ 檢查 repo 裡的檔案都是這個格式）
 */
export function formatBundle(b: WriteBundle): string {
  const j = (v: unknown): string => JSON.stringify(v);
  const files = b.files.map((f) =>
    [
      '    {',
      `      "entity_type": ${j(f.entity_type)},`,
      `      "file_name": ${j(f.file_name)},`,
      `      "source": ${j(f.source)},`,
      '      "rows": [',
      f.rows.map((r) => `        ${j(r)}`).join(',\n'),
      '      ]',
      '    }',
    ].join('\n'),
  );
  // 位置確認、分類調整、類型調整、行政區指定、營業時段刪除、別名補充、簡介更新、攤位清單、招商、休市、地址改正、歇業註記、
  // 管理單位與電話、攤位費方案結束依序接在 files 後面（一個場地或方案一行）；沒有就不寫那個鍵，舊的寫入包內容一個字都不變
  const blocks: string[][] = [b.files.length === 0 ? ['  "files": []'] : ['  "files": [', files.join(',\n'), '  ]']];
  if (b.locations) {
    blocks.push(['  "locations": [', b.locations.map((l) => `    ${j(normalizeLocation(l))}`).join(',\n'), '  ]']);
  }
  if (b.legal_bases) {
    blocks.push(['  "legal_bases": [', b.legal_bases.map((l) => `    ${j(normalizeReclass(l))}`).join(',\n'), '  ]']);
  }
  if (b.venue_kinds) {
    blocks.push(['  "venue_kinds": [', b.venue_kinds.map((l) => `    ${j(normalizeReclass(l))}`).join(',\n'), '  ]']);
  }
  if (b.districts) {
    blocks.push(['  "districts": [', b.districts.map((l) => `    ${j(normalizeDistrict(l))}`).join(',\n'), '  ]']);
  }
  if (b.session_removals) {
    blocks.push([
      '  "session_removals": [',
      b.session_removals.map((l) => `    ${j(normalizeSessionRemoval(l))}`).join(',\n'),
      '  ]',
    ]);
  }
  if (b.aliases) {
    blocks.push(['  "aliases": [', b.aliases.map((l) => `    ${j(normalizeAlias(l))}`).join(',\n'), '  ]']);
  }
  if (b.descriptions) {
    blocks.push([
      '  "descriptions": [',
      b.descriptions.map((l) => `    ${j(normalizeDescription(l))}`).join(',\n'),
      '  ]',
    ]);
  }
  // 攤位清單：一組（一份資料集）一個物件，裡面一個場地一行（營業項目全部在那一行：改了哪個場地的清單一眼看得出來）
  if (b.stall_lists) {
    const groups = b.stall_lists.map((raw) => {
      const g = normalizeStallList(raw);
      return [
        '    {',
        `      "source": ${j(g.source)},`,
        `      "kind": ${j(g.kind)},`,
        `      "is_complete": ${j(g.is_complete)},`,
        `      "as_of": ${j(g.as_of)},`,
        '      "venues": [',
        g.venues.map((v) => `        ${j(v)}`).join(',\n'),
        '      ]',
        '    }',
      ].join('\n');
    });
    blocks.push(['  "stall_lists": [', groups.join(',\n'), '  ]']);
  }
  // 招商：一組（一份公告）一個物件，裡面一個場地一行（招商內容全部在那一行）
  if (b.recruitments) {
    const groups = b.recruitments.map((raw) => {
      const g = normalizeRecruitmentNotice(raw);
      return [
        '    {',
        `      "source": ${j(g.source)},`,
        '      "venues": [',
        g.venues.map((v) => `        ${j(v)}`).join(',\n'),
        '      ]',
        '    }',
      ].join('\n');
    });
    blocks.push(['  "recruitments": [', groups.join(',\n'), '  ]']);
  }
  // 休市：一組（同一份公告、日期相同）一個物件，裡面一段一行、一個場地一行
  if (b.closures) {
    const groups = b.closures.map((raw) => {
      const g = normalizeClosureNotice(raw);
      return [
        '    {',
        `      "source": ${j(g.source)},`,
        '      "periods": [',
        g.periods.map((c) => `        ${j(c)}`).join(',\n'),
        '      ],',
        '      "venues": [',
        g.venues.map((v) => `        ${j(v)}`).join(',\n'),
        '      ]',
        '    }',
      ].join('\n');
    });
    blocks.push(['  "closures": [', groups.join(',\n'), '  ]']);
  }
  if (b.addresses) {
    blocks.push(['  "addresses": [', b.addresses.map((l) => `    ${j(normalizeAddress(l))}`).join(',\n'), '  ]']);
  }
  if (b.closed_venues) {
    blocks.push([
      '  "closed_venues": [',
      b.closed_venues.map((l) => `    ${j(normalizeClosedVenue(l))}`).join(',\n'),
      '  ]',
    ]);
  }
  if (b.contacts) {
    blocks.push(['  "contacts": [', b.contacts.map((l) => `    ${j(normalizeContact(l))}`).join(',\n'), '  ]']);
  }
  if (b.fee_ends) {
    blocks.push(['  "fee_ends": [', b.fee_ends.map((l) => `    ${j(normalizeFeeEnd(l))}`).join(',\n'), '  ]']);
  }
  // 最後一段以外，每段的最後一行加逗號
  const body = blocks.flatMap((lines, i) =>
    i === blocks.length - 1 ? lines : [...lines.slice(0, -1), `${lines[lines.length - 1]},`],
  );
  return [
    '{',
    `  "format": ${j(b.format)},`,
    `  "id": ${j(b.id)},`,
    `  "label": ${j(b.label)},`,
    `  "made_on": ${j(b.made_on)},`,
    `  "publish": ${j(b.publish)},`,
    `  "replace_drafts": ${j(b.replace_drafts)},`,
    ...body,
    '}',
    '',
  ].join('\n');
}

/** 寫入包的摘要（命令列與測試用）：每種資料幾筆 */
export function bundleCounts(b: WriteBundle): Record<ImportEntityType, number> {
  const out: Record<ImportEntityType, number> = { venues: 0, venue_sessions: 0, stall_fee_plans: 0 };
  for (const f of b.files) out[f.entity_type] += f.rows.length;
  return out;
}
