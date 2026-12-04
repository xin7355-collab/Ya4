/**
 * 「修改基本資料」選「只改錯字」時的第 2 段：只有名稱、地址、管理或主辦單位。
 * 地址、管理單位原本有才顯示（只能改字，不能新增；原本沒有的寫在底下的說明）；類型、合法性、電話、網址不在這裡，
 * 那些改了是資料有變，要選「查證後修改」。規則在 src/lib/adminVenueEdit.ts（validateFixVenueTypo）。
 */
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { NEW_VENUE_LIMITS } from '@/lib/adminVenue';
import type { EditVenueField, EditVenueForm } from '@/lib/adminVenueEdit';

interface Props {
  form: EditVenueForm;
  onChange: (patch: Partial<EditVenueForm>) => void;
  /** 第一次按送出之後才有錯誤訊息 */
  err: (f: EditVenueField) => string | null;
  /** 原本有地址、管理單位才顯示那一格 */
  fields: { address: boolean; managerOrg: boolean };
  note: string;
}

export function TypoFixCard({ form, onChange, err, fields, note }: Props) {
  return (
    <Card>
      <SectionHeader title="2. 改錯字" subtitle="不算重新確認：來源與確認時間維持原本的" />
      <View style={styles.box}>
        <TextField
          label="場地名稱"
          value={form.name}
          onChangeText={(name) => onChange({ name })}
          maxLength={NEW_VENUE_LIMITS.name + 20}
          returnKeyType="done"
          error={err('name')}
        />
        {fields.address ? (
          <TextField
            label="地址"
            value={form.address}
            onChangeText={(address) => onChange({ address })}
            maxLength={NEW_VENUE_LIMITS.address + 20}
            error={err('address')}
          />
        ) : null}
        {fields.managerOrg ? (
          <TextField
            label="管理或主辦單位"
            value={form.managerOrg}
            onChangeText={(managerOrg) => onChange({ managerOrg })}
            maxLength={NEW_VENUE_LIMITS.managerOrg + 20}
            error={err('managerOrg')}
          />
        ) : null}
        <AppText variant="caption" color="textSecondary">
          {note}
        </AppText>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
