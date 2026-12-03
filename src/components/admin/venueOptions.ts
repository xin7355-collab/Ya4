/**
 * 「新增場地」與「修改基本資料」共用的選項：場地類型與合法性依據。
 * 放在一起，兩個表單的選項（順序、說明）不會一邊改了、另一邊忘了改。
 */
import { LEGAL_BASIS, VENUE_KINDS } from '@/constants/kinds';
import type { LegalBasis, VenueKind } from '@/types/domain';

import type { ChoiceOption } from './ChoiceChips';

export const KIND_OPTIONS: readonly ChoiceOption<VenueKind>[] = (Object.keys(VENUE_KINDS) as VenueKind[]).map((k) => ({
  value: k,
  label: VENUE_KINDS[k].label,
  icon: VENUE_KINDS[k].icon,
}));

/** 未查證放最後：先看到可以選的依據 */
export const LEGAL_OPTIONS: readonly ChoiceOption<LegalBasis>[] = (Object.keys(LEGAL_BASIS) as LegalBasis[])
  .sort((a, b) => Number(a === 'unknown') - Number(b === 'unknown'))
  .map((k) => ({ value: k, label: LEGAL_BASIS[k].label, hint: LEGAL_BASIS[k].description }));
