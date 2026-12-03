/**
 * 「改位置」表單（只負責顯示與輸入；規則在 src/lib/adminVenueLocation.ts，送出與二次確認在畫面）。
 * 1. 怎麼改（查證後修改／只修正標記，不預選；選了下面才出現地圖）→ 2. 新的位置（地圖上淡灰色的是原本的位置，
 * 新位置要另外點；下面寫出離原本多遠，超過 1 公里另外提醒）→ 3. 怎麼確認的（只有查證後修改）→ 「儲存新位置」
 * （按了會先跳確認對話框，寫出移動距離）。
 * 欄位錯誤在第一次按送出之後才顯示；移動距離與「離很遠」的提醒一選好就顯示（手指誤點地圖，標記就跑走了）。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { MapPin } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { TextField } from '@/components/common/TextField';
import { Spacing } from '@/constants/theme';
import { CONFIRM_METHODS, NEW_VENUE_LIMITS, type ConfirmMethod } from '@/lib/adminVenue';
import {
  LOCATION_EDIT_MODE_OPTIONS,
  formatMoveDistance,
  locationMoveWarning,
  moveDistanceM,
  sameVenueLocation,
  type LocationEditMode,
  type LocationErrors,
  type LocationField,
  type LocationForm,
  type LocationNote,
} from '@/lib/adminVenueLocation';
import { formatLatLng, type LngLat } from '@/lib/coordsInput';

import { ChoiceChips, type ChoiceOption } from './ChoiceChips';
import { VenueLocationField } from './VenueLocationField';

const MODE_OPTIONS: readonly ChoiceOption<LocationEditMode>[] = LOCATION_EDIT_MODE_OPTIONS;

const METHOD_OPTIONS: readonly ChoiceOption<ConfirmMethod>[] = CONFIRM_METHODS.map((m) => ({
  value: m.value,
  label: m.label,
  hint: m.hint,
}));

interface Props {
  /** 打開時的場地：名稱、原本的位置與行政區 */
  venueName: string;
  original: LngLat;
  districtName: string;
  /** 打開時就「位置要確認」的說明（場地管理頁同一句）；沒有就不顯示 */
  originalNote: LocationNote | null;
  form: LocationForm;
  onChange: (patch: Partial<LocationForm>) => void;
  errors: LocationErrors;
  showErrors: boolean;
  busy: boolean;
  submitError: string | null;
  submitAction?: ReactNode;
  onSubmit: () => void;
}

export function LocationFormView({
  venueName,
  original,
  districtName,
  originalNote,
  form,
  onChange,
  errors,
  showErrors,
  busy,
  submitError,
  submitAction,
  onSubmit,
}: Props) {
  const err = (f: LocationField) => (showErrors ? (errors[f] ?? null) : null);
  const selected = LOCATION_EDIT_MODE_OPTIONS.find((o) => o.value === form.mode);
  const mode = selected ? selected.value : null;
  // 移動距離：一樣的位置不寫距離（按送出時才說「和原本的一樣」）
  const moved =
    form.location && !sameVenueLocation(form.location, original) ? moveDistanceM(original, form.location) : null;
  const farWarning = moved == null ? null : locationMoveWarning(moved, mode);

  return (
    <View style={styles.box}>
      <Card>
        <View style={styles.box}>
          <SectionHeader title="1. 怎麼改" subtitle={`場地：${venueName}`} />
          <ChoiceChips
            label="修改方式"
            options={MODE_OPTIONS}
            value={mode}
            onChange={(next) => onChange({ mode: next })}
            hint={
              selected?.hint ??
              '場地搬家了，或查證後確認了新位置，選「查證後修改」；場地沒搬、只是標記放錯了，選「只修正標記」。先選一個，下面才會出現地圖。'
            }
            error={err('mode')}
          />
        </View>
      </Card>

      {mode ? (
        <>
          <Card>
            <View style={styles.box}>
              <SectionHeader title="2. 新的位置" subtitle={`原本：${formatLatLng(original)}（${districtName}）`} />
              {originalNote ? (
                <AppText variant="body" color={originalNote.tone === 'warning' ? 'warningText' : 'textSecondary'}>
                  {originalNote.text}
                </AppText>
              ) : null}
              <VenueLocationField
                value={form.location}
                method={form.locationMethod}
                reference={original}
                onChange={(location, locationMethod) => onChange({ location, locationMethod })}
                error={err('location')}
              />
              {moved != null ? (
                <AppText variant="bodyStrong" accessibilityLiveRegion="polite">
                  離原本{formatMoveDistance(moved)}
                </AppText>
              ) : null}
              {farWarning ? (
                <AppText variant="body" color="warningText" accessibilityRole="alert">
                  {farWarning}
                </AppText>
              ) : null}
              <AppText variant="caption" color="textSecondary">
                行政區會依新位置重新判定；人工指定行政區的場地不會跟著改。
              </AppText>
            </View>
          </Card>

          {mode === 'verified' ? (
            <Card>
              <View style={styles.box}>
                <SectionHeader title="3. 怎麼確認的" subtitle="會記成這次的資料來源，確認時間是現在（場地頁會寫出確認日期）" />
                <ChoiceChips
                  label="確認方式"
                  options={METHOD_OPTIONS}
                  value={form.method}
                  onChange={(method) => onChange({ method })}
                  error={err('method')}
                />
                {form.method === 'official_notice' ? (
                  <TextField
                    label="公告網址"
                    placeholder="https://"
                    value={form.evidenceUrl}
                    onChangeText={(evidenceUrl) => onChange({ evidenceUrl })}
                    keyboardType="url"
                    autoCapitalize="none"
                    autoCorrect={false}
                    maxLength={NEW_VENUE_LIMITS.url + 20}
                    error={err('evidenceUrl')}
                  />
                ) : null}
              </View>
            </Card>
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
          <Button
            label="儲存新位置"
            icon={MapPin}
            loading={busy}
            disabled={busy}
            accessibilityHint="按下去會先請你確認一次"
            onPress={onSubmit}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
});
