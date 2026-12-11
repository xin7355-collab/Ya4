/**
 * 「我要賣什麼」的範圍：全國＋有攤位清單的縣市（＋目前選的縣市，就算它還沒有清單）。
 * 縣市清單來自查詢結果的 coverage（各縣市有清單的場地數，不受目前選的縣市影響）；還沒查過時只有「全國」與目前選的縣市。
 * - 還沒查過（coverage 未知）時縣市後面不寫字：不能把「還不知道」說成「還沒有清單」
 * - 還沒查過又沒選縣市：整列不顯示（只有一個「全國」可選，沒有意義）
 * 橫向捲動（320pt 寬也不撐出畫面）；chip 本身是選取類（VoiceOver 念「已選取」）。
 */
import { ScrollView, StyleSheet } from 'react-native';

import { Chip } from '@/components/common/Chip';
import { Spacing } from '@/constants/theme';
import { getCounty } from '@/features/map/adminAreas';

interface Props {
  selected: string | null;
  coverage: readonly { countyCode: string; venues: number }[] | undefined;
  onSelect: (countyCode: string | null) => void;
}

export function StallCountyChips({ selected, coverage, onSelect }: Props) {
  if (coverage === undefined && selected === null) return null;
  const counts = new Map((coverage ?? []).map((c) => [c.countyCode, c.venues]));
  const codes = [...counts.keys()];
  if (selected && !counts.has(selected)) codes.push(selected);
  codes.sort();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityLabel="查詢範圍"
      keyboardShouldPersistTaps="handled">
      <Chip label="全國" selected={selected === null} onPress={() => onSelect(null)} accessibilityHint="查全國有攤位清單的場地" />
      {codes.map((code) => {
        const name = getCounty(code)?.name ?? code;
        const n = counts.get(code);
        return (
          <Chip
            key={code}
            label={name}
            selected={selected === code}
            note={n !== undefined ? `${n} 個場地` : coverage !== undefined ? '還沒有清單' : null}
            accessibilityHint={`只查${name}`}
            onPress={() => onSelect(code)}
          />
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.sm, paddingVertical: Spacing.xs },
});
