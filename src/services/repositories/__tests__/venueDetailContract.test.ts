/**
 * 場地頁一次讀完的契約：資料庫函式 get_venue_detail 給的欄位＝App 讀的欄位（ADR-0006 補充一）。
 *
 * 為什麼：欄位清單寫在資料庫函式裡，轉換寫在 App 這邊，兩邊分開改。App 多讀一個函式沒給的欄位不會出錯，只會永遠是空的
 * （例：電話沒給，場地頁的「打電話」默默不見）；函式多給沒人讀的欄位，每打開一頁都白白多傳。
 *
 * 怎麼比：
 * - 資料庫給什麼：讀 SQL 測試 43 的欄位表。那支測試拿函式真正的回應逐段核對過，這裡不另外抄一份
 * - App 讀什麼：把每一段資料包一層 Proxy，跑一次 mapVenueDetail，記下讀過哪些鍵
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { mapVenueDetail } from '@/services/repositories/supabaseMappers';

const SQL_TEST = readFileSync(join(__dirname, '../../../../supabase/tests/43_venue_detail.sql'), 'utf8');

/** SQL 測試 43 的欄位表：('sessions', r -> 'sessions' -> 0, 'closes_at,…' '…') → { sessions: ['closes_at', …] } */
function contractSections(sql: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const m of sql.matchAll(/\('([^']+)', r((?: -> (?:'[a-z_]+'|\d+))*),\s*((?:'[a-z_,]+'\s*)+)\)/g)) {
    out[m[1]] = [...m[3].matchAll(/'([a-z_,]+)'/g)].map((p) => p[1]).join('').split(',');
  }
  return out;
}

const CONTRACT = contractSections(SQL_TEST);

/** 把一列資料包起來，記下讀過哪些鍵（同一個 label 的幾列合在一起） */
function recorder() {
  const reads: Record<string, Set<string>> = {};
  const watch = (label: string, row: Record<string, unknown>) => {
    reads[label] ??= new Set();
    return new Proxy(row, {
      get(target, key) {
        if (typeof key === 'string') reads[label].add(key);
        return Reflect.get(target, key);
      },
    });
  };
  return { watch, read: (label: string) => [...(reads[label] ?? [])].sort() };
}

describe('get_venue_detail 的欄位＝場地頁讀的欄位', () => {
  const rec = recorder();
  const source = (where: string) => rec.watch(`source（${where}）`, { id: 'd', title: '來源' });
  const detail = mapVenueDetail(
    rec.watch('最外層', {
      venue: rec.watch('venue', { id: 'v', name: '測試市場' }),
      source: source('場地'),
      sessions: [rec.watch('sessions', { id: 's', recurrence: { kind: 'daily' }, source: source('時段') })],
      // 期間要讀得懂，不然整筆不用、後面的欄位就不會讀
      closures: [rec.watch('closures', { id: 'c', during: '[2027-02-05,2027-02-10)', source: source('休市') })],
      fee_plans: [rec.watch('fee_plans', { id: 'p', source: source('攤位費'), components: [rec.watch('components', { id: 'f' })] })],
      recruitments: [rec.watch('recruitments', { id: 'r', source: source('招商') })],
      goods: [rec.watch('goods', { code: 'food' })],
    }),
  );

  it('SQL 測試 43 的欄位表讀得到九段（改了寫法要讓這裡跟著看得懂，不能默默比對 0 段）', () => {
    expect(Object.keys(CONTRACT).sort()).toEqual(
      ['closures', 'components', 'fee_plans', 'goods', 'recruitments', 'sessions', 'source', 'venue', '最外層'].sort(),
    );
    for (const [label, keys] of Object.entries(CONTRACT)) {
      expect({ label, sorted: [...keys].sort() }).toEqual({ label, sorted: keys });
      expect({ label, repeated: keys.length - new Set(keys).size }).toEqual({ label, repeated: 0 });
    }
  });

  it('每一段都轉得出來（樣本真的走過每一段）', () => {
    expect(detail?.name).toBe('測試市場');
    expect(detail?.source?.id).toBe('d');
    expect(detail?.sessions).toHaveLength(1);
    expect(detail?.closures).toHaveLength(1);
    expect(detail?.feePlans[0].components).toHaveLength(1);
    expect(detail?.recruitments).toHaveLength(1);
    expect(detail?.goods).toHaveLength(1);
  });

  it.each(['最外層', 'venue', 'sessions', 'closures', 'fee_plans', 'components', 'recruitments', 'goods'])(
    '%s：App 讀的和函式給的一樣，不多也不少',
    (label) => {
      expect(rec.read(label)).toEqual(CONTRACT[label]);
    },
  );

  it.each(['場地', '時段', '休市', '攤位費', '招商'])('來源（%s）：標題、發布單位、網址、授權、擷取日期都讀', (where) => {
    expect(rec.read(`source（${where}）`)).toEqual(CONTRACT.source);
  });

  it('內部欄位不在裡面：建立者、刪除原因、建立時間、來源編號', () => {
    for (const [label, keys] of Object.entries(CONTRACT)) {
      const internal = keys.filter((k) => /created_|deleted_|updated_|_by$|source_id/.test(k));
      expect({ label, internal }).toEqual({ label, internal: [] });
    }
  });

  it('管理員「仍正確」要送回的版本號、場地頁的電話與「位置要確認」都有給', () => {
    for (const label of ['venue', 'sessions', 'fee_plans', 'recruitments']) expect(CONTRACT[label]).toContain('version');
    expect(CONTRACT.venue).toEqual(expect.arrayContaining(['contact_phone', 'needs_review', 'aliases', 'description']));
    expect(CONTRACT.recruitments).toEqual(expect.arrayContaining(['deadline_at', 'result_announce_at']));
    expect(CONTRACT.fee_plans).toEqual(expect.arrayContaining(['power_available', 'water_available', 'restrictions']));
  });
});
