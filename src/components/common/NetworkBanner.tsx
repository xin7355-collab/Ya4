/**
 * 網路橫幅（DESIGN §5.10、ADR-0016）：標題列正下方、全寬、不跟著捲動。
 *
 * - 離線：「目前離線，顯示上次儲存的資料（更新於 今天 14:20）」；畫面上沒有資料時「目前離線，連上網路後會自動更新」。
 * - 有網路但重新整理失敗、手上有舊資料：「資料暫時無法更新，顯示上次儲存的資料」。
 * - 限流：「操作太頻繁，請稍後再試」，不放重試（狂按一樣會被擋）。
 * - 恢復連線：QueryClient 自動重抓（refetchOnReconnect），橫幅跟著收起，不用使用者動手。
 * - 網頁版的資料檔超過 3 天沒有換新：說資料是哪一天整理的（ADR-0022），不放重試。
 * 文字與判斷都在 src/lib/networkBanner.ts（有 jest 測試），這裡只負責畫出來與「重試」。
 *
 * 外層的 live region 一直都在（沒有橫幅時是空的、不佔高度）：網頁的 aria-live 要在內容出現「之前」就存在，
 * 讀螢幕軟體才會唸新出現的橫幅；出現時才插入整個區塊，很多讀螢幕軟體不唸。
 * iOS 的 VoiceOver 不支援 live region：連線狀態改變由 src/services/network 全 App 唸一次，
 * 「還是沒有連上網路」由這裡的重試唸。
 */
import { useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Clock, TriangleAlert, WifiOff, type LucideIcon } from '@/components/common/icons';
import { MIN_TOUCH, MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { useDataFilesGeneratedAt } from '@/hooks/useDataFilesGeneratedAt';
import { useIsOnline } from '@/hooks/useIsOnline';
import {
  STILL_OFFLINE_TEXT,
  bannerShowsRetry,
  networkBannerModel,
  networkBannerText,
  oldFilesBannerModel,
  shouldRefetchOnRetry,
  type BannerQuery,
  type NetworkBannerModel,
} from '@/lib/networkBanner';
import { connectivity } from '@/services/network';

/** 這一頁的資料查詢（useQuery／useInfiniteQuery 的結果直接傳進來） */
export interface NetworkBannerQuery extends BannerQuery {
  refetch: (options?: { cancelRefetch?: boolean }) => Promise<unknown>;
}

const NO_QUERIES: readonly NetworkBannerQuery[] = [];

export function NetworkBanner({ queries = NO_QUERIES }: { queries?: readonly NetworkBannerQuery[] }) {
  const online = useIsOnline();
  const { data: generatedAt = null } = useDataFilesGeneratedAt();
  const today = useClock('day');
  const model = networkBannerModel(online, queries) ?? oldFilesBannerModel(generatedAt, today);
  return (
    <View accessibilityLiveRegion="polite">
      {/* 連線狀態一改變就整個重來：「還是沒有連上網路」只屬於這一次離線，下次離線不能一出現就掛著 */}
      {model ? <BannerBody key={online ? 'online' : 'offline'} model={model} queries={queries} /> : null}
    </View>
  );
}

/** DESIGN §5.10：離線 WifiOff、伺服器暫停或錯誤 TriangleAlert、限流 Clock */
const BANNER_ICONS: Readonly<Record<'offline' | 'stale' | 'rateLimited', LucideIcon>> = {
  offline: WifiOff,
  stale: TriangleAlert,
  rateLimited: Clock,
};

const iconKey = (model: NetworkBannerModel) =>
  model.kind === 'offline' ? 'offline' : model.kind === 'stale' && model.rateLimited ? 'rateLimited' : 'stale';

function BannerBody({ model, queries }: { model: NetworkBannerModel; queries: readonly NetworkBannerQuery[] }) {
  const { colors } = useAppTheme();
  // 「更新於 今天 14:20」：過了午夜要變「昨天」，用共用時鐘（ADR-0015）
  const now = useClock('minute');
  const [retrying, setRetrying] = useState(false);
  const [stillOffline, setStillOffline] = useState(false);
  const Icon = BANNER_ICONS[iconKey(model)];
  const text = networkBannerText(model, now);

  const retry = async () => {
    setRetrying(true);
    try {
      // 先重查連線：剛連上但系統事件還沒來時，這一下就會收起橫幅並觸發自動重抓
      const online = await connectivity.refresh();
      // cancelRefetch: false——剛恢復連線時 QueryClient 已經在重抓，不要取消重來（多打一次 API）
      await Promise.all(
        queries.filter(shouldRefetchOnRetry).map((q) => q.refetch({ cancelRefetch: false }).catch(() => undefined)),
      );
      if (!online) {
        setStillOffline(true);
        if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(STILL_OFFLINE_TEXT);
      }
    } finally {
      setRetrying(false);
    }
  };

  return (
    <View
      testID="network-banner"
      style={[styles.bar, { backgroundColor: colors.warningBg, borderBottomColor: colors.warningText }]}>
      <View style={styles.inner}>
        <Icon size={20} color={colors.warningText} />
        <View style={styles.texts} accessible>
          <AppText variant="caption" color="warningText" tabular>
            {text}
          </AppText>
          {stillOffline ? (
            <AppText variant="captionStrong" color="warningText">
              {STILL_OFFLINE_TEXT}
            </AppText>
          ) : null}
        </View>
        {bannerShowsRetry(model) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="重試"
            accessibilityHint="重新檢查網路，並重新整理這一頁的資料"
            accessibilityState={{ disabled: retrying, busy: retrying }}
            disabled={retrying}
            onPress={() => void retry()}
            style={({ pressed }) => [
              styles.retry,
              { borderColor: colors.warningText, opacity: pressed ? 0.7 : 1 },
            ]}>
            {retrying ? (
              <ActivityIndicator color={colors.warningText} />
            ) : (
              <AppText variant="captionStrong" color="warningText">
                重試
              </AppText>
            )}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { width: '100%', borderBottomWidth: StyleSheet.hairlineWidth },
  inner: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
  },
  texts: { flex: 1, gap: Spacing.xxs },
  retry: {
    minHeight: MIN_TOUCH,
    minWidth: 64,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
