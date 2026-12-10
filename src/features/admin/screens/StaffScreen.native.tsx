/**
 * 管理員登入與管理模式（路由 /staff；只在 iOS／Android，網頁版 StaffScreen.tsx 導回首頁，ADR-0003）。
 * 依登入狀態顯示：登入 → 設定兩步驟驗證 → 輸入驗證碼 → 管理模式。
 */
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { AdminHome } from '@/components/admin/AdminHome';
import { StaffLoginForm } from '@/components/admin/StaffLoginForm';
import { TotpCodeForm } from '@/components/admin/TotpCodeForm';
import { TotpSetup } from '@/components/admin/TotpSetup';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Lock, RotateCcw } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { Spacing } from '@/constants/theme';
import { useMyRoles, useStaffActions, useStaffStep } from '@/features/account/useStaff';
import { AdminCountyPicker } from '@/features/admin/AdminCountyPicker';
import { AdminDashboardSection } from '@/features/admin/AdminDashboardSection';
import { StaffAuthError, type TotpEnrollment } from '@/services/auth/staffAuth';
import { isSupabaseConfigured } from '@/services/supabase/client';

/** 只顯示我們自己翻好的中文訊息；其他未知錯誤給通用說明，不顯示英文原文 */
function messageOf(error: unknown): string | null {
  if (!error) return null;
  return error instanceof StaffAuthError ? error.message : '發生問題，請稍後再試；一直失敗就把畫面截圖給 Claude 看。';
}

const TITLES = {
  'signed-out': '管理員登入',
  enroll: '設定兩步驟驗證',
  challenge: '兩步驟驗證',
  ready: '管理模式',
} as const;

export default function StaffScreen() {
  const step = useStaffStep();
  const actions = useStaffActions();
  const ready = step.data?.kind === 'ready';
  const roles = useMyRoles(ready);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);

  if (!isSupabaseConfigured) {
    return (
      <Screen>
        <Stack.Screen options={{ title: '管理員登入' }} />
        <EmptyState icon={Lock} title="示意資料模式不能登入" message="這個版本沒有連線雲端資料庫，只能瀏覽示意資料。" />
      </Screen>
    );
  }

  let body: React.ReactNode;
  if (step.isPending) {
    body = <ListSkeleton rows={2} />;
  } else if (step.isError) {
    body = (
      <Card>
        <AppText variant="body" accessibilityRole="alert" style={styles.gapBottom}>
          {messageOf(step.error)}
        </AppText>
        <Button label="再試一次" icon={RotateCcw} onPress={() => void step.refetch()} />
      </Card>
    );
  } else if (step.data.kind === 'signed-out') {
    body = (
      <StaffLoginForm
        busy={actions.signIn.isPending}
        error={messageOf(actions.signIn.error)}
        onSubmit={(email, password) => actions.signIn.mutate({ email, password })}
      />
    );
  } else if (step.data.kind === 'enroll') {
    body = (
      <TotpSetup
        enrollment={enrollment}
        starting={actions.enroll.isPending}
        startError={messageOf(actions.enroll.error)}
        onStart={() => actions.enroll.mutate(undefined, { onSuccess: setEnrollment })}
        verifying={actions.verify.isPending}
        verifyError={messageOf(actions.verify.error)}
        onVerify={(code) => {
          if (enrollment) actions.verify.mutate({ factorId: enrollment.factorId, code });
        }}
      />
    );
  } else if (step.data.kind === 'challenge') {
    const { factorId } = step.data;
    body = (
      <Card>
        <AppText variant="body" color="textSecondary" style={styles.gapBottom}>
          請輸入驗證器上的 6 位數驗證碼。
        </AppText>
        <TotpCodeForm
          busy={actions.verify.isPending}
          error={messageOf(actions.verify.error)}
          submitLabel="確認"
          onSubmit={(code) => actions.verify.mutate({ factorId, code })}
        />
      </Card>
    );
  } else {
    body = (
      <AdminHome
        roles={roles.data}
        loading={roles.isPending}
        error={messageOf(roles.error)}
        onRecheck={() => void roles.refetch()}
        onSignOut={() => actions.signOut.mutate()}
        signingOut={actions.signOut.isPending}
        countyPicker={roles.data?.isAdmin ? <AdminCountyPicker /> : null}
        dashboard={
          roles.data?.isAdmin ? (
            <AdminDashboardSection
              onReLogin={() => actions.signOut.mutate()}
              reLoggingIn={actions.signOut.isPending}
              onOpenVenueList={(filters) => router.push({ pathname: '/manage', params: { ...filters } })}
              onOpenBulkPublish={() => router.push('/manage/publish')}
            />
          ) : null
        }
        onNewVenue={() => router.push('/new-venue')}
        onImport={() => router.push('/manage/import')}
        onVenueList={() => router.push('/manage')}
        onStaleList={() => router.push('/manage/stale')}
        onExport={() => router.push('/manage/export')}
      />
    );
  }

  const title = step.data ? TITLES[step.data.kind] : '管理員登入';
  return (
    <Screen>
      <Stack.Screen options={{ title }} />
      <AppText variant="title" accessibilityRole="header" style={styles.gapBottom}>
        {title}
      </AppText>
      {body}
      {step.data && step.data.kind !== 'signed-out' && step.data.kind !== 'ready' ? (
        <Button
          label="登出"
          variant="outline"
          loading={actions.signOut.isPending}
          onPress={() => actions.signOut.mutate()}
          style={styles.gapTop}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  gapBottom: { marginBottom: Spacing.md },
  gapTop: { marginTop: Spacing.lg },
});
