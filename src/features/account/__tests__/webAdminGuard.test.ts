/**
 * 網頁版的管理相關檔案（*.tsx／*.ts，iOS／Android 用 *.native.*）一律不顯示、不保存（ADR-0003 §2）。
 * e2e 用示意資料打包，抓不到「有連線雲端才出現」的入口；這裡在「已連線雲端」的前提下直接檢查網頁版檔案。
 * 用明確的副檔名載入（jest.requireActual），避免 jest（預設 iOS 平台）解析到 .native 版本。
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('@/services/supabase/client', () => ({ isSupabaseConfigured: true, getSupabase: () => ({}) }));

// 列檔案。刻意不載入 @types/node（理由見 src/components/common/__tests__/icons.test.ts），只宣告用到的最小介面；
// __dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
interface DirEntry {
  name: string;
  isDirectory(): boolean;
}
const { readdirSync } = jest.requireActual<{
  readdirSync(dir: string): string[];
  readdirSync(dir: string, options: { withFileTypes: true }): DirEntry[];
}>('node:fs');
const join = (...parts: string[]) => parts.join('/');

const APP_DIR = join(__dirname, '..', '..', '..', 'app');
const SCREENS_DIR = join(__dirname, '..', '..', 'admin', 'screens');
/** features/admin/screens 裡有原生版的畫面（XScreen.native.tsx）＝每一個都要有導回首頁的網頁版 */
const ADMIN_SCREENS = readdirSync(SCREENS_DIR)
  .filter((f) => f.endsWith('.native.tsx'))
  .map((f) => f.slice(0, -'.native.tsx'.length))
  .sort();

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? filesUnder(p) : [p];
  });
}

describe('網頁版不提供管理員登入（即使已連線雲端資料庫）', () => {
  it('「我的」的入口一律不顯示', () => {
    const { StaffEntry } = jest.requireActual<unknown>('@/components/admin/StaffEntry.tsx') as { StaffEntry: () => unknown };
    expect(StaffEntry()).toBeNull();
  });

  it('角色一律 null（不顯示管理模式）', () => {
    const { useUserRole } = jest.requireActual<unknown>('@/features/account/useUserRole.ts') as { useUserRole: () => unknown };
    expect(useUserRole()).toBeNull();
  });

  // 登入（/staff）、新增場地、場地清單、待更新清單、場地管理頁、新增時段、修改營業時段、新增攤位費、修改攤位費、招商、
  // 確認資料仍正確、修改基本資料：少於 12 個＝畫面被搬走或改名，下面逐一檢查的清單就不完整了
  it('管理畫面都找得到（至少 12 個）', () => {
    expect(ADMIN_SCREENS.length).toBeGreaterThanOrEqual(12);
    expect(ADMIN_SCREENS).toContain('EditVenueScreen');
  });

  it.each(ADMIN_SCREENS)('%s 的網頁版只導回首頁', (name) => {
    const Screen = (
      jest.requireActual<unknown>(`@/features/admin/screens/${name}.tsx`) as { default: () => { props: { href: string } } }
    ).default;
    expect(Screen().props.href).toBe('/');
  });

  // 路由檔的平台版本會被 Expo Router 的 require.context 一起打包進網頁版，連帶把管理用的程式提到網頁一打開
  // 就載入的共用分塊（2026-12-03 量到 23 個管理模組）。平台分流要放在畫面元件（features/admin/screens），
  // 路由檔只轉出（ADR-0003 補充）
  it('路由檔不分平台（src/app 底下沒有 *.native／*.ios／*.android）', () => {
    const offenders = filesUnder(APP_DIR)
      .filter((f) => /\.(native|ios|android)\.[cm]?[tj]sx?$/.test(f))
      .map((f) => f.slice(APP_DIR.length + 1));
    expect(offenders).toEqual([]);
  });

  it('不保存任何登入 session', () => {
    const { staffSessionStorage } = jest.requireActual<unknown>('@/services/auth/sessionStorage.ts') as { staffSessionStorage: unknown };
    expect(staffSessionStorage).toBeUndefined();
  });
});
