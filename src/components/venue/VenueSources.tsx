/**
 * 場地頁「資料來源」區的來源清單（APP_SPEC §4.4「列出每筆來源：類型、發布單位、標題、擷取日期、連結、授權標示」）。
 * 列哪些來源、什麼順序、每行寫什麼在 src/lib/venueSources.ts（Jest）；這裡只負責排版與開連結。
 * - 每筆一塊：標題 → 類型・發布單位 → 用於：… → 擷取日期 → 授權標示 → 「開啟來源網頁」（只有 https:// 才有）。
 * - 按鈕的無障礙名稱帶上來源標題：好幾筆來源時，VoiceOver 的按鈕清單才分得出是哪一個。
 * - 開來源網頁不記 outbound_click：統計（ADR-0008）的外部點擊只算導航、電話、報名、官網、社群這些「去擺攤」的動作，
 *   看來源是在查證，算進去會灌水北極星指標（伺服器也只收那六種 target_type）。
 */
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ExternalLink } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { VenueSourceEntry } from '@/lib/venueSources';

export function VenueSources({ entries }: { entries: readonly VenueSourceEntry[] }) {
  const { colors } = useAppTheme();
  if (entries.length === 0) {
    return (
      <AppText variant="body" color="textSecondary">
        這個場地還沒有記錄資料來源。
      </AppText>
    );
  }
  return (
    // 清單語意：網頁版讀成「資料來源，清單，3 項」，VoiceOver 使用者先知道有幾筆。
    // 清單下緣一條分隔線：卡片接著寫「場地基本資料確認日期」，沒有線會看起來像最後一筆來源的內容
    <View role="list" aria-label="資料來源" style={[styles.list, { borderBottomColor: colors.border }]}>
      {entries.map((e, i) => (
        <View
          key={e.id}
          role="listitem"
          style={[styles.item, i > 0 ? [styles.divided, { borderTopColor: colors.border }] : null]}>
          <AppText variant="bodyStrong">{e.title}</AppText>
          <AppText variant="caption" color="textSecondary">
            {e.kindLine}
          </AppText>
          <AppText variant="caption" color="textSecondary">
            {e.usedFor}
          </AppText>
          {e.retrievedLine ? (
            <AppText variant="caption" color="textSecondary" tabular>
              {e.retrievedLine}
            </AppText>
          ) : null}
          {e.attribution ? (
            <AppText variant="caption" color="textSecondary">
              {e.attribution}
            </AppText>
          ) : null}
          {e.url ? <SourceLinkButton url={e.url} title={e.title} /> : null}
        </View>
      ))}
    </View>
  );
}

function SourceLinkButton({ url, title }: { url: string; title: string }) {
  return (
    <Button
      label="開啟來源網頁"
      icon={ExternalLink}
      variant="outline"
      accessibilityLabel={`開啟來源網頁：${title}`}
      style={styles.link}
      onPress={() => {
        Linking.openURL(url).catch(() => undefined);
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: Spacing.md },
  item: { gap: Spacing.xs },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.md },
  link: { marginTop: Spacing.xs },
});
