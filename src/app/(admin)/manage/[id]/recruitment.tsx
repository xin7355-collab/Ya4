/**
 * 網頁版的 /manage/[id]/recruitment：直接導回首頁。管理介面只在 iOS／Android（recruitment.native.tsx，ADR-0003）。
 */
import { Redirect } from 'expo-router';

export default function RecruitmentScreenWeb() {
  return <Redirect href="/" />;
}
