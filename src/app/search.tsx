/**
 * 搜尋（modal）：debounce 350ms（ADR-0006 §5）；結果分組為 縣市／鄉鎮市區／場地，每組先顯示 5 筆＋「顯示全部」。
 * 縣市與鄉鎮市區在本機搜尋地圖資產；場地走 repository（search_venues RPC：只搜場地，不會被縣市與區名擠掉）。
 * 台/臺互通：「台中」找得到「臺中市」。
 * 找不到時（APP_SPEC §4.6）：「找不到「關鍵字」」＋建議＋「去找攤位篩選」「沒收錄？看投稿說明」。
 * 關鍵字先去空白並截到 100 字（DB 對更長的字回 22023）；查詢失敗顯示白話訊息（src/lib/apiError.ts）。
 * 匿名使用統計（ADR-0008）：一次搜尋結束（點了結果或離開畫面）送一筆 search_performed，
 * 只有結果數、選了哪一類、是否被截斷；**不送搜尋字與字數**。
 * 離線（ADR-0016）：縣市與鄉鎮市區照常可搜（本機地圖資料）；「場地」區說明要連上網路，不顯示載入骨架或錯誤，
 * 連上網路後失敗過的查詢會自動重抓。
 */
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { Search, X } from '@/components/common/icons';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View, type TextStyle } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { FontFamily, MIN_TOUCH, Radius, Spacing, Typography } from '@/constants/theme';
import { withAliasHints } from '@/features/search/aliasHint';
import { searchLocalPlaces } from '@/features/search/localPlaces';
import { COLLAPSED_GROUPS, type SearchGroupKey } from '@/features/search/resultGroups';
import { SearchNotFound, type SearchNotFoundTarget } from '@/features/search/SearchNotFound';
import { SearchResultGroup } from '@/features/search/SearchResultGroup';
import { useVenueSearch } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useIsOnline } from '@/hooks/useIsOnline';
import { buildSearchPerformedProps, type SearchSelected } from '@/lib/analyticsEvents';
import { userErrorMessage } from '@/lib/apiError';
import { SEARCH_OFFLINE_TEXT } from '@/lib/networkBanner';
import { SEARCH_QUERY_MAX_CHARS, clampSearchQuery, isSearchQueryTooLong } from '@/lib/searchQuery';
import { noteVenueSource, track } from '@/services/analytics';
import type { SearchResult } from '@/types/domain';

/** 搜尋 debounce（ADR-0006 §5：停止輸入 350ms 後才查；空字串不送） */
const SEARCH_DEBOUNCE_MS = 350;

/**
 * 縣市與鄉鎮市區全部列出（本機資料，最多 22 個縣市＋368 個鄉鎮市區，不經網路）：
 * 「顯示全部 N 個」的 N 才是真的總數。以前截到 40／80 筆，搜「區」有 170 個區卻寫成 80 個。
 * 收合時只畫前 5 筆，按了「顯示全部」才畫全部。
 */
const LOCAL_RESULTS_ALL = Number.POSITIVE_INFINITY;

/** 搜尋頁的錯誤訊息：參數錯誤（22023，多半是關鍵字太長或含無法辨識的字元）改成搜尋情境的說法 */
const SEARCH_ERROR_OVERRIDES = {
  invalid_input: `關鍵字太長或含無法辨識的字元，請縮短到 ${SEARCH_QUERY_MAX_CHARS} 字以內再試。`,
} as const;

function hrefOf(r: SearchResult): Href {
  switch (r.kind) {
    case 'county':
      return { pathname: '/county/[code]', params: { code: r.id } };
    case 'district':
      return { pathname: '/district/[code]', params: { code: r.id } };
    default:
      return { pathname: '/venue/[id]', params: { id: r.id } };
  }
}

