/**
 * 場地頁點合法性徽章的說明（src/lib/legalBasisInfo.ts，APP_SPEC §4.4「點徽章 → 說明 sheet
 * （類別意義＋『以主管機關公告為準』）」）。畫面上真的點得開、看得到這些字：e2e `legal-badge.spec.ts`。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { LEGAL_BASIS_AUTHORITY_NOTE, LEGAL_UNKNOWN_NOTICE } from '@/constants/attribution';
import { LEGAL_BASIS } from '@/constants/kinds';
import { LEGAL_BADGE_HINT, legalBadgeAccessibilityLabel, legalBasisInfo } from '@/lib/legalBasisInfo';
import type { LegalBasis } from '@/types/domain';

const ALL = Object.keys(LEGAL_BASIS) as LegalBasis[];
const VERIFIED = ALL.filter((b) => LEGAL_BASIS[b].verified);

/** APP_SPEC §6.1 收錄準則的表格：代碼 → 徽章文字（「合法性未查證（灰）」的（灰）是顏色註記，不是字） */
function specLegalTable(): Map<string, string> {
  const spec = readFileSync(join(__dirname, '../../../docs/APP_SPEC.md'), 'utf8');
  const start = spec.indexOf('### 6.1 收錄準則');
  const end = spec.indexOf('### 6.2', start);
  expect(start).toBeGreaterThan(-1);
  const rows = new Map<string, string>();
  for (const line of spec.slice(start, end).split('\n')) {
    const m = /^\| `([a-z_]+)` \| ([^|]+?) \|/.exec(line);
    if (m) rows.set(m[1], m[2].replace(/（灰）$/, '').trim());
  }
  return rows;
}

describe('legalBasisInfo：點徽章看到的說明', () => {
  it('七個類別都有說明，最後都附「以主管機關公告為準」', () => {
    expect(ALL).toHaveLength(7);
    for (const basis of ALL) {
      const info = legalBasisInfo(basis);
      expect(info.title.length).toBeGreaterThan(0);
      expect(info.meaning.length).toBeGreaterThan(0);
      expect(info.note).toBe(LEGAL_BASIS_AUTHORITY_NOTE);
      expect(info.note).toContain('以主管機關公告為準');
    }
  });

  it('固定提醒逐字（說明這是本平台的整理、不是官方認證）', () => {
    expect(LEGAL_BASIS_AUTHORITY_NOTE).toBe(
      '合法性類別由本平台依公開資料與管理單位提供的資訊整理，僅供參考；實際以主管機關公告為準。',
    );
  });

  it.each(VERIFIED)('已查證 %s：標題「合法性：類別」，意義是這個類別的說明', (basis) => {
    const info = legalBasisInfo(basis);
    expect(info.title).toBe(`合法性：${LEGAL_BASIS[basis].label}`);
    expect(info.meaning).toBe(LEGAL_BASIS[basis].description);
  });

  it('未查證：標題直接「合法性未查證」（不會變成「合法性：合法性未查證」），意義＝徽章下方那句提醒', () => {
    const info = legalBasisInfo('unknown');
    expect(info.title).toBe('合法性未查證');
    expect(info.meaning).toBe(LEGAL_UNKNOWN_NOTICE);
  });

  it('不同類別的意義都不一樣（不會整組套同一句）', () => {
    const meanings = ALL.map((b) => legalBasisInfo(b).meaning);
    expect(new Set(meanings).size).toBe(ALL.length);
  });

  it('類別代碼與徽章文字＝APP_SPEC §6.1 的表格（規格改了這裡會失敗，提醒一起改）', () => {
    const table = specLegalTable();
    expect([...table.keys()].sort()).toEqual([...ALL].sort());
    for (const basis of ALL) expect(LEGAL_BASIS[basis].label).toBe(table.get(basis));
  });
});

describe('徽章按鈕的無障礙名稱與提示', () => {
  it.each(VERIFIED)('已查證 %s：念「合法性：類別」（＝說明的標題）', (basis) => {
    expect(legalBadgeAccessibilityLabel(basis)).toBe(`合法性：${LEGAL_BASIS[basis].label}`);
    expect(legalBadgeAccessibilityLabel(basis)).toBe(legalBasisInfo(basis).title);
  });

  it('未查證：念「合法性未查證。」＋提醒，不用點開也聽得到要先向主管機關確認', () => {
    expect(legalBadgeAccessibilityLabel('unknown')).toBe(`合法性未查證。${LEGAL_UNKNOWN_NOTICE}`);
  });

  it('提示說明點了會發生什麼', () => {
    expect(LEGAL_BADGE_HINT).toBe('顯示這個合法性類別的說明');
  });
});
