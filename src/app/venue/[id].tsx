/**
 * 場地頁：名稱、類型、區、示意徽章、合法性徽章（點了看說明）、可信度徽章（點了看說明）、營業時段、攤位費模組、
 * 招商、商品分類、攤位營業項目（有政府攤位清冊的場地才有，ADR-0020）、地址＋外部地圖、資料來源（每段資料各自的來源）
 * 與確認日期、回報錯誤（P1b），底部固定行動列（APP_SPEC §4.4 版面順序）。
 * 攤位費與招商區塊各自固定顯示免責文字（Disclaimer，在模組內）。
 * 底部行動列（VenueActionBar）：導航｜電話｜報名／官網／社群｜收藏，捲到哪裡都按得到；收藏只在行動列。
 * 匿名使用統計（ADR-0008）：資料顯示時 venue_viewed（來源由上一頁在導覽前提示，不放網址）；
 * 導航／打電話／官網／社群專頁／報名按鈕在開啟連結前記 outbound_click；「回報錯誤」記 report_opened。
 * 官網、社群專頁的網址只會是 https://（資料表 CHECK；管理員從 App 改的還要通過 private.is_safe_https_url），
 * 畫面上再用 isHttpsLink 擋一次（APP_SPEC §4.4 驗收：非 https:// 的網址不顯示為連結）。
 * 「地點與聯絡」寫出管理或主辦單位（2026-12-25 從標頭移過來：標頭只寫縣市・區，單位名稱沒有標示會被當成地名），
 * 「打電話」只撥這個單位的電話（ContactPhoneButton；看不懂的舊值不顯示）；沒有電話就列可以先問的機關（AskFirstContact）。
 *
 * 暫停營業／已歇業（APP_SPEC §4.4「狀態處理」）：最上面橫幅＋標題列徽章、不標營業中／非營業時間、
 * 招商最上面提醒，已歇業不顯示「前往報名頁面」（src/lib/venueStatus.ts）。
 * 例外休市（venue_closures，春節、颱風…）：營業時段模組列今天起 60 天內的；今天在休市期間，標題列與時段標「今天休市」
 * （src/lib/closures.ts、schedule.ts 的 venueOpenStatus）。
 */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Globe,
  MapPin,
  Users,
} from '@/components/common/icons';
import { useMemo } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton, SkeletonBlock } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { AskFirstContact } from '@/components/venue/AskFirstContact';
import { CredibilityBadge } from '@/components/venue/CredibilityBadge';
import { ContactPhoneButton } from '@/components/venue/ContactPhoneButton';
import { ExternalMapLinks } from '@/components/venue/ExternalMapLinks';
import { FeeModule } from '@/components/venue/FeeModule';
import { GoodsChips } from '@/components/venue/GoodsChips';
import { LegalBadgeButton } from '@/components/venue/LegalBadgeButton';
import { RecruitmentSection } from '@/components/venue/RecruitmentSection';
import { ReportErrorButton } from '@/components/venue/ReportErrorButton';
import { SessionList } from '@/components/venue/SessionList';
import { StallListsSection } from '@/components/venue/StallListsSection';
import { VenueActionBar } from '@/components/venue/VenueActionBar';
import { VenueAvailabilityBadge } from '@/components/venue/VenueAvailabilityBadge';
import { VenueClosureBanner } from '@/components/venue/VenueClosureBanner';
import { VenueMiniMap } from '@/components/venue/VenueMiniMap';
import { VenueSources } from '@/components/venue/VenueSources';
import { DEMO_NOTICE, DISCLAIMER_SHORT } from '@/constants/attribution';
import { OPEN_STATUS, VENUE_KINDS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useVenue } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { formatTaipeiDate } from '@/lib/datetime';
import { isSessionValidOn, toTaipeiClock, venueOpenStatus } from '@/lib/schedule';
import { isHttpsLink } from '@/lib/venueActions';
import { shownAliases } from '@/lib/venueAliases';
import { venueSourceEntries } from '@/lib/venueSources';
import { venueClosureNotice } from '@/lib/venueStatus';
import { peekVenueSource, trackOutboundClick } from '@/services/analytics';
import { useTrackVenueViewed } from '@/services/analytics/hooks';
import { dataMode } from '@/services/repositories';

