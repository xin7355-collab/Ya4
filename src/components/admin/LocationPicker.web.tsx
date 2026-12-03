/**
 * 網頁版：管理介面只在 iOS／Android（ADR-0003），這個元件在網頁上不會被顯示；
 * 存在的目的是讓網頁打包不必載入 react-native-maps（npm run web:export 會檢查）。
 */
import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';

import type { LocationPickerProps } from './LocationPicker.types';

export function LocationPicker(_props: LocationPickerProps) {
  return (
    <Card>
      <AppText variant="body" color="textSecondary">
        網頁版不提供地圖選點，請用 iPhone 的 App 新增場地。
      </AppText>
    </Card>
  );
}
