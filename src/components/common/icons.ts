/**
 * Lucide 圖示集中出口。
 *
 * 一律從 `lucide-react-native/icons/<名稱>` 逐一匯入：Metro 不做 tree-shaking，
 * 從套件根目錄匯入會把 1,700+ 個圖示全部打包，拖慢冷啟動。
 * 新增圖示時在這裡加一行，畫面一律 `import { X } from '@/components/common/icons'`。
 */
export type { LucideIcon, LucideProps } from 'lucide-react-native';

export { default as BadgeCheck } from 'lucide-react-native/icons/badge-check';
export { default as Ban } from 'lucide-react-native/icons/ban';
export { default as Bookmark } from 'lucide-react-native/icons/bookmark';
export { default as BookmarkCheck } from 'lucide-react-native/icons/bookmark-check';
export { default as Building2 } from 'lucide-react-native/icons/building-complex';
export { default as CalendarClock } from 'lucide-react-native/icons/calendar-clock';
export { default as CalendarDays } from 'lucide-react-native/icons/calendar-days';
// 例外休市（場地頁「近期休市」）
export { default as CalendarOff } from 'lucide-react-native/icons/calendar-off';
// 結束營業時段（「結束這個時段」按鈕）
export { default as CalendarX } from 'lucide-react-native/icons/calendar-x';
export { default as Check } from 'lucide-react-native/icons/check';
export { default as ChevronDown } from 'lucide-react-native/icons/chevron-down';
export { default as ChevronRight } from 'lucide-react-native/icons/chevron-right';
// 展開／收起的列（「我的 → 清除快取」的確認區）
export { default as ChevronUp } from 'lucide-react-native/icons/chevron-up';
// 單選清單（「改行政區」選哪一區）：選了 CircleDot、沒選 Circle（形狀不同，不只靠顏色區分，DESIGN §5）
export { default as Circle } from 'lucide-react-native/icons/circle';
export { default as CircleAlert } from 'lucide-react-native/icons/circle-exclamation-point';
export { default as CircleCheck } from 'lucide-react-native/icons/circle-check';
export { default as CircleDot } from 'lucide-react-native/icons/circle-dot';
export { default as CircleHelp } from 'lucide-react-native/icons/circle-question-mark';
// 暫停營業（場地頁橫幅、徽章、收藏清單）
export { default as CirclePause } from 'lucide-react-native/icons/circle-pause';
export { default as CirclePlus } from 'lucide-react-native/icons/circle-plus';
export { default as ClipboardList } from 'lucide-react-native/icons/clipboard-list';
export { default as Clock } from 'lucide-react-native/icons/clock';
export { default as Compass } from 'lucide-react-native/icons/compass';
export { default as Construction } from 'lucide-react-native/icons/construction';
export { default as Database } from 'lucide-react-native/icons/database';
// 已歇業（場地頁橫幅、徽章、收藏清單）
export { default as DoorClosed } from 'lucide-react-native/icons/door-closed';
// 水電（DESIGN §4.1）：有水 Droplets、無水 DropletOff（lucide 沒有 droplets-off，用單滴的 off 版）
export { default as DropletOff } from 'lucide-react-native/icons/droplet-off';
export { default as Droplets } from 'lucide-react-native/icons/droplets';
export { default as ExternalLink } from 'lucide-react-native/icons/external-link';
// 發佈／改回草稿（管理員）：發佈 Eye（所有人都看得到）、改回草稿 EyeOff（只有管理員看得到）
export { default as Eye } from 'lucide-react-native/icons/eye';
export { default as EyeOff } from 'lucide-react-native/icons/eye-off';
// CSV 匯出（管理員）：匯出 FileDown；分享檔案用 iOS 分享選單的樣子（方框加向上箭頭）
export { default as FileDown } from 'lucide-react-native/icons/file-down';
export { default as Flag } from 'lucide-react-native/icons/flag';
export { default as Globe } from 'lucide-react-native/icons/globe';
export { default as Inbox } from 'lucide-react-native/icons/inbox';
export { default as Info } from 'lucide-react-native/icons/info';
export { default as KeyRound } from 'lucide-react-native/icons/key-round';
export { default as Landmark } from 'lucide-react-native/icons/landmark';
// 改行政區（場地管理頁「位置」、改位置與改行政區的成功畫面）：有邊界的一塊地
export { default as LandPlot } from 'lucide-react-native/icons/land-plot';
export { default as List } from 'lucide-react-native/icons/list';
export { default as ListChecks } from 'lucide-react-native/icons/list-checks';
export { default as ListFilter } from 'lucide-react-native/icons/list-filter';
export { default as LocateFixed } from 'lucide-react-native/icons/locate-fixed';
export { default as Lock } from 'lucide-react-native/icons/lock';
export { default as LogIn } from 'lucide-react-native/icons/log-in';
export { default as LogOut } from 'lucide-react-native/icons/log-out';
export { default as MapIcon } from 'lucide-react-native/icons/map';
export { default as MapPin } from 'lucide-react-native/icons/map-pin';
export { default as MapPinned } from 'lucide-react-native/icons/map-pinned';
export { default as MapPinOff } from 'lucide-react-native/icons/map-pin-off';
export { default as Megaphone } from 'lucide-react-native/icons/megaphone';
export { default as MoonStar } from 'lucide-react-native/icons/moon-star';
export { default as Navigation } from 'lucide-react-native/icons/navigation';
export { default as Pencil } from 'lucide-react-native/icons/pencil';
// 場地頁「打電話」（管理或主辦單位的電話；DESIGN §5.12）
export { default as Phone } from 'lucide-react-native/icons/phone';
export { default as Plus } from 'lucide-react-native/icons/plus';
// 「我的 → 清除快取」（清掉後重新從網路讀）
export { default as RefreshCw } from 'lucide-react-native/icons/refresh-cw';
export { default as RotateCcw } from 'lucide-react-native/icons/rotate-ccw';
export { default as Scale } from 'lucide-react-native/icons/scale';
export { default as Search } from 'lucide-react-native/icons/search';
export { default as Share } from 'lucide-react-native/icons/share';
export { default as ShieldAlert } from 'lucide-react-native/icons/shield-exclamation-point';
export { default as ShieldCheck } from 'lucide-react-native/icons/shield-check';
export { default as ShieldQuestion } from 'lucide-react-native/icons/shield-question-mark';
export { default as ShoppingBag } from 'lucide-react-native/icons/shopping-bag';
// 場地類型「民有市場」：和公有市場（Store）形狀不同，不只靠顏色區分（DESIGN §5）
export { default as ShoppingBasket } from 'lucide-react-native/icons/shopping-basket';
export { default as SlidersHorizontal } from 'lucide-react-native/icons/sliders-horizontal';
// 勾選框（管理員「確認資料仍正確」一次勾多筆）：未勾 Square、已勾 SquareCheck
export { default as Square } from 'lucide-react-native/icons/square';
export { default as SquareCheck } from 'lucide-react-native/icons/square-check';
export { default as Store } from 'lucide-react-native/icons/store';
export { default as Sun } from 'lucide-react-native/icons/sun';
export { default as Sunrise } from 'lucide-react-native/icons/sunrise';
export { default as Sunset } from 'lucide-react-native/icons/sunset';
export { default as Tent } from 'lucide-react-native/icons/tent';
export { default as Trash2 } from 'lucide-react-native/icons/trash';
export { default as TreePalm } from 'lucide-react-native/icons/tree-palm';
// lucide 1.84 的正式名稱是 triangle-exclamation-point；triangle-alert 只是改名後保留的別名（STRICT_API.md 問題 2）
export { default as TriangleAlert } from 'lucide-react-native/icons/triangle-exclamation-point';
export { default as User } from 'lucide-react-native/icons/user';
// 社群專頁（場地頁的按鈕；lucide 不收品牌圖示，用「社群」的意思）
export { default as Users } from 'lucide-react-native/icons/users';
export { default as Wallet } from 'lucide-react-native/icons/wallet';
// 離線（DESIGN §5.10 網路橫幅、全頁「目前離線」）
export { default as WifiOff } from 'lucide-react-native/icons/wifi-off';
export { default as Wrench } from 'lucide-react-native/icons/wrench';
export { default as X } from 'lucide-react-native/icons/x';
export { default as Zap } from 'lucide-react-native/icons/zap';
export { default as ZapOff } from 'lucide-react-native/icons/zap-off';