export default function SearchScreen() {
  const params = useLocalSearchParams<{ q?: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const [text, setText] = useState(typeof params.q === 'string' ? params.q : '');
  // 每組是否已按「顯示全部」；換關鍵字時三組都收回去
  const [expanded, setExpanded] = useState<Record<SearchGroupKey, boolean>>(COLLAPSED_GROUPS);
  const expand = (group: SearchGroupKey) => setExpanded((prev) => ({ ...prev, [group]: true }));
  const [focused, setFocused] = useState(false);
  const debounced = useDebouncedValue(text, SEARCH_DEBOUNCE_MS);
  // 去空白並截到 100 字：本機搜尋、場地搜尋都用同一個字串
  const q = useMemo(() => clampSearchQuery(debounced), [debounced]);
  const tooLong = isSearchQueryTooLong(text);

  const local = useMemo(() => searchLocalPlaces(q, LOCAL_RESULTS_ALL), [q]);
  const venues = useVenueSearch(q);
  const online = useIsOnline();
  // 離線、這個關鍵字還沒有結果：不轉圈、不說「載入失敗」，直接說明場地要連上網路才能搜尋。
  // 上一個關鍵字的暫時結果（keepPreviousData）也不算：那不是這個關鍵字的結果
  const venuesOffline = !online && (venues.data === undefined || venues.isPlaceholderData);
  // 畫面與統計用的場地結果（離線時上一個關鍵字的暫時結果不算）
  const venueResults = venuesOffline ? undefined : venues.data;
  const venueRows = useMemo(() => withAliasHints(venueResults ?? [], q), [venueResults, q]);
  const hasQuery = q.length > 0;
  // 這個關鍵字的場地還在查。換關鍵字時（keepPreviousData）畫面先留著上一個關鍵字的結果不閃，
  // 但那不是這個關鍵字的答案：上一個是「沒有」時，不能先說這一個也沒有（慢網路時會錯好幾秒）
  const venuesLoading = !venuesOffline && (venues.isPending || venues.isPlaceholderData);
  const total = local.counties.length + local.districts.length + (venueResults?.length ?? 0);
  // 三組都確定沒有結果才說「找不到」：離線（不知道有沒有場地）、還在查、查詢失敗都不說（APP_SPEC §4.6 錯誤狀態）。
  // 這時只留大的空狀態，不再另外列一個空的「場地」組＋「沒有符合的場地。」（同一件事講兩次）
  const nothingFound = hasQuery && !venuesOffline && !venuesLoading && !venues.isError && total === 0;

  // 這次搜尋的摘要（每次 render 後更新）：結束時只送結果數與選擇，不送字
  const summary = useRef({ hasQuery: false, placeResults: 0, venueResults: 0, rawText: '', done: false });
  useEffect(() => {
    summary.current.hasQuery = hasQuery;
    summary.current.placeResults = local.counties.length + local.districts.length;
    summary.current.venueResults = venueResults?.length ?? 0;
    summary.current.rawText = text;
  });
  const finishSearch = (selected: SearchSelected) => {
    const s = summary.current;
    if (s.done || !s.hasQuery) return;
    s.done = true;
    track({ event: 'search_performed', props: buildSearchPerformedProps({ ...s, selected }) });
  };
  // 離開搜尋畫面（取消、下滑關閉）也算一次結束。掛載時重設 done：開發模式（StrictMode）會先模擬卸載一次，
  // 帶 ?q= 打開時那一次就會被當成「結束」，之後真正的搜尋就記不到了
  useEffect(() => {
    summary.current.done = false;
    return () => finishSearch('none');
    // finishSearch 只讀 ref，用第一次 render 的版本即可
    // （不加進依賴：每次 render 都重建，加了會在每次輸入時誤送）
  }, []);

  // modal 內的結果改以 replace 導覽，返回時直接回到原畫面
  const go = (r: SearchResult) => {
    finishSearch(r.kind);
    if (r.kind === 'venue') noteVenueSource(r.id, 'search');
    router.replace(hrefOf(r));
  };
  // HIG：modal 一定要有看得到的關閉鍵（不能只靠下滑手勢）；深層連結直接開到搜尋時回首頁
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  // 找不到時的兩個去處：關掉搜尋、切到那個分頁（dismissTo：回到底下的分頁並切換，不再疊一層分頁）
  const goTab = (href: SearchNotFoundTarget) => router.dismissTo(href);

  return (
    <Screen networkQueries={[venues]}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="取消搜尋"
              accessibilityHint="關閉搜尋，回到上一頁"
              onPress={close}
              hitSlop={8}
              style={styles.headerButton}>
              <AppText variant="body" color="tint">
                取消
              </AppText>
            </Pressable>
          ),
        }}
      />
      <View style={styles.inputBox}>
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t);
            setExpanded(COLLAPSED_GROUPS);
          }}
          autoFocus
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          // 320pt 寬時長版提示會被切掉；「台／臺互通」改在下方空狀態說明
          placeholder="縣市、鄉鎮市區或市場名稱"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          clearButtonMode="never"
          autoCorrect={false}
          accessibilityLabel="搜尋關鍵字"
          style={[
            styles.input,
            {
              color: colors.text,
              fontFamily: FontFamily,
              backgroundColor: colors.card,
              // 焦點指示畫在輸入框本身的外框上（取代網頁預設的方形 outline；鍵盤操作看得到，design-qa 也量得到）
              borderColor: focused ? colors.tint : colors.border,
              paddingRight: text ? MIN_TOUCH + Spacing.xs : Spacing.md,
            },
          ]}
        />
        <View style={styles.searchIcon}>
          <Search size={ICON_SIZE} color={colors.textSecondary} />
        </View>
        {text ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清除搜尋"
            onPress={() => setText('')}
            style={styles.clear}>
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {tooLong ? (
        <AppText variant="caption" color="textSecondary" accessibilityLiveRegion="polite">
          關鍵字最多 {SEARCH_QUERY_MAX_CHARS} 字，超過的部分不會搜尋。
        </AppText>
      ) : null}

      {!hasQuery ? (
        <EmptyState
          icon={Search}
          title="想找哪裡？"
          message="例如：台中、東區、夜市、黃昏市場。台與臺可以互通。"
        />
      ) : null}

      {hasQuery && local.counties.length > 0 ? (
        <SearchResultGroup
          group="county"
          rows={local.counties}
          expanded={expanded.county}
          onExpand={() => expand('county')}
          onSelect={go}
        />
      ) : null}

      {hasQuery && local.districts.length > 0 ? (
        <SearchResultGroup
          group="district"
          rows={local.districts}
          expanded={expanded.district}
          onExpand={() => expand('district')}
          onSelect={go}
        />
      ) : null}

      {hasQuery && !nothingFound ? (
        <SearchResultGroup
          group="venue"
          rows={venueRows}
          expanded={expanded.venue}
          onExpand={() => expand('venue')}
          onSelect={go}>
          {venuesOffline ? (
            <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite">
              {SEARCH_OFFLINE_TEXT}
            </AppText>
          ) : null}
          {/* 查詢中而且沒有東西可先顯示時才放骨架（上一個關鍵字有結果就先留著） */}
          {venuesLoading && !venueResults?.length ? <ListSkeleton rows={2} /> : null}
          {venues.isError && !venuesOffline && venues.data === undefined ? (
            <ErrorState
              message={userErrorMessage(venues.error, SEARCH_ERROR_OVERRIDES)}
              onRetry={() => venues.refetch()}
            />
          ) : null}
          {!venuesLoading && !venues.isError && venueResults?.length === 0 ? (
            <AppText variant="caption" color="textSecondary">
              沒有符合的場地。
            </AppText>
          ) : null}
        </SearchResultGroup>
      ) : null}

      {nothingFound ? <SearchNotFound query={q} onGo={goTab} /> : null}
    </Screen>
  );
}

