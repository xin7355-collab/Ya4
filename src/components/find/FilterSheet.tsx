/**
 * 篩選選項的底部 sheet（DESIGN §5.3）：選項列高 48pt；單選點了就關閉，多選按「完成」。
 * 背後遮罩點一下關閉；「不限」清除此條件。外殼（遮罩、滑入、把手、安全區）是共用的 BottomSheet。
 */
import { BottomSheet } from '@/components/common/BottomSheet';
import { Check } from '@/components/common/icons';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

export interface SheetOption<V> {
  value: V;
  label: string;
  hint?: string;
}

interface FilterSheetProps<V> {
  visible: boolean;
  title: string;
  description?: string;
  options: readonly SheetOption<V>[];
  selected: readonly V[];
  multi?: boolean;
  onChange: (next: V[]) => void;
  onClose: () => void;
}

export function FilterSheet<V extends string | number>({
  visible,
  title,
  description,
  options,
  selected,
  multi = false,
  onChange,
  onClose,
}: FilterSheetProps<V>) {
  const { colors } = useAppTheme();

  const toggle = (v: V) => {
    if (!multi) {
      onChange(selected.includes(v) ? [] : [v]);
      onClose();
      return;
    }
    onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v]);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} closeLabel="關閉選項" label={title}>
      <AppText variant="heading" accessibilityRole="header">
        {title}
      </AppText>
      {description ? (
        <AppText variant="caption" color="textSecondary">
          {description}
        </AppText>
      ) : null}
      <ScrollView style={styles.options} contentContainerStyle={styles.optionsContent}>
        {options.map((o) => {
          const on = selected.includes(o.value);
          return (
            <Pressable
              key={String(o.value)}
              accessibilityRole={multi ? 'checkbox' : 'radio'}
              // 有小字時明確念成「臺北市，資料建置中」：不指定的話網頁版會把兩行字黏成一串，iPhone 也少一個停頓
              accessibilityLabel={o.hint ? `${o.label}，${o.hint}` : undefined}
              accessibilityState={multi ? { checked: on } : { selected: on }}
              // react-native-web 0.21 只認 aria-*；ARIA 的 radio 與 checkbox 都用 aria-checked 表示選取。
              // 原生 radio 仍用 accessibilityState.selected：RN 會把 aria-checked 併進 accessibilityState.checked，
              // 兩個都給會念成「已選取、已勾選」，所以 radio 的 aria-checked 只給網頁。
              aria-checked={multi || Platform.OS === 'web' ? on : undefined}
              onPress={() => toggle(o.value)}
              style={({ pressed }) => [
                styles.option,
                { borderBottomColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : 'transparent' },
              ]}>
              <View style={styles.flex}>
                <AppText variant={on ? 'bodyStrong' : 'body'} tabular>
                  {o.label}
                </AppText>
                {o.hint ? (
                  <AppText variant="caption" color="textSecondary">
                    {o.hint}
                  </AppText>
                ) : null}
              </View>
              {on ? <Check size={22} color={colors.tint} /> : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.flex}>
          <Button
            label="不限"
            variant="outline"
            onPress={() => {
              onChange([]);
              onClose();
            }}
          />
        </View>
        {multi ? (
          <View style={styles.flex}>
            <Button label="完成" onPress={onClose} />
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  options: { flexGrow: 0 },
  optionsContent: { paddingBottom: Spacing.xs },
  option: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  footer: { flexDirection: 'row', gap: Spacing.sm, paddingTop: Spacing.xs },
  flex: { flex: 1 },
});
