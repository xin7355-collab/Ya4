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

import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppTheme } from '@/hooks/useAppTheme';

/** 分頁列內容高度（不含底部安全區）：中文標籤需要比預設 49pt 高一點才不會被裁切 */
const TAB_BAR_CONTENT_HEIGHT = 56;

export default function TabsLayout() {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.tint,
        tabBarInactiveTintColor: colors.tabInactive,
        tabBarStyle: {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          height: TAB_BAR_CONTENT_HEIGHT + insets.bottom,
        },
        tabBarLabelStyle: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
        // 分頁標籤跟隨系統動態字級（不關 allowFontScaling，DESIGN §3.1）
        tabBarAllowFontScaling: true,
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
