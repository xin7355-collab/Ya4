/**
 * 公有市場的攤位怎麼申請（場地頁「招商」最下面、免責之前；APP_SPEC §4.4、DESIGN §5.13、ADR-0014 補充二十八）。
 * 什麼時候列、寫什麼都在 src/lib/stallApplication.ts；各縣市的規定與出處在 src/constants/stallApplication.ts。
 * - 先列「空攤公告」「申請資格」，其他的按一下才展開：同一個縣市每座市場都一樣，全部攤開會把後面的資料推很遠。
 * - 開連結不記 outbound_click：這是整個縣市的公告頁，不是這座市場的報名頁（ADR-0008，和 AskFirstContact 同樣的理由）。
 */
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { ExternalLink } from '@/components/common/icons';
import { ListRow } from '@/components/common/ListRow';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { StallGuide } from '@/lib/stallApplication';

import { LabeledLine } from './LabeledLine';

export function StallApplicationGuide({ guide }: { guide: StallGuide }) {
  const { colors } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  return (
    <View style={[styles.wrap, { borderTopColor: colors.border }]}>
      <AppText variant="bodyStrong">公有市場的攤位怎麼申請</AppText>
      {guide.lines.map((l) => (
        <LabeledLine key={l.label} label={l.label} value={l.text} />
      ))}
      {expanded ? guide.steps.map((l) => <LabeledLine key={l.label} label={l.label} value={l.text} />) : null}
      <ListRow
        title={expanded ? '收起申請步驟' : '看申請步驟'}
        expanded={expanded}
        onPress={() => setExpanded((v) => !v)}
      />
      {guide.links.map((l) => (
        <Button
          key={l.url}
          label={l.label}
          icon={ExternalLink}
          variant="outline"
          accessibilityHint="離開 App，用瀏覽器打開政府網頁"
          onPress={() => void Linking.openURL(l.url).catch(() => undefined)}
        />
      ))}
      <AppText variant="caption" color="textSecondary" tabular>
        {guide.note}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: Spacing.md },
});
