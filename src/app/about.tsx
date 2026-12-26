/**
 * 關於（APP_SPEC §4.9）：行政區界圖資出處＋授權條款連結、場地資料來源（含座標換算用的各縣市門牌、觀光景點、公廁資料出處，
 * 與場地管理單位、電話的出處）、
 * 排序與贊助政策、免責聲明、版本。
 * 圖資出處的文字一律用 src/constants/attribution.ts（e2e `about.spec.ts` 比對畫面與常數完全一致）。
 * 隱私權政策與內容政策是外部網頁（public/privacy/、public/content-policy/），連結放在「我的」的「關於」卡片與投稿頁；
 * 聯絡窗口等聯絡方式確定後再加（ROADMAP「決策待辦」第 7 項）。
 */
import Constants from 'expo-constants';
import {
  ExternalLink,
} from '@/components/common/icons';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { ListRow } from '@/components/common/ListRow';
import { Screen } from '@/components/common/Screen';
import { SectionHeader } from '@/components/common/SectionHeader';
import {
  CONTACT_SOURCE_LINES,
  CONTACT_SOURCES_ATTRIBUTION,
  COORDINATE_SOURCE_LINES,
  COORDINATE_SOURCES_ATTRIBUTION,
  DISCLAIMER_FULL,
  LUNAR_CALENDAR_ATTRIBUTION,
  MAP_ATTRIBUTION_FULL,
  MAP_ATTRIBUTION_SHORT,
  MAP_SOURCE_PACKAGE,
  OGDL_LICENSE_NAME,
  OGDL_LICENSE_URL,
} from '@/constants/attribution';
import { SORTING_POLICY } from '@/constants/policies';
import { Spacing } from '@/constants/theme';
import { appVersionLabel } from '@/lib/appVersion';

/** 開頭一句＋一行一份的資料來源；項目符號另外放，長的資料名稱換行時對齊文字（不跑到符號底下），讀螢幕也不念符號 */
function SourceLines({ intro, lines }: { intro: string; lines: readonly string[] }) {
  return (
    <>
      <AppText variant="caption" color="textSecondary">
        {intro}
      </AppText>
      <View style={styles.sourceList}>
        {lines.map((line) => (
          <View key={line} style={styles.sourceRow}>
            <AppText variant="caption" color="textSecondary" aria-hidden>
              ・
            </AppText>
            <AppText variant="caption" color="textSecondary" style={styles.sourceText}>
              {line}
            </AppText>
          </View>
        ))}
      </View>
    </>
  );
}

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
          可信度標籤：官方確認（主辦／管理單位確認）、近期確認（本站人員確認）、待驗證（使用者回報或尚未確認）、資料可能過時（超過時效未重新確認）。
        </AppText>
        <SourceLines intro={COORDINATE_SOURCES_ATTRIBUTION} lines={COORDINATE_SOURCE_LINES} />
        <SourceLines intro={CONTACT_SOURCES_ATTRIBUTION} lines={CONTACT_SOURCE_LINES} />
        <AppText variant="caption" color="textSecondary">
          {LUNAR_CALENDAR_ATTRIBUTION}
        </AppText>
        <AppText variant="caption" color="textSecondary">
          地圖連結使用 Apple 地圖與 Google 地圖的公開網址開啟，本 App 不儲存其地理編碼結果。
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="排序與贊助" />
        {SORTING_POLICY.map((p) => (
          <AppText key={p} variant="body">
            {p}
          </AppText>
        ))}
      </Card>

      <Card>
        <SectionHeader title="免責聲明" />
        {DISCLAIMER_FULL.map((p) => (
          <AppText key={p} variant="body">
            {p}
          </AppText>
        ))}
      </Card>

      <ListRow title="版本" subtitle={appVersionLabel(Constants.expoConfig?.version)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  sourceList: { gap: Spacing.xxs },
  sourceRow: { flexDirection: 'row' },
  sourceText: { flex: 1 },
});
