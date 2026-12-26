/**
 * 時段分類磚（早市／黃昏市場／夜市／其他）：依 venue_sessions.session_type 計數，
 * 不看 venue_kind（同一公有市場可同時有早市與黃昏市場）。
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { HalfGrid } from '@/components/common/HalfGrid';
import { DISTRICT_TILE_TYPES, SESSION_TYPES, type DistrictTileType } from '@/constants/kinds';
import { MIN_TOUCH, Radius, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface Props {
  counts: Partial<Record<DistrictTileType, number>>;
  /** 件數是否已取得（載入中／失敗時為 false：不顯示「0 個場地」，避免誤以為沒有場地） */
  countsKnown?: boolean;
  selected: DistrictTileType | null;
  onSelect: (t: DistrictTileType | null) => void;
}

export function SessionTypeTiles({ counts, countsKnown = true, selected, onSelect }: Props) {
  const { colors, isDark } = useAppTheme();
  return (
    <HalfGrid>
      {DISTRICT_TILE_TYPES.map((t) => {
        const meta = SESSION_TYPES[t];
        const Icon = meta.icon;
        const isSel = selected === t;
        const n = counts[t] ?? 0;
        const accent = isDark ? meta.accentDark : meta.accent;
        return (
          <Pressable
            key={t}
            accessibilityRole="button"
            accessibilityState={{ selected: isSel }}
            accessibilityLabel={`${meta.label}${countsKnown ? `，${n} 個場地` : ''}${isSel ? '，已篩選' : ''}`}
            onPress={() => onSelect(isSel ? null : t)}
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: isSel ? meta.solid : colors.card,
                borderColor: isSel ? meta.solid : colors.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <View style={[styles.bar, { backgroundColor: isSel ? '#FFFFFF' : accent }]} />
            <Icon size={22} color={isSel ? '#FFFFFF' : accent} />
            {/* 不截斷：字放大到半寬的磚放不下「黃昏市場」時，那一塊自己佔一整行（HalfGrid） */}
            <AppText variant="bodyStrong" color={isSel ? '#FFFFFF' : 'text'}>
              {meta.label}
            </AppText>
            <AppText variant="caption" color={isSel ? '#FFFFFF' : 'textSecondary'} tabular>
              {countsKnown ? `${n} 個場地` : '場地數未取得'}
            </AppText>
          </Pressable>
        );
      })}
    </HalfGrid>
  );
}

const styles = StyleSheet.create({
  tile: {
    flexGrow: 1,
    minHeight: MIN_TOUCH * 2,
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: Spacing.md,
    paddingLeft: Spacing.lg,
    gap: 2,
    overflow: 'hidden',
  },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
});
