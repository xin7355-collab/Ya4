/**
 * 我要賣什麼（ADR-0020）：輸入要賣的東西（例：地瓜球），看各場地的攤位清冊上有沒有人賣。
 * 回答創辦人的問題：「我要賣地瓜球，這裡有什麼競爭？還是這裡都沒人賣？」
 *
 * - 三組：清冊上有人賣（依攤數）／清冊上沒有寫到（依總攤數）／資料看不出來（分類攤數或不完整的清單，預設收合）；
 *   另有幾個場地還沒有清單、哪些縣市有清單。「清冊上沒有寫到」不說成「沒人賣」（有些攤只寫「小吃」「其他」）。
 * - 現在能報名的：摘要下面先說哪一組有幾個；沒有寫到、看不出來那兩組排在最前面；每列寫招商狀態與截止日
 * - 輸入 debounce 350ms（ADR-0006 §5）；空白、只有標點、太長的字不送（parseStallQuery，與 DB 同一套上限）
 * - 範圍：全國或一個縣市（chip）；從場地頁進來帶入那個縣市（?county=）。換字或換縣市時先留著上一次的結果，標「更新中」
 * - 查詢字不寫進手機（query key 'stall-search' 不持久化）、不送統計
 * - 離線：說明要連上網路才能查，連上後失敗過的查詢自動重抓（ADR-0016）
 * - 固定免責：清冊是資料日期當時的情形，擺攤前請向管理單位確認
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View, type TextStyle } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { ClipboardList, Search, X } from '@/components/common/icons';
import { Screen } from '@/components/common/Screen';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { Disclaimer } from '@/components/venue/Disclaimer';
import { DISCLAIMER_STALL_ITEMS } from '@/constants/attribution';
import { FontFamily, MIN_TOUCH, Radius, Spacing, Typography } from '@/constants/theme';
import { getCounty } from '@/features/map/adminAreas';
import { useStallSearch } from '@/features/stalls/hooks';
import { StallCountyChips } from '@/features/stalls/StallCountyChips';
import { StallSearchGroup } from '@/features/stalls/StallSearchGroup';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useClock } from '@/hooks/useClock';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useIsOnline } from '@/hooks/useIsOnline';
import { userErrorMessage } from '@/lib/apiError';
import { STALL_SEARCH_GROUPS, stallNoDataLine, stallRecruitingLine, stallSearchSummary } from '@/lib/stallItems';
import { STALL_QUERY_MAX_NORM, parseStallQuery } from '@/lib/stallSearch';
import { noteVenueSource } from '@/services/analytics';

/** 輸入 debounce（ADR-0006 §5） */
const DEBOUNCE_MS = 350;

/** 送到 DB 前已經擋掉查詢字的錯誤；還會回 PT400 的只剩縣市代碼（網址帶錯） */
const ERROR_OVERRIDES = { invalid_input: '查詢條件不正確（可能是縣市代碼不對），請回到全國再查一次。' } as const;

const countyName = (code: string) => getCounty(code)?.name ?? code;

