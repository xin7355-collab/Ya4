/**
 * 場地管理頁的「公開狀態」：現在誰看得到、發佈或改回草稿、看公開的場地頁，以及「下架」畫面的入口。
 * 能不能發佈／改回草稿由 venueStatusAction 決定（與伺服器 admin_set_venue_status 同一套條件）：草稿、
 * 位置不是還沒確認的估計位置才能發佈（合法性未查證也可以發佈，場地頁標「合法性未查證」，ADR-0021）。暫停營業、已歇業、恢復營業與刪除建錯的場地在「下架」畫面（/manage/[id]/takedown，入口按鈕在卡片最下面，
 * 文字依狀態換：takedownEntryLabel）。發佈／改回草稿按下去之前由畫面跳確認對話框（這張卡片只負責顯示）。
 * 狀態用圖示＋文字表示（Eye＝所有人都看得到、CirclePause＝暫停營業、DoorClosed＝已歇業、EyeOff＝只有管理員看得到），
 * 不只靠顏色。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import {
  CircleCheck,
  CirclePause,
  DoorClosed,
  ExternalLink,
  Eye,
  EyeOff,
  RotateCcw,
  Trash2,
  type LucideIcon,
} from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { takedownEntryLabel, venueVisibility, type VenueVisibilityKind } from '@/lib/adminTakedown';
import { venueStatusAction, type SetVenueStatusRequest } from '@/lib/adminVenueEdit';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import type { VenueDetail, VenueStatus } from '@/types/domain';

const VISIBILITY_ICON: Readonly<Record<VenueVisibilityKind, LucideIcon>> = {
  listed: Eye,
  paused: CirclePause,
  closed: DoorClosed,
  hidden: EyeOff,
};

/** 入口按鈕的圖示：營業中＝暫停、暫停或歇業＝恢復（最常做的那一件）、草稿＝刪除 */
const ENTRY_ICON: Partial<Record<VenueStatus, LucideIcon>> = {
  published: CirclePause,
  temporarily_closed: RotateCcw,
  permanently_closed: RotateCcw,
  draft: Trash2,
};

interface Props {
  venue: Pick<VenueDetail, 'id' | 'version' | 'status'>;
  /** 位置是估計的、還沒確認（不能發佈） */
  locationEstimated: boolean;
  busy: boolean;
  /** 剛改好的那一句（「已發佈…」「已改回草稿…」） */
  notice: string | null;
  error: string | null;
  /** 權限錯誤時的「重新登入」 */
  errorAction?: ReactNode;
  onChangeStatus: (kind: 'publish' | 'unpublish', request: SetVenueStatusRequest) => void;
  onOpenPublic: () => void;
  /** 打開「下架」畫面（暫停營業、已歇業、恢復營業、刪除） */
  onTakedown: () => void;
}

export function VenueStatusCard({
  venue,
  locationEstimated,
  busy,
  notice,
  error,
  errorAction,
  onChangeStatus,
  onOpenPublic,
  onTakedown,
}: Props) {
  const { colors } = useAppTheme();
  const action = venueStatusAction(venue, locationEstimated);
  const isPublic = venue.status !== 'draft' && venue.status !== 'merged';
  const visibility = venueVisibility(venue.status);
  const VisibilityIcon = VISIBILITY_ICON[visibility.kind];
  const visibilityColor =
    visibility.kind === 'listed' ? colors.legal : visibility.kind === 'paused' ? colors.warningText : colors.textSecondary;
  const entry = takedownEntryLabel(venue.status);

  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="公開狀態" subtitle={VENUE_STATUS_LABELS[venue.status]} />
        <View style={styles.row}>
          <VisibilityIcon size={20} color={visibilityColor} />
          <AppText variant="body" style={styles.flex}>
            {visibility.text}
          </AppText>
        </View>
        {notice ? (
          <View style={styles.row} accessibilityLiveRegion="polite">
            <CircleCheck size={20} color={colors.legal} />
            <AppText variant="body" color="legal" style={styles.flex}>
              {notice}
            </AppText>
          </View>
        ) : null}

        {isPublic ? <Button label="看公開的場地頁" icon={ExternalLink} variant="outline" onPress={onOpenPublic} /> : null}
        {action.kind === 'publish' ? (
          <Button
            label="發佈這個場地"
            icon={Eye}
            loading={busy}
            disabled={busy}
            accessibilityHint="發佈後所有人都看得到；按下去會先請你確認"
            onPress={() => onChangeStatus('publish', action.request)}
          />
        ) : action.kind === 'unpublish' ? (
          <Button
            label="改回草稿"
            icon={EyeOff}
            variant="outline"
            loading={busy}
            disabled={busy}
            accessibilityHint="改回草稿後只有管理員看得到；按下去會先請你確認"
            onPress={() => onChangeStatus('unpublish', action.request)}
          />
        ) : (
          <AppText variant="caption" color="warningText">
            {action.reason}
          </AppText>
        )}

        {error ? (
          <View style={styles.box}>
            <AppText variant="body" color="danger" accessibilityRole="alert">
              {error}
            </AppText>
            {errorAction}
          </View>
        ) : null}

        {entry ? (
          <Button
            label={entry}
            icon={ENTRY_ICON[venue.status]}
            variant="outline"
            disabled={busy}
            accessibilityHint="打開下架畫面；選好之後還會再請你確認一次"
            onPress={onTakedown}
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
