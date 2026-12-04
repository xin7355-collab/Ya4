/**
 * 管理畫面的共用門檻（features/admin/screens 裡除了 /staff 以外的每個原生畫面都包在這裡面；
 * src/features/account/__tests__/staffAccess.test.ts 會擋漏包的畫面）：
 * 示意資料模式、讀取中、讀不到權限、未登入或不是管理員時顯示對應畫面；是管理員才顯示內容。
 *
 * - 要顯示什麼由 adminAccess 決定（src/lib/adminAccess.ts，jest 窮舉：只有一種組合會顯示內容）
 * - 內容（children）只在管理員時才掛上：裡面的查詢不會在未登入時發出
 * - 讀權限失敗（網路）時顯示「重新載入」，不誤說成「這個帳號不是管理員」
 * - 真正的權限把關在資料庫（每個 admin RPC 第一行 is_admin()＝admin 角色＋aal2）；這裡只決定顯示什麼
 */
import { Stack, router } from 'expo-router';
import type { ReactNode } from 'react';

import { Button } from '@/components/common/Button';
import { Lock, LogIn } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { useMyRoles, useStaffStep } from '@/features/account/useStaff';
import { adminAccess } from '@/lib/adminAccess';
import { isSupabaseConfigured } from '@/services/supabase/client';

interface Props {
  /** 導覽列標題（內容可以再用 Stack.Screen 改成場地名稱） */
  title: string;
  /** 這個畫面要做的事（「新增場地」「管理場地」），放進說明文字 */
  needs: string;
  children: ReactNode;
}

export function AdminGate({ title, needs, children }: Props) {
  const step = useStaffStep();
  const ready = step.data?.kind === 'ready';
  const roles = useMyRoles(ready);
  const header = <Stack.Screen options={{ title }} />;
  const access = adminAccess({
    configured: isSupabaseConfigured,
    stepPending: step.isPending,
    step: step.data?.kind,
    roles: { pending: roles.isPending, failed: roles.isError, roles: roles.data },
  });

  if (access === 'demo') {
    return (
      <Screen>
        {header}
        <EmptyState icon={Lock} title={`示意資料模式不能${needs}`} message="這個版本沒有連線雲端資料庫。" />
      </Screen>
    );
  }
  if (access === 'checking') {
    return (
      <Screen>
        {header}
        <ListSkeleton rows={3} />
      </Screen>
    );
  }
  if (access === 'roles-error') {
    return (
      <Screen>
        {header}
        <ErrorState title="讀不到管理權限" error={roles.error} onRetry={() => void roles.refetch()} />
      </Screen>
    );
  }
  if (access !== 'admin') {
    return (
      <Screen>
        {header}
        <EmptyState
          icon={Lock}
          title={access === 'not-admin' ? '這個帳號不是管理員' : '請先登入管理員'}
          message={`${needs}需要管理員帳號並完成兩步驟驗證。`}
          action={<Button label="前往管理員登入" icon={LogIn} onPress={() => router.replace('/staff')} />}
        />
      </Screen>
    );
  }
  return (
    <>
      {header}
      {children}
    </>
  );
}
