/**
 * CSV 匯出的說明（匯出前先看）：檔案給誰用、不含什麼、手機上怎麼存、哪幾種能拿回去匯入。
 * 「只會新增」要先講清楚：檔案拿去匯入時，已經有的資料不會更新（場地是疑似重複，時段、攤位費是已經有；還沒有批次修改）。
 */
import { Platform, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';

const NOTES = [
  '檔案裡有草稿與還沒公開的資料：可以傳給 AI 比對、用 Excel 核對或備份，但不要公開張貼。',
  '示意資料不匯出；建立者、刪除原因、內部備註等內部欄位也不在檔案裡。',
  Platform.OS === 'android'
    ? 'Android：分享的是 CSV 文字，可以貼到記事本存成 .csv（資料很多時請改用 iPhone）。'
    : 'iPhone：匯出完成會打開分享選單，選「儲存到檔案」；用 Excel、Numbers 打開中文不會亂碼。',
  '「全部場地總表」「縣市摘要」是比對用的，不能拿去匯入。場地、營業時段、攤位費三種可以直接拿去「CSV 匯入」，但匯入只會新增：已經有的場地會列為「疑似重複」，一樣的時段、同名的現行攤位費方案會列為「已經有」，還不能用檔案批次修改。',
];

export function ExportGuideCard() {
  return (
    <Card>
      <SectionHeader title="匯出前先看" />
      <View style={styles.box}>
        {NOTES.map((n) => (
          <AppText key={n} variant="body">
            ・{n}
          </AppText>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.sm },
});
