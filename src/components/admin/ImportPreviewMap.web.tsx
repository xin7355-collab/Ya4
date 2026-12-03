/**
 * 網頁版：管理介面只在 iOS／Android（ADR-0003），這個元件在網頁上不會被顯示；
 * 存在的目的是讓網頁打包不必載入 react-native-maps（npm run web:export 會檢查）。
 */
import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';

import type { ImportPreviewMapProps } from './ImportPreviewMap.types';

export function ImportPreviewMap(_props: ImportPreviewMapProps) {
  return (
    <Card>
      <AppText variant="body" color="textSecondary">
        網頁版不提供地圖預覽，請用 iPhone 的 App 匯入。
      </AppText>
    </Card>
  );
}
