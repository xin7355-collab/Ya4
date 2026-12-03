/**
 * 網頁版的 /manage/[id]/confirm：直接導回首頁。管理介面只在 iOS／Android（confirm.native.tsx，ADR-0003）。
 */
import { Redirect } from 'expo-router';

export default function ConfirmScreenWeb() {
  return <Redirect href="/" />;
}
