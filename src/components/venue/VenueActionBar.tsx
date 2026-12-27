/**
 * 場地頁底部固定行動列（APP_SPEC §4.4 第 10 項、DESIGN §5.12）：導航｜電話｜報名／官網／社群｜收藏。
 *
 * - 放哪些按鈕由 venueActionBar 決定（src/lib/venueActions.ts，有測試）：沒有資料的不放，收藏一定有。
 * - 放在 Screen 的 footer：內容區在行動列上方結束，最後一張卡片捲得到、不會被蓋住；底部安全區（Home 指示條）
 *   留在行動列裡面，按鈕不會落在指示條上。
 * - 每格 56pt 高（觸控下限 44pt）；字級上限 1.5 倍（actionBarStyles.ts 寫了為什麼可以設上限）。
 * - 按下先記 outbound_click 再開連結（打不開也算意圖，同頁面裡的按鈕）；surface 一樣是 venue_detail（同一頁）。
 * - 提示顯示在按鈕列上方、整條寬度：撥號的分機（iOS 跳出「撥打」確認時就看得到）、不能撥號、收藏讀取失敗與沒存成功、
 *   標題列「分享」的結果（shareNote：捲到哪裡都看得到）。
 *   不用 Alert：網頁版的 Alert.alert 沒有作用。
 * - 無障礙：按鈕列是 toolbar（網頁 role="toolbar"），名稱「常用操作」；每顆按鈕的名稱以畫面上的字開頭
 *   （電話另外念號碼與分機），和頁面裡的「打電話 04-…」「官方網站」「前往報名頁面」不同名，分得出是哪一顆。
 */
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/common/AppText';
import { ExternalLink, Globe, Navigation, Phone, Users, type LucideIcon } from '@/components/common/icons';
import { FontScaleCap } from '@/constants/fontScale';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { OutboundTarget } from '@/lib/analyticsEvents';
import {
  callAccessibilityLabel,
  dialExtensionHint,
  dialFailedMessage,
  venueActionBar,
  type LinkAction,
} from '@/lib/venueActions';
import { trackOutboundClick } from '@/services/analytics';
import type { VenueDetail } from '@/types/domain';

import { actionBarStyles } from './actionBarStyles';
import { FavoriteButton, FavoriteNotices } from './FavoriteButton';

/** 分機提示留多久（毫秒）：撥號確認與接通前看得到就夠了；不能撥號的說明不會自己消失（要抄號碼） */
const DIAL_HINT_MS = 15000;

/** 與頁面裡同一個動作的按鈕用同一個圖示（官方網站 Globe、社群專頁 Users、前往報名頁面 ExternalLink） */
const LINK_ICON: Readonly<Record<LinkAction['kind'], LucideIcon>> = {
  apply: ExternalLink,
  website: Globe,
  social: Users,
};

const LINK_HINT: Readonly<Record<LinkAction['kind'], string>> = {
  apply: '開啟主辦單位的報名頁面',
  website: '開啟官方網站',
  social: '開啟社群專頁',
};

type DialNote = { kind: 'ext' | 'failed'; text: string };

function BarButton({
  icon: Icon,
  label,
  accessibilityLabel,
  accessibilityHint,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      style={({ pressed }) => [
        actionBarStyles.button,
        { backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
      ]}>
      <Icon size={22} color={colors.text} />
      <AppText variant="captionStrong" maxFontSizeMultiplier={FontScaleCap.actionBar}>
        {label}
      </AppText>
    </Pressable>
  );
}

/** now：場地頁的共用時鐘（useClock('minute')），和頁面裡的招商模組同一個「現在」，截止後兩邊一起換 */
export function VenueActionBar({ venue, now, shareNote }: { venue: VenueDetail; now: Date; shareNote: string | null }) {
  const { colors } = useAppTheme();
  const insets = useSafeAreaInsets();
  const [dialNote, setDialNote] = useState<DialNote | null>(null);
  const { navigate, call, link } = venueActionBar(venue, Platform.OS, now);

  useEffect(() => {
    if (dialNote?.kind !== 'ext') return;
    const timer = setTimeout(() => setDialNote(null), DIAL_HINT_MS);
    return () => clearTimeout(timer);
  }, [dialNote]);

  const open = (url: string, target: OutboundTarget) => {
    trackOutboundClick(venue.id, target, 'venue_detail');
    setDialNote(null);
    Linking.openURL(url).catch(() => undefined);
  };

  const onCall = () => {
    if (!call) return;
    trackOutboundClick(venue.id, 'contact_phone', 'venue_detail');
    const hint = dialExtensionHint(call);
    setDialNote(hint ? { kind: 'ext', text: hint } : null);
    Linking.openURL(call.telUrl).catch(() => setDialNote({ kind: 'failed', text: dialFailedMessage(call) }));
  };

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.card,
          borderTopColor: colors.border,
          paddingBottom: Math.max(insets.bottom, Spacing.sm),
        },
      ]}>
      <View style={styles.inner}>
        {dialNote ? (
          <AppText
            variant={dialNote.kind === 'failed' ? 'body' : 'captionStrong'}
            color={dialNote.kind === 'failed' ? 'danger' : 'text'}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            selectable
            tabular
            style={styles.notice}>
            {dialNote.text}
          </AppText>
        ) : null}
        {shareNote ? (
          <AppText variant="captionStrong" accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.notice}>
            {shareNote}
          </AppText>
        ) : null}
        <FavoriteNotices style={styles.notice} />
        <View accessibilityRole="toolbar" accessibilityLabel="常用操作" style={styles.row}>
          {navigate ? (
            <BarButton
              icon={Navigation}
              label="導航"
              accessibilityHint={`在${navigate.app}開啟${venue.name}的位置`}
              onPress={() => open(navigate.url, navigate.target)}
            />
          ) : null}
          {call ? (
            <BarButton
              icon={Phone}
              label="電話"
              accessibilityLabel={callAccessibilityLabel(call)}
              accessibilityHint="撥給管理或主辦單位"
              onPress={onCall}
            />
          ) : null}
          {link ? (
            <BarButton
              icon={LINK_ICON[link.kind]}
              label={link.label}
              accessibilityHint={LINK_HINT[link.kind]}
              onPress={() => open(link.url, link.target)}
            />
          ) : null}
          <FavoriteButton
            venue={{
              id: venue.id,
              name: venue.name,
              countyName: venue.countyName,
              districtName: venue.districtName,
              isDemo: venue.isDemo,
            }}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.xs },
  inner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    paddingHorizontal: Spacing.sm,
    gap: Spacing.xs,
  },
  row: { flexDirection: 'row', gap: Spacing.xs },
  // 提示的字與按鈕的內容對齊，不貼著螢幕邊
  notice: { paddingHorizontal: Spacing.xs },
});
