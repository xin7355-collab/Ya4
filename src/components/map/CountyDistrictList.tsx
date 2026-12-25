/**
 * 縣市頁的鄉鎮市區清單（APP_SPEC §4.2）：有資料的區依場地數排在前面；0 筆的區收合成一列
 * 「其他 N 區尚無資料」（有篩選時「其他 N 區沒有「夜市」的資料」），按了在下方展開、再按收合。
 * - 件數未知（沒有快取又載入失敗）：全部列出、不顯示件數也不淡化（不能把每一區都說成沒有資料）
 * - 收合列用 ListRow 的 expanded：螢幕閱讀器念「已收合／已展開」，箭頭朝下／朝上，不會讓人以為會換頁
 * 排序與文字規則在 src/lib/countyDistricts.ts（Jest 測過）；這裡只負責畫。
 */
import { useState } from 'react';
import { View } from 'react-native';

import { ListRow } from '@/components/common/ListRow';
import { collapsedDistrictsLabel, countyDistrictList, emptyDistrictText } from '@/lib/countyDistricts';

interface Props {
  /** 縣市的全部鄉鎮市區（地圖資產） */
  districts: readonly { code: string; name: string }[];
  /** 各區件數（有篩選時是該分類的場地數；沒列出的區＝0）；null＝件數未知 */
  counts: Readonly<Record<string, number>> | null;
  /** 篩選中的分類名稱（例：夜市）；null＝沒篩選 */
  tileLabel: string | null;
  onOpenDistrict: (districtCode: string) => void;
}

export function CountyDistrictList({ districts, counts, tileLabel, onOpenDistrict }: Props) {
  const [showEmpty, setShowEmpty] = useState(false);
  const { listed, collapsed } = countyDistrictList(districts, counts);
  const emptyText = emptyDistrictText(tileLabel);

  return (
    <View>
      {listed.map((d) => {
        const countText = d.count === null ? null : `${d.count} 個場地`;
        return (
          <ListRow
            key={d.code}
            title={d.name}
            subtitle={countText}
            onPress={() => onOpenDistrict(d.code)}
            accessibilityLabel={countText ? `${d.name}，${countText}` : d.name}
          />
        );
      })}
      {collapsed.length > 0 ? (
        <ListRow
          title={collapsedDistrictsLabel(collapsed.length, { tileLabel, anyListed: listed.length > 0 })}
          expanded={showEmpty}
          onPress={() => setShowEmpty((v) => !v)}
          accessibilityHint={showEmpty ? '收合這些區' : '在下方列出這些區'}
        />
      ) : null}
      {showEmpty
        ? collapsed.map((d) => (
            <ListRow
              key={d.code}
              title={d.name}
              subtitle={emptyText}
              dimmed
              onPress={() => onOpenDistrict(d.code)}
              accessibilityLabel={`${d.name}，${emptyText}`}
            />
          ))
        : null}
    </View>
  );
}
