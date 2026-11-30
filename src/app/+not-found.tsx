import { Stack, useRouter } from 'expo-router';
import {
  MapPinOff,
} from '@/components/common/icons';

import { Button } from '@/components/common/Button';
import { Screen } from '@/components/common/Screen';
import { EmptyState } from '@/components/common/StateViews';

export default function NotFound() {
  const router = useRouter();
  return (
    <Screen>
      <Stack.Screen options={{ title: '找不到頁面' }} />
      <EmptyState
        icon={MapPinOff}
        title="找不到這個頁面"
        action={<Button label="回到地圖" onPress={() => router.replace('/')} />}
      />
    </Screen>
  );
}
