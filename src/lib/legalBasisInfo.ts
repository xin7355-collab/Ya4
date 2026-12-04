/**
 * 場地頁「合法性」徽章點開的說明（APP_SPEC §4.4「點徽章 → 說明 sheet（類別意義＋『以主管機關公告為準』）」、§6.1）。
 * 文字規則集中在這裡（有 jest 測試）；畫面元件（LegalBadge、LegalInfoSheet）只負責顯示。
 *
 * 為什麼要說明：「合法夜市」「私人場地」這些字是本平台的分類，攤販容易當成「這裡可以直接擺」。
 * 說明寫清楚這個類別是什麼意思，並固定提醒實際以主管機關公告為準（CLAUDE.md §8：資訊僅供參考）。
 */
import { LEGAL_BASIS_AUTHORITY_NOTE } from '@/constants/attribution';
import { LEGAL_BASIS } from '@/constants/kinds';
import type { LegalBasis } from '@/types/domain';

/**
 * 徽章的無障礙名稱：已查證「合法性：公有市場」；未查證「合法性未查證。＋說明」（VoiceOver 一次聽完，不用點開）。
 * 場地頁的徽章是按鈕時也用這個名稱（按鈕與徽章念的一樣）。
 */
export function legalBadgeAccessibilityLabel(basis: LegalBasis): string {
  const meta = LEGAL_BASIS[basis];
  return meta.verified ? `合法性：${meta.label}` : `${meta.label}。${meta.description}`;
}

/** 場地頁徽章按鈕的提示（VoiceOver 念完名稱後念） */
export const LEGAL_BADGE_HINT = '顯示這個合法性類別的說明';

export interface LegalBasisInfo {
  /** 說明的標題：已查證「合法性：公有市場」；未查證直接「合法性未查證」（不寫成「合法性：合法性未查證」） */
  title: string;
  /** 類別意義（APP_SPEC §6.1；kinds.ts 的 description） */
  meaning: string;
  /** 固定提醒（含「以主管機關公告為準」，src/constants/attribution.ts） */
  note: string;
}

export function legalBasisInfo(basis: LegalBasis): LegalBasisInfo {
  const meta = LEGAL_BASIS[basis];
  return {
    title: meta.verified ? `合法性：${meta.label}` : meta.label,
    meaning: meta.description,
    note: LEGAL_BASIS_AUTHORITY_NOTE,
  };
}
