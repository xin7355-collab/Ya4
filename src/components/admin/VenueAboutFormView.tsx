/**
 * 「別名與簡介」表單（只負責顯示與輸入；檢查規則在 src/lib/adminVenueAbout.ts，送出在畫面）。
 * 別名欄底下即時顯示拆開、整理後會存成什麼（逗號、頓號會拆開，打的人當場看得到）；簡介欄底下即時顯示字數。
 * 欄位錯誤在第一次按「儲存修改」之後才顯示（打開時內容本來就和原本一樣，不先跳「沒有要改的地方」）；
 * 簡介裡有電話、LINE、網址的提醒立即顯示（不擋送出）。
 * 不算重新確認：沒有「怎麼確認的」；按鈕上方寫明來源、可信度、確認時間都不動。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Check } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import {
  ABOUT_LIMITS,
  aboutWarnings,
  aliasPreview,
  descriptionCountText,
  type VenueAboutErrors,
  type VenueAboutForm,
} from '@/lib/adminVenueAbout';

// 輸入框的上限比規則寬一點：超過時看得到錯誤訊息與字數，而不是突然打不進去（同其他表單）
const ALIASES_MAX = ABOUT_LIMITS.aliases * (ABOUT_LIMITS.alias + 1) + 20;
const DESCRIPTION_MAX = ABOUT_LIMITS.description + 20;

interface Props {
  /** 打開時的場地名稱 */
  venueName: string;
  form: VenueAboutForm;
  onChange: (patch: Partial<VenueAboutForm>) => void;
  /** 檢查結果；showErrors 為 false 時不顯示 */
  errors: VenueAboutErrors;
  /** 標紅色的欄位有幾個（不含「內容和原本一樣」） */
  fieldErrorCount: number;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function VenueAboutFormView({
  venueName,
  form,
  onChange,
  errors,
  fieldErrorCount,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const err = (f: 'aliases' | 'description') => (showErrors ? (errors[f] ?? null) : null);
  const contentError = showErrors ? (errors.content ?? null) : null;
  const warnings = aboutWarnings(form);

  return (
    <View style={styles.box}>
      <AppText variant="body" color="textSecondary">
        {`場地：${venueName}`}
      </AppText>

      <Card>
        <SectionHeader title="1. 別名（選填）" subtitle="攤販搜尋這些名字，也找得到這個場地" />
        <View style={styles.box}>
          <TextField
            label="別名（一行一個）"
            placeholder="例：逢甲商圈"
            value={form.aliases}
            onChangeText={(aliases) => onChange({ aliases })}
            multiline
            autoCorrect={false}
            maxLength={ALIASES_MAX}
            hint={`舊名、俗稱、簡稱都可以；最多 ${ABOUT_LIMITS.aliases} 個，每個 ${ABOUT_LIMITS.alias} 字內。用逗號或頓號隔開的也會自動分開。`}
            error={err('aliases')}
          />
          <AppText variant="caption" color="textSecondary">
            {aliasPreview(form.aliases)}
          </AppText>
        </View>
      </Card>

      <Card>
        <SectionHeader title="2. 簡介（選填）" subtitle="顯示在場地頁標題下方" />
        <View style={styles.box}>
          <TextField
            label="簡介"
            placeholder="例：位在逢甲商圈內的觀光夜市，週末人潮最多。"
            value={form.description}
            onChangeText={(description) => onChange({ description })}
            multiline
            maxLength={DESCRIPTION_MAX}
            hint="寫位置、特色、適合賣什麼。營業時間、攤位費、招商請填在各自的地方；不要放個人攤商的電話或 LINE。"
            error={err('description')}
          />
          <AppText variant="caption" color="textSecondary">
            {descriptionCountText(form.description)}
          </AppText>
        </View>
      </Card>

      {warnings.map((w) => (
        <AppText key={w} variant="body" color="warningText">
          {w}
        </AppText>
      ))}
      <AppText variant="caption" color="textSecondary">
        改別名與簡介不算重新確認：來源、可信度與確認時間都維持原本的。
      </AppText>
      {contentError ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          {contentError}
        </AppText>
      ) : null}
      {showErrors && fieldErrorCount > 0 ? (
        <AppText variant="body" color="danger" accessibilityRole="alert">
          還有 {fieldErrorCount} 個地方要修改（標紅色的欄位）。
        </AppText>
      ) : null}
      {submitError ? (
        <Card>
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {submitError}
            </AppText>
            {submitAction}
          </View>
        </Card>
      ) : null}
      <Button label="儲存修改" icon={Check} loading={busy} disabled={busy} onPress={onSubmit} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
