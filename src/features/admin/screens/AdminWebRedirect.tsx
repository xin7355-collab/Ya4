/**
 * 管理畫面的網頁版：直接導回首頁，不出現任何管理介面或登入（`e2e/admin-web.spec.ts` 鎖住）。
 * GitHub Pages 無法設定 CSP，一個 XSS 就能偷走管理員 session，所以網頁版不提供管理介面（ADR-0003 §2）：
 * 管理路由導回首頁、「我的」不顯示入口、session 不保存。
 * 這個資料夾的每個 XScreen.tsx（網頁版）都轉出這個；XScreen.native.tsx 才是畫面本體。Metro 依平台只打包
 * 其中一份，管理畫面與它用到的程式就不會進網頁版的 JS（路由檔層級的 *.native.tsx 做不到，見 ADR-0003 補充）。
 */
import { Redirect } from 'expo-router';

export function AdminWebRedirect() {
  return <Redirect href="/" />;
}