export default function VenueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors, isDark } = useAppTheme();
  const venueQuery = useVenue(id);
  const { data: venue, isPending, isError, error, refetch } = venueQuery;
  // 網路橫幅（ADR-0016）：離線時說這份資料是幾點讀到的，有網路但重新整理失敗時說「資料暫時無法更新」
  const networkQueries = [venueQuery];
  const viewSource = useMemo(() => peekVenueSource(id), [id]);
  // 營業中、今天有效的時段、招商截止、行動列的「報名」都用同一個「現在」（每分鐘、回到前景時更新；src/lib/clock.ts）
  const now = useClock('minute');
  // 有資料（含離線快取）才算看過；用場地 uuid（路由參數可能是 short_id）
  useTrackVenueViewed(venue?.id, viewSource);

  // 用 isPending 而非 isLoading：App 剛開、離線快取還原中時查詢暫停（isLoading=false），
  // 若用 isLoading 會先閃出「找不到場地」，標題也會卡在「找不到場地」（design-qa 狀態擷取發現）。
  // 背景重新整理失敗但手上已有（離線快取的）資料時，照常顯示資料，不整頁換成錯誤。
  if (isError && !venue) {
    return (
      <Screen networkQueries={networkQueries}>
        <ErrorState error={error} onRetry={() => refetch()} />
      </Screen>
    );
  }
  if (id && isPending) {
    return (
      <Screen networkQueries={networkQueries}>
        <View style={styles.loading}>
          <SkeletonBlock height={30} width="80%" />
          <SkeletonBlock height={16} width="50%" />
          <ListSkeleton rows={3} />
        </View>
      </Screen>
    );
  }
  if (!venue) {
    return (
      <Screen networkQueries={networkQueries}>
        <Stack.Screen options={{ title: '找不到場地' }} />
        <EmptyState
          title="找不到這個場地"
          message="場地可能已下架或合併，請回上一頁重新查詢。"
          action={<Button label="回到地圖" variant="outline" onPress={() => router.replace('/')} />}
        />
      </Screen>
    );
  }

  const kind = VENUE_KINDS[venue.venueKind];
  const KindIcon = kind.icon;
  // 每營業日估算只用目前有效的時段（與 DB 估算相同）
  const today = toTaipeiClock(now).date;
  const recurrences = venue.sessions.filter((s) => isSessionValidOn(s, today)).map((s) => s.recurrence);
  // 資料來源區：頁面上列出來的每一段資料各自的來源（去重、照頁面順序；src/lib/venueSources.ts）
  const sources = venueSourceEntries(venue, today);
  // 例外休市；這版之前存在手機裡的快取沒有這欄（undefined）：當成沒有記錄，不列也不判斷今天休市
  const closures = venue.closures ?? [];
  // 暫停營業、已歇業（整個場地現在不開）：照時段算出的「營業中」是錯的，不算
  const statusNotice = venueClosureNotice(venue.status);
  const openStatus = statusNotice ? null : venueOpenStatus(venue.sessions, now, closures);

  const aliases = shownAliases(venue.name, venue.aliases, `${venue.countyName}${venue.districtName}`);
  const websiteUrl = isHttpsLink(venue.websiteUrl) ? venue.websiteUrl : null;
  const socialUrl = isHttpsLink(venue.socialUrl) ? venue.socialUrl : null;

  return (
    <Screen footer={<VenueActionBar venue={venue} now={now} />} networkQueries={networkQueries}>
      <Stack.Screen options={{ title: venue.name.replace('【示意】', '') }} />

      {statusNotice ? <VenueClosureBanner notice={statusNotice} verifiedAt={venue.verifiedAt} source={venue.source} /> : null}

      <View style={styles.hero}>
        <View style={styles.badges}>
          {venue.isDemo ? <DemoBadge /> : null}
          {statusNotice ? <VenueAvailabilityBadge availability={statusNotice.status} /> : null}
          <Badge label={kind.label} icon={KindIcon} color={kind.solid} />
          {openStatus ? <Badge label={OPEN_STATUS[openStatus].label} color={OPEN_STATUS[openStatus].solid} /> : null}
        </View>
        <AppText variant="title" accessibilityRole="header">
          {venue.name}
        </AppText>
        <AppText variant="body" color="textSecondary">
          {venue.countyName}・{venue.districtName}
        </AppText>
        {/* 平常的叫法：攤販常是用別名搜到的，打開來要看得到同一個名字，才知道沒有點錯 */}
        {aliases.length > 0 ? (
          <AppText variant="body" color="textSecondary">
            又稱：{aliases.join('、')}
          </AppText>
        ) : null}
        <LegalBadgeButton basis={venue.legalBasis} />
        {/* 點了看說明：誰確認的、確認日期、來源、多久算過時（以前標頭下方固定一句等級說明，移到說明裡） */}
        <CredibilityBadge
          level={venue.verificationLevel}
          verifiedAt={venue.verifiedAt}
          factType="venue_core"
          now={now}
          explain={{ source: venue.source }}
          showTitle
        />
      </View>

      {/* 示意資料模式由每頁最上方的橫幅說過；這裡只在正式資料裡混到示意場地時提醒 */}
      {venue.isDemo && dataMode !== 'mock' ? (
        <Card style={{ backgroundColor: colors.warningBg, borderColor: colors.warningBg }}>
          <AppText variant="body" color="warningText">
            {DEMO_NOTICE}
          </AppText>
        </Card>
      ) : null}

      {venue.description ? <AppText variant="body">{venue.description}</AppText> : null}

      <Card>
        <SectionHeader title="營業時段" />
        <SessionList sessions={venue.sessions} closures={closures} showOpenStatus={!statusNotice} now={now} />
      </Card>

      <Card>
        <SectionHeader title="攤位費" subtitle="押金與抽成另列；每營業日估算僅供比較參考" />
        <FeeModule
          plans={venue.feePlans}
          recurrences={recurrences}
          today={today}
          askForFees={venue.status !== 'permanently_closed'}
        />
      </Card>

      <Card>
        <SectionHeader title="招商" />
        <RecruitmentSection recruitments={venue.recruitments} venueId={venue.id} now={now} closure={statusNotice} />
      </Card>

      {/* 有資料才出現（營業時段、攤位費、招商沒有資料也留著）：這項目前還沒有來源，每一頁都是一張「尚未提供」的空卡片 */}
      {venue.goods.length > 0 ? (
        <Card>
          <SectionHeader title="常見攤販種類" />
          <GoodsChips goods={venue.goods} />
        </Card>
      ) : null}

      {/* 用場地 uuid（路由參數可能是 short_id）；沒有清單時整塊不顯示 */}
      <StallListsSection venueId={venue.id} countyCode={venue.countyCode} today={today} />

      <Card>
        <SectionHeader title="地點與聯絡" />
        {/* 手機版小地圖（點了開地圖 App）；網頁版不畫，只有地址與下面的地圖按鈕（APP_SPEC §4.4 位置） */}
        <VenueMiniMap venueId={venue.id} name={venue.name} lat={venue.lat} lng={venue.lng} />
        <View style={styles.addressRow}>
          <MapPin size={18} color={isDark ? colors.text : colors.secondary} />
          <AppText variant="body" style={styles.flex} selectable>
            {venue.address ?? `${venue.countyName}${venue.districtName}`}
          </AppText>
        </View>
        {venue.isDemo ? (
          <AppText variant="caption" color="textSecondary">
            示意資料的座標為該區中心附近的虛構位置。
          </AppText>
        ) : null}
        <ExternalMapLinks lat={venue.lat} lng={venue.lng} label={venue.name} venueId={venue.id} surface="venue_detail" />
        {/* 沒有電話也寫：公有市場多半找公所，至少知道要問誰。緊接在電話上面，看得出撥過去是哪個單位 */}
        {venue.managerOrg ? (
          <AppText variant="body" selectable>
            管理或主辦單位：{venue.managerOrg}
          </AppText>
        ) : null}
        <ContactPhoneButton venueId={venue.id} phone={venue.contactPhone} />
        <AskFirstContact venue={venue} />
        {websiteUrl ? (
          <Button
            label="官方網站"
            icon={Globe}
            variant="outline"
            onPress={() => {
              trackOutboundClick(venue.id, 'website', 'venue_detail');
              Linking.openURL(websiteUrl).catch(() => undefined);
            }}
          />
        ) : null}
        {socialUrl ? (
          <Button
            label="社群專頁"
            icon={Users}
            variant="outline"
            onPress={() => {
              trackOutboundClick(venue.id, 'social', 'venue_detail');
              Linking.openURL(socialUrl).catch(() => undefined);
            }}
          />
        ) : null}
      </Card>

      <Card>
        <SectionHeader title="資料來源" />
        <VenueSources entries={sources} />
        <AppText variant="caption" color="textSecondary" tabular>
          {/* 開放資料寫進來的還沒有人確認過：和上面徽章旁的「尚未確認」同一句，不是一個「—」 */}
          場地基本資料確認日期：{venue.verifiedAt ? formatTaipeiDate(venue.verifiedAt) : '尚未確認'}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          {DISCLAIMER_SHORT}
        </AppText>
        <Button label="資料來源與授權說明" variant="outline" onPress={() => router.push('/about')} />
        <ReportErrorButton venueId={venue.id} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { gap: Spacing.md, paddingTop: Spacing.lg },
  hero: { gap: Spacing.xs, paddingTop: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
  flex: { flex: 1 },
  addressRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
});
