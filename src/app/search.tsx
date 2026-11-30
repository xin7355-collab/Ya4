/**
 * 搜尋（modal）：debounce 350ms（ADR-0006 §5）；結果分組為 縣市／鄉鎮市區／場地。
 * 縣市與鄉鎮市區在本機搜尋地圖資產；場地走 repository（search_places RPC）。
 * 台/臺互通：「台中」找得到「臺中市」。
 */
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  Building2,
  MapPinned,
  Search,
  Store,
  X,
} from '@/components/common/icons';
import { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View, type TextStyle } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DemoBadge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import { ListSkeleton } from '@/components/common/Skeleton';
import { EmptyState, ErrorState } from '@/components/common/StateViews';
import { FontFamily, MIN_TOUCH, Radius, Spacing, Typography } from '@/constants/theme';
import { searchLocalPlaces } from '@/features/search/localPlaces';
import { useVenueSearch } from '@/features/venues/hooks';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import type { SearchResult } from '@/types/domain';

/** 搜尋 debounce（ADR-0006 §5：停止輸入 350ms 後才查；空字串不送） */
const SEARCH_DEBOUNCE_MS = 350;
/** 鄉鎮市區先顯示幾筆（「台中」會命中 29 區，避免把場地結果擠到很下面） */
const DISTRICT_PREVIEW = 6;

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
  const [showAllDistricts, setShowAllDistricts] = useState(false);
  const [focused, setFocused] = useState(false);
  const q = useDebouncedValue(text, SEARCH_DEBOUNCE_MS);

  const local = useMemo(() => searchLocalPlaces(q, 40), [q]);
  const districtsShown = showAllDistricts ? local.districts : local.districts.slice(0, DISTRICT_PREVIEW);
  const venues = useVenueSearch(q);
  const hasQuery = q.trim().length > 0;
  const total = local.counties.length + local.districts.length + (venues.data?.length ?? 0);

  // modal 內的結果改以 replace 導覽，返回時直接回到原畫面
  const go = (r: SearchResult) => router.replace(hrefOf(r));

  return (
    <Screen>
      <View
        style={[
          styles.inputBox,
          // 焦點指示改由外框呈現（取代網頁預設的方形 outline）
          { backgroundColor: colors.card, borderColor: focused ? colors.tint : colors.border },
        ]}>
        <Search size={20} color={colors.textSecondary} />
        <TextInput
          value={text}
          onChangeText={(t) => {
            setText(t);
            setShowAllDistricts(false);
          }}
          autoFocus
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="縣市、鄉鎮市區或市場名稱（台/臺皆可）"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          clearButtonMode="never"
          autoCorrect={false}
          accessibilityLabel="搜尋關鍵字"
          style={[styles.input, { color: colors.text, fontFamily: FontFamily }]}
        />
        {text ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="清除搜尋"
            onPress={() => setText('')}
            hitSlop={12}
            style={styles.clear}>
            <X size={18} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      {!hasQuery ? (
        <EmptyState
          icon={Search}
          title="想找哪裡？"
          message="例如：台中、東區、夜市、黃昏市場。台與臺可以互通。"
        />
      ) : null}

      {hasQuery && local.counties.length > 0 ? (
        <View style={styles.group}>
          <SectionHeader title="縣市" />
          {local.counties.map((r) => (
            <ListRow key={r.id} icon={Building2} title={r.title} subtitle={r.subtitle} onPress={() => go(r)} />
          ))}
        </View>
      ) : null}

      {hasQuery && local.districts.length > 0 ? (
        <View style={styles.group}>
          <SectionHeader title="鄉鎮市區" />
          {districtsShown.map((r) => (
            <ListRow key={r.id} icon={MapPinned} title={r.title} subtitle={r.subtitle} onPress={() => go(r)} />
          ))}
          {local.districts.length > districtsShown.length ? (
            <Button
              label={`顯示全部 ${local.districts.length} 個鄉鎮市區`}
              variant="outline"
              onPress={() => setShowAllDistricts(true)}
            />
          ) : null}
        </View>
      ) : null}

      {hasQuery ? (
        <View style={styles.group}>
          <SectionHeader title="場地" />
          {venues.isLoading ? <ListSkeleton rows={2} /> : null}
          {venues.isError ? <ErrorState onRetry={() => venues.refetch()} /> : null}
          {venues.data?.map((r) => (
            <ListRow
              key={r.id}
              icon={Store}
              title={r.title}
              subtitle={r.subtitle}
              right={r.isDemo ? <DemoBadge /> : undefined}
              onPress={() => go(r)}
            />
          ))}
          {!venues.isLoading && !venues.isError && venues.data?.length === 0 ? (
            <AppText variant="caption" color="textSecondary">
              沒有符合的場地。
            </AppText>
          ) : null}
        </View>
      ) : null}

      {hasQuery && !venues.isLoading && total === 0 ? (
        <EmptyState title="找不到結果" message="換個關鍵字試試，例如只輸入區名或市場名稱的一部分。" />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  inputBox: {
    marginTop: Spacing.md,
    minHeight: MIN_TOUCH + 4,
    borderRadius: Radius.md,
    borderWidth: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  input: {
    flex: 1,
    ...Typography.body,
    minHeight: MIN_TOUCH,
    paddingVertical: 0,
    // 網頁預設的 focus 外框會蓋在圓角框內；外層框線已足夠辨識
    // RN 型別不含 'none'，但 react-native-web 會原樣輸出成 CSS（僅網頁）
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null),
  },
  clear: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center' },
  group: { gap: Spacing.xs },
});
