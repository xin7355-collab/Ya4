/**
 * 五個分頁（JS Tabs）：地圖／找攤位／投稿／收藏／我的（DESIGN §5.1）。
 * 「找攤位」檔名沿用 explore；圖示用 ListFilter（不用 Search，避免和搜尋列混淆）。
 */
import { Tabs } from 'expo-router/js-tabs';
import {
  Bookmark,
  CirclePlus,
  ListFilter,
  MapIcon,
  User,
} from '@/components/common/icons';

import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabLabel } from '@/components/common/TabLabel';
import { useAppTheme } from '@/hooks/useAppTheme';
import { tabBarContentHeight } from '@/lib/tabBarLayout';

export default function TabsLayout() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  // 系統字級倍率（iPhone「更大的文字」）：分頁標籤最多放大 1.5 倍，分頁列跟著加高（中文標籤比預設 49pt 需要更高）
  const { fontScale } = useWindowDimensions();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.tint,
        tabBarInactiveTintColor: colors.tabInactive,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          height: tabBarContentHeight(fontScale) + insets.bottom,
        },
        // 分頁標籤跟著系統字級放大、上限 1.5 倍（DESIGN §3.1；React Navigation 的標籤不能設上限，理由見 TabLabel）
        tabBarLabel: ({ color, children, position }) => (
          <TabLabel color={color} position={position}>
            {children}
          </TabLabel>
        ),
        sceneStyle: { backgroundColor: colors.background },
      }}>
      <Tabs.Screen
        name="index"
        options={{ title: '地圖', tabBarIcon: ({ color, size }) => <MapIcon color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="explore"
        options={{ title: '找攤位', tabBarIcon: ({ color, size }) => <ListFilter color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="submit"
        options={{ title: '投稿', tabBarIcon: ({ color, size }) => <CirclePlus color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="favorites"
        options={{ title: '收藏', tabBarIcon: ({ color, size }) => <Bookmark color={color} size={size} /> }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: '我的', tabBarIcon: ({ color, size }) => <User color={color} size={size} /> }}
      />
    </Tabs>
  );
}
