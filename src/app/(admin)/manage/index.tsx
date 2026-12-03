/**
 * 網頁版的 /manage：直接導回首頁。管理介面只在 iOS／Android（index.native.tsx，ADR-0003）。
 * Expo Router 要求平台專用的路由檔旁邊一定要有這個不帶平台的版本。
 */
import { Redirect } from 'expo-router';

export default function VenueListScreenWeb() {
  return <Redirect href="/" />;
}
