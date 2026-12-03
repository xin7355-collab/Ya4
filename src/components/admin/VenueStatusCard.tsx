/**
 * 場地管理頁的「公開狀態」：現在誰看得到、發佈或改回草稿、看公開的場地頁。
 * 能不能切換由 venueStatusAction 決定（與伺服器 admin_set_venue_status 同一套條件）：草稿且合法性已查證才能發佈；
 * 暫停營業、已結束營業不在這裡切換。按下去之前由畫面跳確認對話框（這張卡片只負責顯示）。
 * 狀態用圖示＋文字表示（Eye＝所有人都看得到、EyeOff＝只有管理員看得到），不只靠顏色。
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/common/AppText';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { CircleCheck, ExternalLink, Eye, EyeOff } from '@/components/common/icons';
import { SectionHeader } from '@/components/common/SectionHeader';
import { Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { venueStatusAction, type SetVenueStatusRequest } from '@/lib/adminVenueEdit';
import { VENUE_STATUS_LABELS } from '@/lib/adminVenueList';
import type { VenueDetail } from '@/types/domain';

interface Props {
  venue: Pick<VenueDetail, 'id' | 'version' | 'status' | 'legalBasis'>;
  busy: boolean;
  /** 剛改好的那一句（「已發佈…」「已改回草稿…」） */
  notice: string | null;
  error: string | null;
  /** 權限錯誤時的「重新登入」 */
  errorAction?: ReactNode;
  onChangeStatus: (kind: 'publish' | 'unpublish', request: SetVenueStatusRequest) => void;
  onOpenPublic: () => void;
}

export function VenueStatusCard({ venue, busy, notice, error, errorAction, onChangeStatus, onOpenPublic }: Props) {
  const { colors } = useAppTheme();
  const action = venueStatusAction(venue);
  const isPublic = venue.status !== 'draft' && venue.status !== 'merged';

  return (
    <Card>
      <View style={styles.box}>
        <SectionHeader title="公開狀態" subtitle={VENUE_STATUS_LABELS[venue.status]} />
        <View style={styles.row}>
          {isPublic ? <Eye size={20} color={colors.legal} /> : <EyeOff size={20} color={colors.textSecondary} />}
          <AppText variant="body" style={styles.flex}>
            {isPublic ? '所有人都看得到這個場地。' : '這是草稿，只有管理員看得到。'}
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
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  box: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  flex: { flex: 1 },
});
