/**
 * 合法性徽章（DESIGN §2.6、§5.7）：外框 pill＋圖示＋文字。
 * 已查證類別用 `legal` 色＋Scale；未查證用灰色 `legalUnknown`＋ShieldQuestion＋「合法性未查證」。
 * 只負責顯示（清單卡片、地圖摘要卡、合法性說明裡都用這個）；場地頁標題下方可以點開說明的是 LegalBadgeButton。
 */
import { Badge } from '@/components/common/Badge';
import { LEGAL_BASIS } from '@/constants/kinds';
import { useAppTheme } from '@/hooks/useAppTheme';
import { legalBadgeAccessibilityLabel } from '@/lib/legalBasisInfo';
import type { LegalBasis } from '@/types/domain';

export function LegalBadge({ basis }: { basis: LegalBasis }) {
  const { colors } = useAppTheme();
  const meta = LEGAL_BASIS[basis];
  return (
    <Badge
      variant="outline"
      label={meta.label}
      icon={meta.icon}
      color={meta.verified ? colors.legal : colors.legalUnknown}
      accessibilityLabel={legalBadgeAccessibilityLabel(basis)}
    />
  );
}
