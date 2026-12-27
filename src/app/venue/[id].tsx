/**
 * 場地頁：名稱、類型、區、示意徽章、合法性徽章（點了看說明）、可信度徽章（點了看說明）、營業時段、攤位費模組、
 * 招商、商品分類、攤位營業項目（有政府攤位清冊的場地才有，ADR-0020）、地址＋外部地圖、資料來源（每段資料各自的來源）
 * 與確認日期、回報錯誤（P1b），底部固定行動列（APP_SPEC §4.4 版面順序）。
 * 攤位費與招商區塊各自固定顯示免責文字（Disclaimer，在模組內）。
 * 底部行動列（VenueActionBar）：導航｜電話｜報名／官網／社群｜收藏，捲到哪裡都按得到；收藏只在行動列。
 * 匿名使用統計（ADR-0008）：資料顯示時 venue_viewed（來源由上一頁在導覽前提示，不放網址）；
 * 導航／打電話／官網／社群專頁／報名按鈕在開啟連結前記 outbound_click；「回報錯誤」記 report_opened。
 * 「地點與聯絡」整張卡片在 VenueContactCard（管理單位、電話、可以先問的機關、官網、社群專頁）。
 * 標題列右邊「分享」：把這一頁的重點整理成文字傳到 LINE（src/lib/shareText.ts）。
 *
 * 出現以後不往下跳（APP_SPEC §3.4）：攤位清單是另一個請求，和場地資料同時送；第一次還沒回來前，它下面的「地點與聯絡」
 * 「資料來源」先放骨架。以前是場地資料一到就全部畫出來，清單晚一步插進來，把「打電話」、地圖按鈕往下推
 * 900 多像素（正式資料 147 個場地），正要點的人會點到清單上（2026-12-26 重現過：點擊落在「大腸包小腸」）。
 *
 * 暫停營業／已歇業（APP_SPEC §4.4「狀態處理」）：最上面橫幅＋標題列徽章、不標營業中／非營業時間、
 * 招商最上面提醒，已歇業不顯示「前往報名頁面」（src/lib/venueStatus.ts）。
 * 例外休市（venue_closures，春節、颱風…）：營業時段模組列今天起 60 天內的；今天在休市期間，標題列與時段標「今天休市」
 * （src/lib/closures.ts、schedule.ts 的 venueOpenStatus）。
 * 春節：沒有登錄這次春節公告的場地，除夕到初五不標「營業中」，改標「春節請先確認」（src/lib/newYear.ts）。
 */
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Badge, DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { HeaderButton } from '@/components/common/HeaderButton';
import { Share } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton, SkeletonBlock } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { CredibilityBadge } from '@/components/venue/CredibilityBadge';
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
import { VenueContactCard } from '@/components/venue/VenueContactCard';
import { VenueSources } from '@/components/venue/VenueSources';
import { DEMO_NOTICE, DISCLAIMER_SHORT } from '@/constants/attribution';
import { OPEN_STATUS, VENUE_KINDS } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useVenueStallLists } from '@/features/stalls/hooks';
import { useVenue } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { formatTaipeiDate } from '@/lib/datetime';
import { newYearToConfirm } from '@/lib/newYear';
import { isSessionValidOn, toTaipeiClock, venueOpenStatus } from '@/lib/schedule';
import { venueShareText } from '@/lib/shareText';
import { stallGuide } from '@/lib/stallApplication';
import { shownAliases } from '@/lib/venueAliases';
import { venueSourceEntries } from '@/lib/venueSources';
import { venueClosureNotice } from '@/lib/venueStatus';
import { peekVenueSource } from '@/services/analytics';
import { useTrackVenueViewed } from '@/services/analytics/hooks';
import { dataMode } from '@/services/repositories';
import { shareText } from '@/services/share';

export default function VenueScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const venueQuery = useVenue(id);
  const { data: venue, isPending, isError, error, refetch } = venueQuery;
  // App 裡點進來的 id 就是 uuid：不等場地資料回來就先查；分享連結的 short_id 要等場地回來才知道 uuid
  const stallLists = useVenueStallLists(venue?.id ?? id);
  // 網路橫幅（ADR-0016）：離線時說這份資料是幾點讀到的，有網路但重新整理失敗時說「資料暫時無法更新」
  const networkQueries = [venueQuery];
  const viewSource = useMemo(() => peekVenueSource(id), [id]);
  // 營業中、今天有效的時段、招商截止、行動列的「報名」都用同一個「現在」（每分鐘、回到前景時更新；src/lib/clock.ts）
  const now = useClock('minute');
  // 「分享」之後要說的話（只有改成拷貝、或沒成功時才有），顯示在底部行動列上方
  const [shareNote, setShareNote] = useState<string | null>(null);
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
  // 過年沒有公告的場地：照平常時段算的「營業中」不準（src/lib/newYear.ts）
  const newYear = statusNotice ? null : newYearToConfirm({ closures, sessions: venue.sessions }, today);
  const openStatus = statusNotice ? null : venueOpenStatus(venue.sessions, now, closures, newYear);

  const aliases = shownAliases(venue.name, venue.aliases, `${venue.countyName}${venue.districtName}`);
  // 還不知道有沒有攤位清單：下面先放骨架，不先畫出來再被清單往下推。失敗過一次（正在重試）就不等了，先給聯絡方式
  const waitForStallLists = stallLists.isPending && stallLists.failureCount === 0;
  const onShare = async () => setShareNote(await shareText(venueShareText(venue, new Date())));

  return (
    <Screen
      footer={<VenueActionBar venue={venue} now={now} shareNote={shareNote} />}
      networkQueries={networkQueries}>
      <Stack.Screen
        options={{
          title: venue.name.replace('【示意】', ''),
          headerRight: () => (
            <HeaderButton
              label="分享"
              icon={Share}
              accessibilityHint="把這個場地的時間、攤位費、招商整理成文字，傳到 LINE 或其他 App"
              onPress={onShare}
            />
          ),
        }}
      />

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
        <SessionList
          sessions={venue.sessions}
          closures={closures}
          newYear={newYear}
          showOpenStatus={!statusNotice}
          now={now}
        />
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
        <RecruitmentSection
          recruitments={venue.recruitments}
          venueId={venue.id}
          now={now}
          closure={statusNotice}
          guide={stallGuide(venue, now)}
        />
      </Card>

      {/* 有資料才出現（營業時段、攤位費、招商沒有資料也留著）：這項目前還沒有來源，每一頁都是一張「尚未提供」的空卡片 */}
      {venue.goods.length > 0 ? (
        <Card>
          <SectionHeader title="常見攤販種類" />
          <GoodsChips goods={venue.goods} />
        </Card>
      ) : null}

      {waitForStallLists ? (
        <ListSkeleton rows={2} />
      ) : (
        <>
          {/* 沒有清單時整塊不顯示 */}
          <StallListsSection query={stallLists} countyCode={venue.countyCode} today={today} />
          <VenueContactCard venue={venue} />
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
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { gap: Spacing.md, paddingTop: Spacing.lg },
  hero: { gap: Spacing.xs, paddingTop: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs },
});
