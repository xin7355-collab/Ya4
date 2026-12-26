/**
 * 一排兩格、左右等寬（分類磚、「Apple 地圖／Google 地圖」）。
 * 某一格的字放大到半排放不下時，那一格自己佔一整行：固定一半的話，字放到最大時「黃昏市場」一行只剩一個字、
 * 「Google」會蓋到隔壁那顆按鈕。
 *
 * 間距用「每格四周留一半、整排往外推一半」：最小寬度才能剛好寫 50%。寫成 gap＋47% 時，
 * 兩格會照字數多少差 3–9pt，上下排對不齊。
 */
import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Spacing } from '@/constants/theme';

/** 格子裡的元件要自己寫 flexGrow: 1：同一排的字行數不一樣時，兩格才會一樣高 */
export function HalfGrid({ children }: { children: ReactNode }) {
  return (
    <View style={styles.grid}>
      {Children.map(children, (child) => (
        <View style={styles.cell}>{child}</View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', margin: -Spacing.sm / 2 },
  cell: { flexGrow: 1, minWidth: '50%', maxWidth: '100%', padding: Spacing.sm / 2 },
});
