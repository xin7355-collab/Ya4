/**
 * 「管理的縣市」（#183；規則在 ./adminCounty.ts，狀態在 src/store/adminCounty.ts）。
 * - AdminCountyPicker：放在管理首頁與場地清單上方。平常只顯示目前的縣市＋「換縣市」，按了才展開 22 個縣市
 *   （一次全列會把首頁擠滿）；選了就收起來，並請 VoiceOver 唸出換到哪裡（展開的選項消失後，焦點不會停在空白上）。
 * - AdminCountyNote：一次發佈草稿、待更新清單只寫出目前的縣市，不在這兩頁切換：勾選到一半換縣市，
 *   勾選會跟清單對不起來；待更新清單換類別時沿用上一份數字，換縣市會先閃出別的縣市的數字。
 */
import { useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';

import { ChoiceChips } from '@/components/admin/ChoiceChips';
import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { ChevronDown, ChevronUp, MapPinned } from '@/components/common/icons';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAdminCountyCode, useAdminCountyStore } from '@/store/adminCounty';

import { ADMIN_COUNTY_OPTIONS, adminCountyName } from './adminCounty';

export function AdminCountyPicker() {
  const { colors } = useAppTheme();
  const countyCode = useAdminCountyCode();
  const setCountyCode = useAdminCountyStore((s) => s.setCountyCode);
  const [open, setOpen] = useState(false);
  const name = adminCountyName(countyCode);

  const pick = (code: string) => {
    setCountyCode(code);
    setOpen(false);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`管理的縣市換成${adminCountyName(code)}`);
  };

  return (
    <Card>
      <View style={styles.box}>
        <View style={styles.row} accessible accessibilityLabel={`管理的縣市：${name}`}>
          <MapPinned size={22} color={colors.primary} />
          <View style={styles.flex}>
            <AppText variant="caption" color="textSecondary">
              管理的縣市
            </AppText>
            <AppText variant="heading">{name}</AppText>
          </View>
        </View>
        <AppText variant="caption" color="textSecondary">
          管理首頁的數字、場地清單、一次發佈草稿、待更新清單都只看這個縣市；新增場地的地圖也從這裡開始。
        </AppText>
        <Button
          label={open ? '收起縣市清單' : '換縣市'}
          icon={open ? ChevronUp : ChevronDown}
          variant="outline"
          accessibilityHint={open ? undefined : '列出全國 22 個縣市'}
          onPress={() => setOpen((o) => !o)}
        />
        {open ? (
          <ChoiceChips
            label="選要管理的縣市"
            options={ADMIN_COUNTY_OPTIONS}
            value={countyCode}
            onChange={pick}
            hint="還沒有資料的縣市，選了會看到 0。"
          />
        ) : null}
      </View>
    </Card>
  );
}

/** 只寫出目前管理的縣市（一次發佈草稿、待更新清單；為什麼不在這裡切換見檔頭） */
export function AdminCountyNote() {
  const name = adminCountyName(useAdminCountyCode());
  return (
    <AppText variant="body" color="textSecondary">
      管理的縣市：{name}（要換縣市，回管理首頁或場地清單按「換縣市」）
    </AppText>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1, gap: 2 },
});
