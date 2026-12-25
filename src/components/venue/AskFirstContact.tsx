/**
 * 場地沒有電話時，列出可以先問的機關（場地頁「地點與聯絡」；APP_SPEC §4.4、DESIGN §5.12、ADR-0014 補充二十六）。
 * 什麼時候列、列哪一個、怎麼說都在 src/lib/askFirst.ts；電話與出處在 src/constants/localOffices.ts。
 * - 只在這張卡片，不放進底部行動列：行動列的「電話」是打給管理單位，混在一起會以為這支就是。
 * - 不記 outbound_click：伺服器只收「找到場地自己的聯絡方式」那幾種（ADR-0008），這支是機關總機，
 *   算進去會灌水北極星指標。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { DialButton } from '@/components/venue/DialButton';
import { Spacing } from '@/constants/theme';
import { askFirst, type AskFirstVenue } from '@/lib/askFirst';

export function AskFirstContact({ venue }: { venue: AskFirstVenue }) {
  const ask = askFirst(venue);
  if (!ask) return null;
  return (
    <View style={styles.wrap}>
      <AppText variant="body">{ask.intro}</AppText>
      {/* 號碼自己一行：接在機關名稱後面會從「04-」折斷，看不出是一支號碼 */}
      <DialButton
        phone={ask.phone}
        label={`打給${ask.office}\n${ask.phone.number}`}
        accessibilityHint="撥給這個機關詢問，不是這個場地的電話"
      />
      <AppText variant="caption" color="textSecondary" tabular>
        {ask.note}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm },
});
