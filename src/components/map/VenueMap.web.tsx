/**
 * 網頁版「地圖模式」：不打包 react-native-maps（不支援網頁），
 * 改為清單＋外部地圖連結（Apple 地圖 / Google 地圖）。
 * 沒有可以拖動的地圖，所以不回報範圍（onBBoxChange）、不查 bbox，也就沒有「無法更新地圖範圍」的提示。
 * 注意：禁止直接使用 tile.openstreetmap.org（違反 OSM Tile Usage Policy）。
 */
import {
  MapPin,
} from '@/components/common/icons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Card } from '@/components/common/Card';
import { ListRow } from '@/components/common/ListRow';
import { ExternalMapLinks } from '@/components/venue/ExternalMapLinks';
import { SESSION_TYPES } from '@/constants/kinds';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { capMarkers } from '@/lib/bboxPins';

import type { VenueMapProps } from './VenueMap.types';

export function VenueMap({ venues, center, onSelectVenue }: VenueMapProps) {
  const { colors } = useAppTheme();
  const { shown } = capMarkers(venues);
  return (
    <Card>
      <AppText variant="caption" color="textSecondary">
        網頁版不提供互動地圖，請用下方連結在 Apple 地圖或 Google 地圖開啟。
      </AppText>
      {shown.length === 0 ? (
        <ExternalMapLinks lat={center.lat} lng={center.lng} label="此區域" />
      ) : (
        <View style={styles.list}>
          {shown.map((v) => (
            <View key={v.id} style={styles.item}>
              <ListRow
                icon={MapPin}
                iconColor={v.sessionTypes[0] ? SESSION_TYPES[v.sessionTypes[0]].accent : colors.text}
                title={v.name}
                subtitle={v.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、')}
                onPress={() => onSelectVenue(v.id)}
              />
              <ExternalMapLinks lat={v.lat} lng={v.lng} label={v.name} venueId={v.id} surface="map_callout" />
            </View>
          ))}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.md },
  item: { gap: Spacing.xs },
});
