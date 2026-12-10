/**
 * 管理模式「管理的縣市」（Zustand，不持久化）：管理首頁與場地清單切換，其他管理畫面跟著用；
 * 重開 App 回到預設的臺中市（理由與規則見 src/features/admin/adminCounty.ts）。
 */
import { create } from 'zustand';

import { ADMIN_DEFAULT_COUNTY_CODE, isAdminCountyCode } from '@/features/admin/adminCounty';

interface AdminCountyState {
  countyCode: string;
  /** 不是 22 縣市之一的代碼不理會（維持原本的縣市） */
  setCountyCode: (code: string) => void;
}

export const useAdminCountyStore = create<AdminCountyState>()((set) => ({
  countyCode: ADMIN_DEFAULT_COUNTY_CODE,
  setCountyCode: (code) => {
    if (isAdminCountyCode(code)) set({ countyCode: code });
  },
}));

/** 目前管理的縣市代碼（只在換縣市時讓畫面重畫） */
export const useAdminCountyCode = () => useAdminCountyStore((s) => s.countyCode);