export default function StallItemsScreen() {
  const params = useLocalSearchParams<{ county?: string; q?: string }>();
  const router = useRouter();
  const { colors } = useAppTheme();
  const [text, setText] = useState(typeof params.q === 'string' ? params.q : '');
  // 網址帶來的縣市要真的有；不認得的當全國
  const [county, setCounty] = useState<string | null>(() =>
    typeof params.county === 'string' && getCounty(params.county) ? params.county : null,
  );
  const [focused, setFocused] = useState(false);
  const debounced = useDebouncedValue(text, DEBOUNCE_MS);
  const query = useMemo(() => parseStallQuery(debounced), [debounced]);
  // 輸入當下就提示（不等 debounce）
  const live = useMemo(() => parseStallQuery(text), [text]);
  const search = useStallSearch(query, county);
  const online = useIsOnline();
  // 清單滿幾年、招商哪天截止都只看日期：換日才重畫
  const now = useClock('day');

  const answer = search.data;
  // 離線、這個條件還沒有結果：不轉圈、不說「載入失敗」，說明要連上網路（上一個條件的暫時結果也不算）
  const offline = !online && (answer === undefined || search.isPlaceholderData);
  const shown = offline ? undefined : answer;
  const recruiting = shown ? stallRecruitingLine(shown.result) : null;
  const loading = query.kind === 'ok' && !offline && (search.isPending || search.isPlaceholderData);

  const open = (venueId: string) => {
    noteVenueSource(venueId, 'other');
    router.push({ pathname: '/venue/[id]', params: { id: venueId } });
  };

  return (
    <Screen networkQueries={[search]}>
      <View style={styles.inputBox}>
        <TextInput
          value={text}
          onChangeText={setText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="要賣什麼？例：地瓜球"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          clearButtonMode="never"
          autoCorrect={false}
          accessibilityLabel="要賣的東西"
          accessibilityHint="輸入後會查各場地的攤位清冊上有沒有人賣"
          style={[
            styles.input,
            {
              color: colors.text,
              fontFamily: FontFamily,
              backgroundColor: colors.card,
              borderColor: focused ? colors.tint : colors.border,
              paddingRight: text ? MIN_TOUCH + Spacing.xs : Spacing.md,
            },
          ]}
        />
        <View style={styles.searchIcon}>
          <Search size={ICON_SIZE} color={colors.textSecondary} />
        </View>
        {text ? (
          <Pressable accessibilityRole="button" accessibilityLabel="清除" onPress={() => setText('')} style={styles.clear}>
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {live.kind === 'too_long' ? (
        <AppText variant="caption" color="textSecondary" accessibilityLiveRegion="polite">
          營業項目最長 {STALL_QUERY_MAX_NORM} 字，請寫短一點（例：地瓜球）。
        </AppText>
      ) : null}
      {live.kind === 'empty' && text.trim() !== '' ? (
        <AppText variant="caption" color="textSecondary" accessibilityLiveRegion="polite">
          只有標點或空白，請輸入要查的東西（例：地瓜球）。
        </AppText>
      ) : null}

      <StallCountyChips selected={county} coverage={shown?.result.coverage} onSelect={setCounty} />

      {query.kind !== 'ok' ? (
        <EmptyState
          icon={ClipboardList}
          title="想賣什麼？"
          message="輸入你要賣的東西，看各場地的攤位清冊上有沒有人賣、有幾攤。資料來自政府公開的攤位清冊，目前只有部分場地有。"
        />
      ) : null}

      {query.kind === 'ok' && offline ? (
        <AppText variant="body" color="textSecondary" accessibilityLiveRegion="polite">
          目前離線，要連上網路才能查攤位清冊。
        </AppText>
      ) : null}
      {loading && !shown ? <ListSkeleton rows={3} /> : null}
      {query.kind === 'ok' && search.isError && !offline && answer === undefined ? (
        <ErrorState message={userErrorMessage(search.error, ERROR_OVERRIDES)} onRetry={() => void search.refetch()} />
      ) : null}

      {query.kind === 'ok' && shown ? (
        <>
          <View style={styles.summary}>
            <AppText variant="bodyStrong" accessibilityLiveRegion="polite">
              {stallSearchSummary(shown.text, shown.result)}
            </AppText>
            {recruiting ? <AppText variant="caption">{recruiting}</AppText> : null}
            {shown.countyCode ? (
              <AppText variant="caption" color="textSecondary">
                範圍：{countyName(shown.countyCode)}
              </AppText>
            ) : null}
            {loading ? (
              <AppText variant="caption" color="textSecondary">
                更新中…
              </AppText>
            ) : null}
          </View>
          {STALL_SEARCH_GROUPS.map((g) => (
            <StallSearchGroup
              // 換一次查詢就重新收合「看不出來」那組
              key={`${g.key}-${shown.text}-${shown.countyCode ?? ''}`}
              groupKey={g.key}
              group={shown.result[g.key]}
              queryText={shown.text}
              now={now}
              countySelected={shown.countyCode !== null}
              onOpen={open}
            />
          ))}
          {(() => {
            const line = stallNoDataLine(shown.result, countyName);
            return line ? (
              <AppText variant="caption" color="textSecondary">
                {line}
              </AppText>
            ) : null;
          })()}
          <Disclaimer text={DISCLAIMER_STALL_ITEMS} />
        </>
      ) : null}
    </Screen>
  );
}

/** 搜尋圖示寬 20pt：輸入文字從圖示右邊開始（與搜尋頁相同） */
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
    // 與搜尋頁相同：網頁不畫預設的方形焦點外框，由輸入框本身的外框變色表示焦點（RN 型別沒有 'none'，只在網頁套用）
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
  clear: {
    position: 'absolute',
    right: Spacing.xs,
    top: 0,
    bottom: 0,
    width: MIN_TOUCH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summary: { gap: Spacing.xs },
});
