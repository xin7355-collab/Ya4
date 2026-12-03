/**
 * 管理模式「場地管理頁」（路由 /manage/[id]；只在 iOS／Android，網頁版 VenueManageScreen.tsx 導回首頁，ADR-0003）。
 * 一個場地的資料完整度（營業時段／攤位費／招商）與「確認資料仍正確」、營業時段、攤位費與招商清單、
 * 「新增營業時段」「新增攤位費」「新增招商資訊」、每個時段的「修改／結束這個時段」、每個方案的「修改這個方案」
 * 與每筆招商的「更新這筆」。
 * 資料用公開場地頁同一個 getVenue（管理員透過 RLS 也讀得到草稿），快取放在管理模式的 key 底下：
 * 登出時清掉、不寫進手機的離線快取。
 */
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { RefreshControl } from 'react-native';
import { useState } from 'react';

import { VenueManageView } from '@/components/admin/VenueManageView';
import { Button } from '@/components/common/Button';
import { List, MapPinOff } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState } from '@/components/common/StateViews';
import { AdminErrorCard } from '@/features/admin/AdminErrorCard';
import { AdminGate } from '@/features/admin/AdminGate';
import { useAdminVenue } from '@/features/admin/useAdmin';

export default function VenueManageScreen() {
  return (
    <AdminGate title="場地管理" needs="管理場地">
      <VenueManageContent />
    </AdminGate>
  );
}

function VenueManageContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const venue = useAdminVenue(id, true);
  const [pulling, setPulling] = useState(false);
  const onRefresh = () => {
    setPulling(true);
    void venue.refetch().finally(() => setPulling(false));
  };

  if (venue.isPending) {
    return (
      <Screen>
        <ListSkeleton rows={4} />
      </Screen>
    );
  }
  if (venue.isError && !venue.data) {
    return (
      <Screen>
        <AdminErrorCard error={venue.error} action="load" onRetry={() => void venue.refetch()} />
      </Screen>
    );
  }
  if (!venue.data) {
    return (
      <Screen>
        <EmptyState
          icon={MapPinOff}
          title="找不到這個場地"
          message="可能已經刪除或合併到別的場地。"
          action={<Button label="回場地清單" icon={List} onPress={() => router.replace('/manage')} />}
        />
      </Screen>
    );
  }

  const v = venue.data;
  return (
    <Screen scrollProps={{ refreshControl: <RefreshControl refreshing={pulling} onRefresh={onRefresh} /> }}>
      <Stack.Screen options={{ title: v.name }} />
      {venue.isRefetchError ? (
        <AdminErrorCard error={venue.error} action="load" onRetry={() => void venue.refetch()} />
      ) : null}
      <VenueManageView
        venue={v}
        now={new Date()}
        onAddSession={() => router.push({ pathname: '/manage/[id]/new-session', params: { id: v.id } })}
        onEditSession={(sid) => router.push({ pathname: '/manage/[id]/edit-session', params: { id: v.id, sid } })}
        onAddFee={() => router.push({ pathname: '/manage/[id]/new-fee', params: { id: v.id } })}
        onEditFee={(pid) => router.push({ pathname: '/manage/[id]/edit-fee', params: { id: v.id, pid } })}
        onAddRecruitment={() => router.push({ pathname: '/manage/[id]/recruitment', params: { id: v.id } })}
        onUpdateRecruitment={(rid) =>
          router.push({ pathname: '/manage/[id]/recruitment', params: { id: v.id, rid } })
        }
        onConfirm={() => router.push({ pathname: '/manage/[id]/confirm', params: { id: v.id } })}
        onOpenPublic={() => router.push({ pathname: '/venue/[id]', params: { id: v.id } })}
      />
    </Screen>
  );
}
