/**
 * 管理員 session 在儲存裡的 key（固定值：登出失敗時要能自己清掉，見 staffAuth.signOutStaff）。
 * 獨立成不分平台的檔案：sessionStorage.native.ts 不能從 './sessionStorage' 匯入——
 * 在 iOS／Android（含 jest）那個路徑會解析回 .native 自己，變成無限遞迴。
 */
export const STAFF_SESSION_KEY = 'vl-staff-session';
