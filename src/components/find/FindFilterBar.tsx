/**
 * 找攤位的固定操作列（DESIGN §5.3，分頁列正上方的拇指區）：
 * 第一列：橫向捲動的篩選 chip（有條件時最前面出現「清除」）
 * 第二列：定位提示／排序說明＋右端「清單｜地圖」切換
 *
 * 縣市 chip 在最前面（未選＝全台，ADR-0019）；距離 chip 只在已取得定位時出現；未授權時顯示小提示與「使用我的位置」，
 * 拒絕後隱藏距離 chip，不再自動詢問（APP_SPEC §4.5）。可擺類別 chip 只在有場地登記類別時出現（showGoods）。
 */
import { useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { LocateFixed, MapPinOff, RotateCcw } from '@/components/common/icons';
import { TOP_GOODS_CATEGORIES } from '@/constants/goodsCategories';
import {
  DAY_OPTIONS,
  DISTANCE_OPTIONS_KM,
  MAX_FEE_OPTIONS,
  SESSION_TILE_LABEL,
  SESSION_TILE_OPTIONS,
  activeFilterCount,
  dayLabel,
  feeLabel,
  type DayChoice,
  type FindUiFilters,
  type SessionTile,
} from '@/features/find/filters';
import type { FindLocationStatus } from '@/features/find/useFindLocation';
import { MIN_TOUCH, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatThousands } from '@/lib/fee';
import type { FindViewMode } from '@/store/find';

import { FilterChip } from './FilterChip';
import { FilterSheet, type SheetOption } from './FilterSheet';
import { ViewToggle } from './ViewToggle';

/** 可擺類別只列第一層（APP_SPEC §4.5）；名稱與資料庫 goods_categories 相同 */
const GOODS_NAME = new Map(TOP_GOODS_CATEGORIES.map((g) => [g.code, g.name]));

type SheetKey = 'countyCode' | 'day' | 'radiusKm' | 'maxDailyFee' | 'goods' | 'sessionTiles';

interface Props {
  filters: FindUiFilters;
  setFilter: <K extends keyof FindUiFilters>(key: K, value: FindUiFilters[K]) => void;
  clearAll: () => void;
  location: { status: FindLocationStatus; locate: () => void };
  viewMode: FindViewMode;
  onViewMode: (m: FindViewMode) => void;
  /**
   * 第二列左側的狀態文字（例：全台・依名稱排序・已顯示 9 筆）。有定位提示時兩者都顯示（提示在上）：
   * 地圖模式只有這裡看得到筆數，不能被「使用我的位置」蓋掉（E2E.md 發現 2）。
   */
  statusText: string | null;
  /** 地圖模式：篩選列下面的說明（有幾個場地沒有那種資料、不會出現）；清單模式放在清單頂端，這裡傳空陣列 */
  notes: readonly string[];
  /** 要不要列「可擺類別」：沒有任何場地登記類別時選哪一類都是 0 筆，不列 */
  showGoods: boolean;
  /** 「今天（週X）」用的時間：找攤位畫面的共用時鐘，和查詢的「今天」同一個 */
  now: Date;
  /** 「縣市」選單：22 個縣市（縣市清單順序），hint 是有沒有資料的小字 */
  countyOptions: readonly SheetOption<string>[];
}

function summarize(values: string[], max = 1): string {
  if (values.length <= max) return values.join('、');
  return `${values.slice(0, max).join('、')} 等 ${values.length} 項`;
}

export function FindFilterBar({
  filters,
  setFilter,
  clearAll,
  location,
  viewMode,
  onViewMode,
  statusText,
  notes,
  showGoods,
  now,
  countyOptions,
}: Props) {
  const { colors } = useAppTheme();
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const hasLocation = location.status === 'granted';
  const close = () => setSheet(null);

  let hint: ReactNode = null;
  if (location.status === 'undetermined' || location.status === 'unavailable' || location.status === 'error') {
    hint = (
      <Pressable
        accessibilityRole="button"
        accessibilityHint="允許定位後可以依距離篩選與排序"
        onPress={location.locate}
        hitSlop={8}
        style={styles.hintBtn}>
        <LocateFixed size={16} color={colors.tint} />
        <AppText variant="captionStrong" color="tint">
          {location.status === 'error' ? '無法取得位置，再試一次' : '使用我的位置（距離篩選）'}
        </AppText>
      </Pressable>
    );
  } else if (location.status === 'locating' || location.status === 'checking') {
    hint = (
      <AppText variant="caption" color="textSecondary">
        正在確認定位…
      </AppText>
    );
  } else if (location.status === 'denied' || location.status === 'blocked' || location.status === 'outside') {
    hint = (
      <Pressable
        accessibilityRole={Platform.OS === 'web' ? 'text' : 'button'}
        disabled={Platform.OS === 'web'}
        accessibilityHint={Platform.OS === 'web' ? undefined : '開啟系統設定的定位權限'}
        onPress={() => Linking.openSettings().catch(() => undefined)}
        hitSlop={8}
        style={styles.hintBtn}>
        <MapPinOff size={16} color={colors.textSecondary} />
        <AppText variant="caption" color="textSecondary" style={styles.flexShrink}>
          {location.status === 'outside' ? '目前位置不在台灣，已隱藏距離篩選' : '未開啟定位，已隱藏距離篩選'}
        </AppText>
      </Pressable>
    );
  }

  return (
    <View style={[styles.bar, { backgroundColor: colors.card, borderTopColor: colors.border }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        accessibilityLabel="篩選條件">
        {activeFilterCount(filters) > 0 ? (
          <FilterChip label="清除" icon={RotateCcw} selected={false} onPress={clearAll} />
        ) : null}
        <FilterChip
          label="縣市"
          value={filters.countyCode ? (countyOptions.find((o) => o.value === filters.countyCode)?.label ?? null) : null}
          hasMenu
          onPress={() => setSheet('countyCode')}
        />
        <FilterChip
          label="星期"
          value={filters.day ? dayLabel(filters.day, now) : null}
          hasMenu
          onPress={() => setSheet('day')}
        />
        {hasLocation ? (
          <FilterChip
            label="距離"
            value={filters.radiusKm ? `${filters.radiusKm} 公里內` : null}
            hasMenu
            onPress={() => setSheet('radiusKm')}
          />
        ) : null}
        <FilterChip
          label="攤位費上限"
          value={filters.maxDailyFee ? feeLabel(filters.maxDailyFee) : null}
          hasMenu
          onPress={() => setSheet('maxDailyFee')}
        />
        {showGoods ? (
          <FilterChip
            label="可擺類別"
            value={filters.goods.length ? summarize(filters.goods.map((g) => GOODS_NAME.get(g) ?? g)) : null}
            hasMenu
            onPress={() => setSheet('goods')}
          />
        ) : null}
        <FilterChip
          label="時段"
          value={
            filters.sessionTiles.length
              ? summarize(filters.sessionTiles.map((t) => SESSION_TILE_LABEL[t].replace(/（.*）/, '')))
              : null
          }
          hasMenu
          onPress={() => setSheet('sessionTiles')}
        />
        <FilterChip
          label="只看招商中"
          selected={filters.recruitingOnly}
          onPress={() => setFilter('recruitingOnly', !filters.recruitingOnly)}
        />
        <FilterChip
          label="只看合法性已查證"
          selected={filters.verifiedLegalOnly}
          onPress={() => setFilter('verifiedLegalOnly', !filters.verifiedLegalOnly)}
        />
      </ScrollView>

      {notes.length > 0 ? (
        <View style={styles.notes}>
          {notes.map((n) => (
            <AppText key={n} variant="caption" color="textSecondary" tabular>
              {n}
            </AppText>
          ))}
        </View>
      ) : null}

      <View style={styles.second}>
        <View style={styles.status}>
          {hint}
          {statusText ? (
            <AppText
              variant="caption"
              color="textSecondary"
              tabular
              accessibilityLiveRegion="polite">
              {statusText}
            </AppText>
          ) : null}
        </View>
        <ViewToggle mode={viewMode} onChange={onViewMode} />
      </View>

      <FilterSheet<string>
        visible={sheet === 'countyCode'}
        title="縣市"
        description="不選＝全台。有些縣市的資料還在建置中。"
        options={countyOptions}
        selected={filters.countyCode ? [filters.countyCode] : []}
        onChange={(v) => setFilter('countyCode', v[0] ?? null)}
        onClose={close}
      />
      <FilterSheet<DayChoice>
        visible={sheet === 'day'}
        title="哪一天擺攤？"
        description="還沒有營業日資料、農曆或不定期營業的場地不會出現。"
        options={DAY_OPTIONS.map((d) => ({ value: d, label: dayLabel(d, now) }))}
        selected={filters.day ? [filters.day] : []}
        onChange={(v) => setFilter('day', v[0] ?? null)}
        onClose={close}
      />
      <FilterSheet<number>
        visible={sheet === 'radiusKm'}
        title="距離"
        description="以目前位置（約略到 100 公尺）計算，依距離排序。"
        options={DISTANCE_OPTIONS_KM.map((km) => ({ value: km, label: `${km} 公里內` }))}
        selected={filters.radiusKm ? [filters.radiusKm] : []}
        onChange={(v) => setFilter('radiusKm', v[0] ?? null)}
        onClose={close}
      />
      <FilterSheet<number>
        visible={sheet === 'maxDailyFee'}
        title="每營業日攤位費上限"
        description="依每營業日估算的最低金額比較；未提供或無法換算攤位費的場地不會出現。"
        options={MAX_FEE_OPTIONS.map((n) => ({ value: n, label: `NT$${formatThousands(n)} 以內` }))}
        selected={filters.maxDailyFee ? [filters.maxDailyFee] : []}
        onChange={(v) => setFilter('maxDailyFee', v[0] ?? null)}
        onClose={close}
      />
      <FilterSheet<string>
        visible={sheet === 'goods'}
        title="可擺類別（可多選）"
        description="符合任一類別即顯示；大類包含其下的細項。還沒有登記類別的場地不會出現。"
        multi
        options={TOP_GOODS_CATEGORIES.map((g) => ({ value: g.code, label: g.name }))}
        selected={filters.goods}
        onChange={(v) => setFilter('goods', v)}
        onClose={close}
      />
      <FilterSheet<SessionTile>
        visible={sheet === 'sessionTiles'}
        title="營業時段（可多選）"
        description="還不知道是哪一類市場的場地不會出現。"
        multi
        options={SESSION_TILE_OPTIONS.map((t) => ({ value: t, label: SESSION_TILE_LABEL[t] }))}
        selected={filters.sessionTiles}
        onChange={(v) => setFilter('sessionTiles', v)}
        onClose={close}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.sm, paddingBottom: Spacing.xs, gap: Spacing.xs },
  chips: { gap: Spacing.sm, paddingHorizontal: Spacing.lg, paddingVertical: 4, alignItems: 'center' },
  notes: { gap: 2, paddingHorizontal: Spacing.lg },
  second: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    minHeight: MIN_TOUCH,
  },
  status: { flex: 1, gap: 2 },
  hintBtn: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, minHeight: MIN_TOUCH - 8 },
  flexShrink: { flexShrink: 1 },
});
