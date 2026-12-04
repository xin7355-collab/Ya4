/**
 * 搜尋找不到（APP_SPEC §4.6 空狀態）：「找不到「關鍵字」」＋建議＋兩個去處。
 * 只在三組都確定沒有結果時顯示（離線、查詢中、查詢失敗都不說找不到，由搜尋頁判斷）。
 * 關鍵字是使用者輸入，以純文字顯示；太長時標題只顯示前 20 字＋「…」（searchEmptyTitle）。
 */
import { StyleSheet, View } from 'react-native';

import { Button } from '@/components/common/Button';
import { ListFilter, Megaphone } from '@/components/common/icons';
import { EmptyState } from '@/components/common/StateViews';
import { Spacing } from '@/constants/theme';
import { searchEmptyTitle } from '@/lib/searchQuery';

/** 找不到時的兩個去處（分頁） */
export type SearchNotFoundTarget = '/explore' | '/submit';

export function SearchNotFound({ query, onGo }: { query: string; onGo: (href: SearchNotFoundTarget) => void }) {
  return (
    <EmptyState
      title={searchEmptyTitle(query)}
      message="試試縣市或區名，台／臺都可以。"
      action={
        <View style={styles.links}>
          <Button label="去找攤位篩選" icon={ListFilter} variant="outline" onPress={() => onGo('/explore')} />
          <Button label="沒收錄？看投稿說明" icon={Megaphone} variant="outline" onPress={() => onGo('/submit')} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  links: { alignSelf: 'stretch', gap: Spacing.sm, marginTop: Spacing.sm },
});
