/**
 * 網頁版的 /manage/[id]/new-session：直接導回首頁。管理介面只在 iOS／Android（new-session.native.tsx，ADR-0003）。
 */
import { Redirect } from 'expo-router';

export default function NewSessionScreenWeb() {
  return <Redirect href="/" />;
}