/** 搜尋圖示寬 20pt：輸入文字從圖示右邊開始 */
const ICON_SIZE = 20;

const styles = StyleSheet.create({
  inputBox: { marginTop: Spacing.md, justifyContent: 'center' },
  input: {
    ...Typography.body,
    minHeight: MIN_TOUCH + 4,
    borderRadius: Radius.md,
    borderWidth: 2,
    paddingVertical: 0,
    paddingLeft: Spacing.md + ICON_SIZE + Spacing.sm,
    // 網頁預設的 focus 外框會蓋在圓角框內；改由本身的外框變色表示焦點（見上方 borderColor）
    // 為什麼要 as unknown as：RN 0.88 的 outlineStyle 型別只有 'solid' | 'dotted' | 'dashed'
    // （react-native/types_generated/Libraries/StyleSheet/StyleSheetTypes.d.ts），沒有 'none'；
    // 'none' 是 CSS 值，只有 react-native-web 認得並原樣輸出，所以只在網頁套用，原生不會收到這個值。
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null),
  },
  searchIcon: {
    position: 'absolute',
    left: Spacing.md,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    pointerEvents: 'none',
  },
  // 清除鍵：整個 44pt 方塊都可點（HIG 觸控目標），不靠 hitSlop
  clear: {
    position: 'absolute',
    right: Spacing.xs,
    top: 0,
    bottom: 0,
    width: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerButton: { minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
});
