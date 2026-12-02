/**
 * 網頁版的 /staff：直接導回首頁。
 * 管理員登入只在 iOS／Android（staff.native.tsx）。GitHub Pages 無法設定 CSP，一個 XSS 就能偷走管理員 session，
 * 所以網頁版不提供任何管理介面（ADR-0003 §2）：這個路由導回首頁、「我的」不顯示入口、session 不保存。
 * 注意：Expo Router 的網頁打包仍會把 staff.native.tsx 編成一個「不會被載入」的分塊（2026-12-02 用 source map 確認）；
 * ADR-0003 允許管理畫面的程式碼出現在公開 bundle（裡面沒有任何 secret），加密儲存與鑰匙圈模組則確實不在網頁版。
 * Expo Router 要求平台專用的路由檔旁邊一定要有這個不帶平台的版本。
 */
import { Redirect } from 'expo-router';

export default function StaffScreenWeb() {
  return <Redirect href="/" />;
}
