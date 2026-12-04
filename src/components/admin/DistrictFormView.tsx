/**
 * 「改行政區」表單（只負責顯示與選擇；規則在 src/lib/adminVenueDistrict.ts，送出與二次確認在畫面）。
 * 1. 目前的行政區（怎麼來的：依位置自動判定／歸到最近的區／人工指定）→
 * 2. 要改成哪一區（人工指定的場地第一個是「改回依位置自動判定」，再來是場地位置附近的區；
 *    不能選的灰底、寫出原因）→ 送出（文字寫出要做的事，按了先跳確認）。
 * - 不預選：選哪一區要管理員自己決定（預選的話，連按送出就改到第一個區）。
 * - 每一區都不能選：不放送出按鈕，寫出「沒有可以改成的區」（原因在每一區下面）。
 * - 「請選要改成哪一區」只在按了送出之後才顯示。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { LandPlot } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import {
  AUTO_DISTRICT,
  DISTRICT_MESSAGES,
  districtSubmitLabel,
  type DistrictChoices,
  type DistrictPick,
} from '@/lib/adminVenueDistrict';

import { DistrictOptionRow } from './DistrictOptionRow';

interface Props {
  /** 打開時的場地名稱 */
  venueName: string;
  choices: DistrictChoices;
  pick: DistrictPick | null;
  onPick: (pick: DistrictPick) => void;
  /** 按了送出之後的選擇錯誤（還沒選、選了不能選的） */
  pickError: string | null;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function DistrictFormView({
  venueName,
  choices,
  pick,
  onPick,
  pickError,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 目前的行政區" subtitle={`場地：${venueName}`} />
          <AppText variant="bodyStrong">{choices.currentLine}</AppText>
          {choices.currentNote ? (
            <AppText variant="body" color="warningText">
              {choices.currentNote}
            </AppText>
          ) : null}
        </View>
      </Card>

      <Card>
        <View style={styles.box}>
          <SectionHeader title="2. 要改成哪一區" subtitle="攤販在這一區的清單、地圖才找得到這個場地" />
          <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="要改成哪一區">
            {choices.auto ? (
              <DistrictOptionRow
                title={choices.auto.title}
                detail={choices.auto.detail}
                blocked={choices.auto.blocked}
                selected={pick === AUTO_DISTRICT}
                disabled={busy}
                onSelect={() => onPick(AUTO_DISTRICT)}
              />
            ) : null}
            {choices.rows.map((r) => (
              <DistrictOptionRow
                key={r.code}
                title={r.title}
                detail={r.detail}
                blocked={r.blocked}
                current={r.current}
                selected={pick === r.code}
                disabled={busy}
                onSelect={() => onPick(r.code)}
              />
            ))}
          </View>
          <AppText variant="caption" color="textSecondary">
            {choices.rangeNote}
          </AppText>
        </View>
      </Card>

      {choices.selectable > 0 ? (
        <>
          <AppText variant="caption" color="textSecondary">
            改行政區不算重新確認：位置、來源、可信度與確認時間都維持原本的。
          </AppText>
          {pickError ? (
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {pickError}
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
          <Button label={districtSubmitLabel(pick)} icon={LandPlot} loading={busy} disabled={busy} onPress={onSubmit} />
        </>
      ) : (
        <AppText variant="body" color="warningText">
          {DISTRICT_MESSAGES.none}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  list: { gap: Spacing.sm },
});
