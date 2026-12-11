/**
 * 可信度徽章的文字（src/lib/credibilityInfo.ts；APP_SPEC §5.4、DESIGN.md §5.6）。
 * 畫面上真的看得到、點得開：e2e `credibility-badge.spec.ts`。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { DISCLAIMER_SHORT } from '@/constants/attribution';
import { CREDIBILITY } from '@/constants/kinds';
import {
  CREDIBILITY_BADGE_HINT,
  credibilityInfo,
  credibilityView,
  FACT_TYPE_LABEL,
  stalenessRule,
  VERIFIED_BY,
} from '@/lib/credibilityInfo';
import { FRESHNESS_POLICIES } from '@/lib/freshness';
import type { DataSourceRef, FreshnessFactType, VerificationLevel } from '@/types/domain';

const NOW = new Date('2026-12-04T12:00:00+08:00');
/** 現在往前 n 天又 1 分鐘（時效用經過時間算：剛好 n 天整也算滿 n 天） */
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000 - 60000).toISOString();

const SOURCE: DataSourceRef = {
  id: '00000000-0000-4000-8000-000000000009',
  kind: 'organizer_notice',
  title: '2026 年下半年招商公告',
  publisher: '夜市主辦單位',
  url: 'https://example.com/notice',
  license: 'fact_only',
  attributionText: null,
  retrievedAt: '2026-11-02T09:00:00+08:00',
};

describe('credibilityView：徽章、旁邊的日期、VoiceOver 念的', () => {
  it('APP_SPEC §5.4 的例子：「11/02 確認」，VoiceOver 念「可信度：官方確認，2026 年 11 月 2 日確認」', () => {
    const v = credibilityView('official_confirmed', '2026-11-02T10:00:00+08:00', 'venue_core', NOW);
    expect(v).toEqual({
      label: 'official',
      badgeText: '官方確認',
      dateText: '11/02 確認',
      agingText: null,
      accessibilityLabel: '可信度：官方確認，2026 年 11 月 2 日確認',
    });
  });

  it('四種徽章：本站確認顯示「近期確認」，使用者回報與未驗證都顯示「待驗證」', () => {
    const at = '2026-12-01T10:00:00+08:00';
    expect(credibilityView('official_confirmed', at, 'stall_fee', NOW).badgeText).toBe('官方確認');
    expect(credibilityView('staff_verified', at, 'stall_fee', NOW).badgeText).toBe('近期確認');
    expect(credibilityView('community_reported', at, 'stall_fee', NOW).badgeText).toBe('待驗證');
    expect(credibilityView('unverified', at, 'stall_fee', NOW).badgeText).toBe('待驗證');
  });

  it('不是今年的日期寫出年份：只寫「12/01」會被當成今年 12 月 1 日', () => {
    const v = credibilityView('community_reported', '2025-12-01T10:00:00+08:00', 'venue_core', NOW);
    expect(v.dateText).toBe('2025/12/01 確認');
    expect(v.accessibilityLabel).toBe('可信度：待驗證，2025 年 12 月 1 日確認，有一段時間未確認');
  });

  it('年份看台灣日期：台灣元旦 00:30（UTC 還是去年）算今年；台灣 12/31 23:00 算去年', () => {
    const newYear = new Date('2027-01-01T08:00:00+08:00');
    expect(credibilityView('staff_verified', '2026-12-31T16:30:00Z', 'venue_core', newYear).dateText).toBe('01/01 確認');
    expect(credibilityView('staff_verified', '2026-12-31T15:00:00Z', 'venue_core', newYear).dateText).toBe(
      '2026/12/31 確認',
    );
  });

  it('全天性日期字串只換格式，不當 UTC 午夜解析（海外時區也不會差一天）', () => {
    const v = credibilityView('staff_verified', '2026-11-27', 'venue_session', NOW);
    expect(v.dateText).toBe('11/27 確認');
    expect(v.accessibilityLabel).toBe('可信度：近期確認，2026 年 11 月 27 日確認');
  });

  // 開放資料寫入的場地都沒有確認時間：以前照時效（從未確認＝historical）全部標成橘色「資料可能過時」，
  // 但沒有確認過就談不上過時；內容政策頁寫的是「收進來時先標「待驗證」」
  it('從未確認或看不懂：一律「待驗證」＋「尚未確認」，不論等級與資料類型（不顯示 NaN）', () => {
    const levels: VerificationLevel[] = ['official_confirmed', 'staff_verified', 'community_reported', 'unverified'];
    for (const level of levels) {
      for (const factType of Object.keys(FRESHNESS_POLICIES) as FreshnessFactType[]) {
        for (const at of [null, undefined, '', 'not-a-date']) {
          const v = credibilityView(level, at, factType, NOW);
          expect(v.label).toBe('unverified');
          expect(v.badgeText).toBe('待驗證');
          expect(v.dateText).toBe('尚未確認');
          expect(v.agingText).toBeNull();
          expect(v.accessibilityLabel).toBe('可信度：待驗證，尚未確認');
        }
      }
    }
  });

  it('確認過的才會過時：場地基本資料 3 年沒確認是「資料可能過時」，不是「待驗證」', () => {
    const v = credibilityView('unverified', '2023-11-01T10:00:00+08:00', 'venue_core', NOW);
    expect(v.label).toBe('outdated');
    expect(v.dateText).toBe('2023/11/01 確認');
  });

  it.each(Object.keys(FRESHNESS_POLICIES) as FreshnessFactType[])(
    '%s：滿老化門檻那天起加小字「有一段時間未確認」，前一天沒有；過時換徽章、不再加小字',
    (factType) => {
      const p = FRESHNESS_POLICIES[factType];
      const before = credibilityView('official_confirmed', daysAgo(p.staleAfterDays - 1), factType, NOW);
      expect(before.badgeText).toBe('官方確認');
      expect(before.agingText).toBeNull();
      expect(before.accessibilityLabel).not.toContain('有一段時間未確認');

      const aging = credibilityView('official_confirmed', daysAgo(p.staleAfterDays), factType, NOW);
      expect(aging.badgeText).toBe('官方確認');
      expect(aging.agingText).toBe('有一段時間未確認');
      expect(aging.accessibilityLabel).toMatch(/確認，有一段時間未確認$/);

      const stale = credibilityView('official_confirmed', daysAgo(p.alertAfterDays), factType, NOW);
      expect(stale.badgeText).toBe('資料可能過時');
      expect(stale.agingText).toBeNull();
      expect(stale.accessibilityLabel).not.toContain('有一段時間未確認');
    },
  );

  it('今天確認的也寫日期（今天的日期）', () => {
    expect(credibilityView('staff_verified', '2026-12-04T08:00:00+08:00', 'recruitment', NOW).dateText).toBe(
      '12/04 確認',
    );
  });
});

