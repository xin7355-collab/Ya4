/**
 * 「修改基本資料」的第 1 段：怎麼改（查證後修改／只改錯字）。規則在 src/lib/adminVenueEdit.ts。
 * - 一定要選、不預選（同修改攤位費、營業時段）：選了下面才出現要改的欄位與「儲存修改」。
 * - 先在「查證後修改」改了類型、網址等，再切到「只改錯字」：那些格子在只改錯字看不到，存不了的修改
 *   當場標紅列出來（不等按送出），並提供「改回原本的」；不悄悄丟掉，也不悄悄送出。
 */
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { VENUE_EDIT_MODE_OPTIONS, type VenueEditMode } from '@/lib/adminVenueEdit';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';

const MODE_OPTIONS: readonly ChoiceOption<VenueEditMode>[] = VENUE_EDIT_MODE_OPTIONS;

interface Props {
  /** 打開時的場地名稱（改名稱時這裡還是原本的，才知道改的是哪一個） */
  venueName: string;
  mode: VenueEditMode | null;
  onChange: (mode: VenueEditMode) => void;
  /** 只改錯字存不了的修改；有的話標紅並顯示「改回原本的」 */
  conflictMessage: string | null;
  onRevertConflicts: () => void;
}

export function VenueEditModeCard({ venueName, mode, onChange, conflictMessage, onRevertConflicts }: Props) {
  const selected = VENUE_EDIT_MODE_OPTIONS.find((o) => o.value === mode);
  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="1. 怎麼改" subtitle={`場地：${venueName}`} />
        <ChoiceChips
          label="修改方式"
          options={MODE_OPTIONS}
          value={mode}
          onChange={onChange}
          hint={selected?.hint ?? '查證後內容要換，要選怎麼確認的；只是打錯字，不算重新確認。先選一個，下面才會出現要改的欄位。'}
          error={conflictMessage}
        />
        {conflictMessage ? <Button label="改回原本的" variant="outline" onPress={onRevertConflicts} /> : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
