/**
 * 關於：資料來源與授權、免責聲明。
 */
import {
  ExternalLink,
} from '@/components/common/icons';
import { Linking } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import {
  DISCLAIMER_FULL,
  MAP_ATTRIBUTION_FULL,
  MAP_ATTRIBUTION_SHORT,
  MAP_SOURCE_PACKAGE,
  OGDL_LICENSE_NAME,
  OGDL_LICENSE_URL,
} from '@/constants/attribution';

export default function AboutScreen() {
  return (
    <Screen>
      <Card>
        <SectionHeader title="行政區界圖資" />
        <AppText variant="body">{MAP_ATTRIBUTION_SHORT}</AppText>
        <AppText variant="caption" color="textSecondary">
          {MAP_ATTRIBUTION_FULL}（{MAP_SOURCE_PACKAGE}）。地圖為簡化後的示意圖，邊界不代表精確測量結果。
        </AppText>
        <Button
          label={OGDL_LICENSE_NAME}
          icon={ExternalLink}
          variant="outline"
          onPress={() => Linking.openURL(OGDL_LICENSE_URL).catch(() => undefined)}
        />
      </Card>

      <Card>
        <SectionHeader title="場地資料來源" />
        <AppText variant="body">
          每筆場地、營業時段、攤位費與招商資訊都標示來源（政府開放資料、主辦單位公告、本站實地或電話確認、使用者投稿等）與確認日期。
        </AppText>
        <AppText variant="body">
          可信度標籤：官方確認（主辦/管理單位確認）、近期確認（本站人員確認）、待驗證（使用者回報或尚未確認）、資料可能過時（超過時效未重新確認）。
        </AppText>
        <AppText variant="caption" color="textSecondary">
          地圖連結使用 Apple 地圖與 Google 地圖的公開網址開啟，本 App 不儲存其地理編碼結果。
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="免責聲明" />
        {DISCLAIMER_FULL.map((p) => (
          <AppText key={p} variant="body">
            {p}
          </AppText>
        ))}
      </Card>
    </Screen>
  );
}
