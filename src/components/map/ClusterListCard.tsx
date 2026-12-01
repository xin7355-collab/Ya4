/**
 * 縣市頁：地圖已放到最大、群聚仍分不開時（同一棟建物或同一條街的幾個市集），
 * 在底部資訊卡列出這幾個場地；選一個就換成該場地的摘要卡。
 */
import { StyleSheet, View } from 'react-native';

import { ListRow } from '@/components/common/ListRow';
import { SESSION_TYPES } from '@/constants/kinds';
import type { FoundVenue } from '@/types/domain';

import { MapBottomCard } from './MapBottomCard';

interface ClusterListCardProps {
  venues: readonly FoundVenue[];
  onSelectVenue: (id: string) => void;
  onClose: () => void;
  bottomInset?: number;
  onHeightChange?: (h: number) => void;
}

export function ClusterListCard({ venues, onSelectVenue, onClose, bottomInset, onHeightChange }: ClusterListCardProps) {
  return (
    <MapBottomCard
      contentKey={`cluster-${venues.map((v) => v.id).join('|')}`}
      title={`這一帶有 ${venues.length} 個場地`}
      subtitle="位置太近，地圖上分不開；請從清單選擇"
      onClose={onClose}
      bottomInset={bottomInset}
      onHeightChange={onHeightChange}>
      <View style={styles.list}>
        {venues.map((v) => {
          const sessions = v.sessionTypes.map((t) => SESSION_TYPES[t].label).join('、');
          return (
            <ListRow
              key={v.id}
              title={v.name}
              subtitle={[v.districtName, sessions || null].filter(Boolean).join('・')}
              onPress={() => onSelectVenue(v.id)}
              accessibilityLabel={[v.name, v.districtName, sessions || null].filter(Boolean).join('，')}
              accessibilityHint="開啟場地摘要卡"
            />
          );
        })}
      </View>
    </MapBottomCard>
  );
}

const styles = StyleSheet.create({
  list: {},
});
