/**
 * 場地頁「地點與聯絡」卡片（APP_SPEC §4.4 版面順序 6、7）：小地圖、地址、外部地圖、管理或主辦單位、電話、
 * 官方網站、社群專頁。
 * - 點是大概位置的（沿路擺的攤集區、夜市，標在路段中間）：地址下面寫攤位可能在周圍多遠（2026-12-27，locationRange）。
 *   已歇業的不寫：已經沒有攤位可以找。
 * - 寫出管理或主辦單位（2026-12-25 從標頭移過來：標頭只寫縣市・區，單位名稱沒有標示會被當成地名），「打電話」只撥這個
 *   單位的電話（ContactPhoneButton；看不懂的舊值不顯示）；沒有電話就列可以先問的機關（AskFirstContact）。
 * - 官網、社群專頁的網址只會是 https://（資料表 CHECK；管理員從 App 改的還要通過 private.is_safe_https_url），
 *   畫面上再用 isHttpsLink 擋一次（APP_SPEC §4.4 驗收：非 https:// 的網址不顯示為連結）。
 * - 開啟連結前先記 outbound_click（ADR-0008）。
 */
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { Globe, MapPin, Users } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { AskFirstContact } from '@/components/venue/AskFirstContact';
import { ContactPhoneButton } from '@/components/venue/ContactPhoneButton';
import { ExternalMapLinks } from '@/components/venue/ExternalMapLinks';
import { VenueMiniMap } from '@/components/venue/VenueMiniMap';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { locationRange } from '@/lib/geo';
import { isHttpsLink } from '@/lib/venueActions';
import { trackOutboundClick } from '@/services/analytics';
import type { VenueDetail } from '@/types/domain';

export function VenueContactCard({ venue }: { venue: VenueDetail }) {
  const { colors, isDark } = useAppTheme();
  const websiteUrl = isHttpsLink(venue.websiteUrl) ? venue.websiteUrl : null;
  const socialUrl = isHttpsLink(venue.socialUrl) ? venue.socialUrl : null;
  const range = venue.status === 'permanently_closed' ? null : locationRange(venue.locationAccuracyM);

  return (
    <Card>
      <SectionHeader title="地點與聯絡" />
      {/* 手機版小地圖（點了開地圖 App）；網頁版不畫，只有地址與下面的地圖按鈕（APP_SPEC §4.4 位置） */}
      <VenueMiniMap venueId={venue.id} name={venue.name} lat={venue.lat} lng={venue.lng} />
      <View style={styles.addressRow}>
        <MapPin size={18} color={isDark ? colors.text : colors.secondary} />
        <AppText variant="body" style={styles.flex} selectable>
          {venue.address ?? `${venue.countyName}${venue.districtName}`}
        </AppText>
      </View>
      {range ? (
        <AppText variant="body" color="textSecondary">
          地圖上的點是大概位置，攤位可能在周圍{range}內。
        </AppText>
      ) : null}
      {venue.isDemo ? (
        <AppText variant="caption" color="textSecondary">
          示意資料的座標為該區中心附近的虛構位置。
        </AppText>
      ) : null}
      <ExternalMapLinks lat={venue.lat} lng={venue.lng} label={venue.name} venueId={venue.id} surface="venue_detail" />
      {/* 沒有電話也寫：公有市場多半找公所，至少知道要問誰。緊接在電話上面，看得出撥過去是哪個單位 */}
      {venue.managerOrg ? (
        <AppText variant="body" selectable>
          管理或主辦單位：{venue.managerOrg}
        </AppText>
      ) : null}
      <ContactPhoneButton venueId={venue.id} phone={venue.contactPhone} />
      <AskFirstContact venue={venue} />
      {websiteUrl ? (
        <Button
          label="官方網站"
          icon={Globe}
          variant="outline"
          onPress={() => {
            trackOutboundClick(venue.id, 'website', 'venue_detail');
            Linking.openURL(websiteUrl).catch(() => undefined);
          }}
        />
      ) : null}
      {socialUrl ? (
        <Button
          label="社群專頁"
          icon={Users}
          variant="outline"
          onPress={() => {
            trackOutboundClick(venue.id, 'social', 'venue_detail');
            Linking.openURL(socialUrl).catch(() => undefined);
          }}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  addressRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
});