describe('stalenessRule：「多久算過時」與 DB freshness_policies 同一組門檻', () => {
  it('四種資料逐字（整年的門檻寫「1 年」「2 年」）', () => {
    expect(stalenessRule('venue_core')).toBe(
      '場地基本資料確認後滿 1 年，會加上「有一段時間未確認」；滿 2 年改成「資料可能過時」。',
    );
    expect(stalenessRule('venue_session')).toBe(
      '營業時段確認後滿 90 天，會加上「有一段時間未確認」；滿 180 天改成「資料可能過時」。',
    );
    expect(stalenessRule('stall_fee')).toBe('攤位費確認後滿 30 天，會加上「有一段時間未確認」；滿 90 天改成「資料可能過時」。');
    expect(stalenessRule('recruitment')).toBe('招商確認後滿 14 天，會加上「有一段時間未確認」；滿 30 天改成「資料可能過時」。');
  });

  it('門檻與 APP_SPEC §5.3 的表一致（改了政策沒改說明，這裡會失敗）', () => {
    const spec = readFileSync(join(__dirname, '../../../docs/APP_SPEC.md'), 'utf8');
    const start = spec.indexOf('### 5.3 新鮮度政策');
    const end = spec.indexOf('### 5.4', start);
    expect(start).toBeGreaterThan(-1);
    const table = new Map<string, number[]>();
    for (const line of spec.slice(start, end).split('\n')) {
      const m = /^\| [^|`]+`([a-z_]+)` \| < (\d+) \| (\d+)–\d+ \| (\d+)–\d+ \|/.exec(line);
      if (m) table.set(m[1], [Number(m[2]), Number(m[3]), Number(m[4])]);
    }
    expect(table.size).toBe(4);
    for (const factType of Object.keys(FACT_TYPE_LABEL) as FreshnessFactType[]) {
      const p = FRESHNESS_POLICIES[factType];
      expect(table.get(factType)).toEqual([p.staleAfterDays, p.staleAfterDays, p.alertAfterDays]);
    }
  });
});

describe('credibilityInfo：點徽章看到的說明', () => {
  it('官方確認的攤位費：標題、意義、誰確認的、確認日期（多久以前）、來源、多久算過時、固定提醒', () => {
    const info = credibilityInfo('official_confirmed', '2026-11-25T10:00:00+08:00', 'stall_fee', SOURCE, NOW);
    expect(info).toEqual({
      title: '可信度：官方確認',
      meaning: CREDIBILITY.official.description,
      rows: [
        { label: '誰確認的', value: '主辦或管理單位（公告、書面或官方窗口回覆）' },
        { label: '確認日期', value: '2026/11/25（9 天前）' },
        { label: '來源', value: '2026 年下半年招商公告' },
        { label: '多久算過時', value: stalenessRule('stall_fee') },
      ],
      note: DISCLAIMER_SHORT,
    });
  });

  it('過時的資料：標題與意義講「資料可能過時」，「誰確認的」看得出當初是誰確認的', () => {
    const info = credibilityInfo('staff_verified', '2024-05-01T10:00:00+08:00', 'venue_core', SOURCE, NOW);
    expect(info.title).toBe('可信度：資料可能過時');
    expect(info.meaning).toBe(CREDIBILITY.outdated.description);
    expect(info.rows[0]).toEqual({ label: '誰確認的', value: '本站人員（實地走訪或電話詢問）' });
    expect(info.rows[1]).toEqual({ label: '確認日期', value: '2024/05/01（約 2 年前）' });
  });

  it('從未確認：標題「可信度：待驗證」、誰確認的寫還沒有人確認（等級寫官方確認也一樣）、確認日期「還沒有確認過」', () => {
    for (const level of ['unverified', 'official_confirmed'] as const) {
      const info = credibilityInfo(level, null, 'venue_core', SOURCE, NOW);
      expect(info.title).toBe('可信度：待驗證');
      expect(info.meaning).toBe(CREDIBILITY.unverified.description);
      expect(info.rows.slice(0, 2)).toEqual([
        { label: '誰確認的', value: VERIFIED_BY.unverified },
        { label: '確認日期', value: '還沒有確認過' },
      ]);
    }
  });

  it('今天確認：「（今天）」；從未確認：「還沒有確認過」', () => {
    expect(credibilityInfo('staff_verified', '2026-12-04T08:00:00+08:00', 'recruitment', SOURCE, NOW).rows[1].value).toBe(
      '2026/12/04（今天）',
    );
    expect(credibilityInfo('unverified', null, 'recruitment', SOURCE, NOW).rows[1].value).toBe('還沒有確認過');
  });

  it('沒有記錄來源（null）或這次沒讀來源（undefined，舊快取）：不列「來源」這一行', () => {
    for (const source of [null, undefined]) {
      const info = credibilityInfo('official_confirmed', '2026-11-25T10:00:00+08:00', 'stall_fee', source, NOW);
      expect(info.rows.map((r) => r.label)).toEqual(['誰確認的', '確認日期', '多久算過時']);
    }
  });

  it('來源標題是空白：寫「未命名的來源」，不留一行空白（與資料來源區相同）', () => {
    const info = credibilityInfo('official_confirmed', '2026-11-25T10:00:00+08:00', 'stall_fee', { ...SOURCE, title: ' 　' }, NOW);
    expect(info.rows.find((r) => r.label === '來源')?.value).toBe('未命名的來源');
  });

  it('四種等級都有「誰確認的」；提示說得出點了會看到什麼', () => {
    for (const level of Object.keys(VERIFIED_BY) as VerificationLevel[]) {
      expect(VERIFIED_BY[level].length).toBeGreaterThan(0);
    }
    expect(Object.keys(VERIFIED_BY)).toHaveLength(4);
    expect(CREDIBILITY_BADGE_HINT).toBe('顯示這段資料是誰、什麼時候確認的，以及多久算過時');
  });
});
