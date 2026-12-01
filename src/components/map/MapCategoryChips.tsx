/**
 * 地圖的時段分類篩選列（DESIGN §地圖頁「圖層／類別篩選」）：
 * 「全部」＋各時段（圖示＋文字，不只靠顏色；選取時用該時段的實心色＋白字，對比見 contrast.test.ts）。
 * 橫向捲動：320pt 寬也不會把地圖往下擠成兩三行。
 */
import { ScrollView, StyleSheet } from 'react-native';

import { Chip } from '@/components/common/Chip';
import { ListFilter } from '@/components/common/icons';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import type { SessionType } from '@/types/domain';

interface MapCategoryChipsProps<K extends SessionType> {
  /** 依顯示順序 */
  options: readonly K[];
  selected: K | null;
  onChange: (next: K | null) => void;
  /** 例：「營業時段篩選」 */
  accessibilityLabel: string;
  /** 例：「地圖只顯示有{分類}的縣市」：{分類} 會換成時段名稱 */
  hintTemplate: string;
}

export function MapCategoryChips<K extends SessionType>({
  options,
  selected,
  onChange,
  accessibilityLabel,
  hintTemplate,
}: MapCategoryChipsProps<K>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityLabel={accessibilityLabel}>
      <Chip
        label="全部時段"
        icon={ListFilter}
        selected={selected === null}
        onPress={() => onChange(null)}
        accessibilityHint="顯示所有營業時段"
      />
      {options.map((key) => {
        const meta = SESSION_TYPES[key];
        return (
          <Chip
            key={key}
            label={meta.label}
            icon={meta.icon}
            selected={selected === key}
            selectedColor={meta.solid}
            onPress={() => onChange(selected === key ? null : key)}
            accessibilityHint={hintTemplate.replace('{分類}', meta.label)}
          />
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: Spacing.sm, paddingRight: Spacing.lg },
});
