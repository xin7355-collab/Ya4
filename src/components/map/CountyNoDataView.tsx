/**
 * 縣市頁「資料建置中」（確定沒有收錄場地的縣市；APP_SPEC §4.2、ADR-0019）：
 * 說明＋「回到地圖」「我要投稿」、淡色地圖（不顯示件數）、鄉鎮市區清單預設收合。
 * 畫面上不出現任何「0」：「0 個場地」會讓人以為那裡真的沒有市場，其實只是還沒收錄。
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CirclePlus, Construction, MapPinned } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

import { CountyMap } from './CountyMap';

interface Props {
  countyCode: string;
  countyName: string;
  districts: readonly { code: string; name: string }[];
  mapWidth: number;
  onOpenDistrict: (districtCode: string) => void;
  onBackToMap: () => void;
  onSubmit: () => void;
}

export function CountyNoDataView({ countyCode, countyName, districts, mapWidth, onOpenDistrict, onBackToMap, onSubmit }: Props) {
  const { colors } = useAppTheme();
  const [showDistricts, setShowDistricts] = useState(false);
  return (
    <>
      <Card style={styles.card}>
        <Construction size={40} color={colors.textSecondary} />
        <AppText variant="heading" style={styles.center} accessibilityRole="header">
          {countyName}資料建置中
        </AppText>
        <AppText variant="body" color="textSecondary" style={styles.center}>
          {`目前還沒有收錄${countyName}的場地，歡迎投稿。每筆市場、夜市、招商資訊都要先確認來源，才會陸續補上。`}
        </AppText>
        <Button label="回到地圖" icon={MapPinned} onPress={onBackToMap} style={styles.fullWidth} />
        <Button label="我要投稿" icon={CirclePlus} variant="outline" onPress={onSubmit} style={styles.fullWidth} />
      </Card>

      <CountyMap countyCode={countyCode} width={mapWidth} counts={{}} dimmed onSelectDistrict={onOpenDistrict} />

      <View style={styles.section}>
        <Button
          label={showDistricts ? '收合鄉鎮市區' : `列出 ${districts.length} 個鄉鎮市區`}
          variant="outline"
          onPress={() => setShowDistricts((v) => !v)}
        />
        {showDistricts
          ? districts.map((d) => (
              <ListRow
                key={d.code}
                title={d.name}
                subtitle="資料建置中"
                dimmed
                onPress={() => onOpenDistrict(d.code)}
                accessibilityLabel={`${d.name}，資料建置中`}
              />
            ))
          : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  card: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.xl },
  center: { textAlign: 'center' },
  fullWidth: { alignSelf: 'stretch' },
  section: { gap: Spacing.md },
});
