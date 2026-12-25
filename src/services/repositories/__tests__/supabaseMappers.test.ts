import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';

import { formatComponentAmount } from '@/lib/fee';
import {
  CLOSURE_COLUMNS,
  DATA_SOURCE_COLUMNS,
  FEE_PLAN_COLUMNS,
  RECRUITMENT_COLUMNS,
  SESSION_COLUMNS,
  VENUE_CARD_COLUMNS,
  VENUE_DETAIL_COLUMNS,
  mapClosure,
  mapFeeComponent,
  mapFeePlan,
  mapRecruitment,
  mapRecurrence,
  mapSession,
  mapVenueCard,
  mapVenueSearchRow,
  mapVersion,
  parseDateRange,
} from '@/services/repositories/supabaseMappers';

describe('supabaseMappers（DB snake_case → 領域 camelCase）', () => {
  it('daterange 文字', () => {
    expect(parseDateRange('[2026-01-01,)')).toEqual({ from: '2026-01-01', until: null });
    expect(parseDateRange('[2026-01-01,2026-07-01)')).toEqual({ from: '2026-01-01', until: '2026-07-01' });
    expect(parseDateRange('(,)')).toEqual({ from: null, until: null });
    expect(parseDateRange('empty')).toEqual({ from: null, until: null });
    expect(parseDateRange(null)).toEqual({ from: null, until: null });
  });

  it('recurrence jsonb', () => {
    expect(mapRecurrence({ kind: 'daily', except_byday: [1] })).toEqual({ kind: 'daily', exceptByday: [1] });
    expect(mapRecurrence({ kind: 'daily' })).toEqual({ kind: 'daily', exceptByday: [] });
    expect(mapRecurrence({ kind: 'weekly', byday: [6, 7] })).toEqual({ kind: 'weekly', byday: [6, 7] });
    expect(mapRecurrence({ kind: 'lunar_monthly', days: [1, 15] })).toEqual({ kind: 'lunar_monthly', days: [1, 15] });
    expect(mapRecurrence({ kind: 'irregular', note: '依公告' })).toEqual({ kind: 'irregular', note: '依公告' });
    expect(mapRecurrence({ kind: 'unknown' })).toEqual({ kind: 'unknown' });
  });

  it('recurrence 不認得的寫法（之後新增的種類、壞資料）當成「未提供」，不能寫成「不定期」（那是知道它不固定）', () => {
    for (const raw of [{ kind: 'solar_monthly', days: [3, 6, 9] }, {}, null, 'daily', []]) {
      expect({ raw, value: mapRecurrence(raw) }).toEqual({ raw, value: { kind: 'unknown' } });
    }
  });

  it('venue_sessions 列', () => {
    const s = mapSession({
      id: 'x',
      session_type: 'night_market',
      recurrence: { kind: 'weekly', byday: [3, 6] },
      opens_at: '17:30:00',
      closes_at: '00:30:00',
      closes_next_day: true,
      valid_during: '[2026-01-01,)',
      note: null,
      verification_level: 'staff_verified',
      verified_at: '2026-11-18T02:00:00+00:00',
    });
    expect(s).toMatchObject({ opensAt: '17:30', closesAt: '00:30', closesNextDay: true, validFrom: '2026-01-01', validUntil: null });
  });

  it('營業時段、招商連同來源一起讀（場地頁資料來源區，APP_SPEC §4.4）：來源的每個欄位都要', () => {
    const fields = DATA_SOURCE_COLUMNS.split(/[\s,]+/).filter(Boolean);
    expect(fields).toEqual(['id', 'kind', 'title', 'publisher', 'url', 'license', 'attribution_text', 'retrieved_at']);
    for (const cols of [SESSION_COLUMNS, RECRUITMENT_COLUMNS, FEE_PLAN_COLUMNS, CLOSURE_COLUMNS]) {
      expect(cols).toContain(`source:data_sources(${DATA_SOURCE_COLUMNS})`);
    }
    // 場地本身只讀 source_id，完整來源另外向 data_sources 讀（視圖的 source_title 等扁平欄位沒有發布單位與擷取日期）
    const detail = VENUE_DETAIL_COLUMNS.split(/[\s,]+/);
    expect(detail).toContain('source_id');
    expect(detail.filter((c) => c.startsWith('source_') && c !== 'source_id')).toEqual([]);
  });

  it('嵌入的來源轉成 DataSourceRef；沒有記錄來源（PostgREST 給 null）是 null', () => {
    const embedded = {
      id: 'src1',
      kind: 'phone_call',
      title: '電話詢問',
      publisher: '自治會',
      url: null,
      license: 'fact_only',
      attribution_text: null,
      retrieved_at: '2026-11-18T02:00:00+00:00',
    };
    const base = { id: 'x', session_type: 'night_market', recurrence: { kind: 'daily' } };
    expect(mapSession({ ...base, source: embedded }).source).toEqual({
      id: 'src1',
      kind: 'phone_call',
      title: '電話詢問',
      publisher: '自治會',
      url: null,
      license: 'fact_only',
      attributionText: null,
      retrievedAt: '2026-11-18T02:00:00+00:00',
    });
    expect(mapSession({ ...base, source: null }).source).toBeNull();
    const rec = { id: 'r', venue_id: 'v', status: 'open' };
    expect(mapRecruitment({ ...rec, source: embedded }).source?.publisher).toBe('自治會');
    expect(mapRecruitment({ ...rec, source: null }).source).toBeNull();
  });

  it('stall_fee_plans＋巢狀 components（numeric 可能是字串）', () => {
    const p = mapFeePlan({
      id: 'p',
      venue_id: 'v',
      plan_label: '一般攤位',
      location_tier: 'standard',
      goods_scope: 'any',
      stall_width_m: '2.5',
      stall_depth_m: '2.0',
      valid_during: '[2026-01-01,)',
      verification_level: 'official_confirmed',
      source: { id: 's', kind: 'organizer_notice', title: '公告', license: 'fact_only' },
      components: [{ id: 'c', component: 'commission', amount_min: null, amount_max: null, pct_min: '5.00', pct_max: '8.00', unit: 'per_month', refundable: false }],
    });
    expect(p.stallWidthM).toBe(2.5);
    expect(p.components[0].pctMin).toBe(5);
    expect(p.source?.kind).toBe('organizer_notice');
    // 舊資料或沒查這三欄：一律是「不知道」，不能變成 false（＝無電）
    expect(p.powerAvailable).toBeNull();
    expect(p.waterAvailable).toBeNull();
    expect(p.restrictions).toBeNull();
  });

  it('stall_fee_plans 的有電／有水／限制（null＝不知道，false＝沒有）', () => {
    const base = { id: 'p', venue_id: 'v', plan_label: '一般攤位', valid_during: '[2026-01-01,)', components: [] };
    expect(mapFeePlan({ ...base, power_available: true, water_available: false, restrictions: '不可用明火' })).toMatchObject({
      powerAvailable: true,
      waterAvailable: false,
      restrictions: '不可用明火',
    });
    expect(mapFeePlan({ ...base, power_available: null, water_available: null, restrictions: null })).toMatchObject({
      powerAvailable: null,
      waterAvailable: null,
      restrictions: null,
    });
    // 型別不對的值（理論上不會出現）不猜，當成不知道
    expect(mapFeePlan({ ...base, power_available: 'true', water_available: 0 })).toMatchObject({
      powerAvailable: null,
      waterAvailable: null,
    });
  });

  it('攤位費查詢欄位有三個新欄位（與 supabase/tests/42_column_privacy.sql 同步）', () => {
    for (const col of ['power_available', 'water_available', 'restrictions']) {
      expect(FEE_PLAN_COLUMNS.split(/[\s,()]+/)).toContain(col);
    }
  });

  it('v_venue_cards：缺 freshness 時前端計算', () => {
    const c = mapVenueCard({
      id: 'v',
      name: '測試',
      venue_kind: 'night_market',
      county_code: '66000',
      district_code: '66000050',
      lng: '120.68',
      lat: 24.16,
      session_types: ['night_market'],
      verification_level: 'staff_verified',
      verified_at: null,
    });
    expect(c.lng).toBe(120.68);
    expect(c.freshness).toBe('historical');
    expect(c.isDemo).toBe(false);
  });
});

describe('mapRecruitment：version 是管理員「更新這筆」的樂觀鎖', () => {
  const row = {
    id: 'r1',
    venue_id: 'v1',
    status: 'open',
    apply_window: '[2026-12-01,2026-12-31)',
    deadline_at: '2026-12-30T09:00:00+00:00',
    required_documents: ['身分證影本'],
    verification_level: 'staff_verified',
    verified_at: '2026-12-03T02:00:00+00:00',
  };

  it('查詢欄位有 version（與 supabase/tests/42_column_privacy.sql 的 App 欄位清單同步）', () => {
    expect(RECRUITMENT_COLUMNS.split(/[\s,()]+/)).toContain('version');
  });

  it('version 轉成數字（PostgREST 可能回字串）', () => {
    expect(mapRecruitment({ ...row, version: 3 }).version).toBe(3);
    expect(mapRecruitment({ ...row, version: '7' }).version).toBe(7);
  });

  it('沒有 version（舊版資料庫）當 1：送出時伺服器版本不同會回 PT409，不會蓋掉資料', () => {
    expect(mapRecruitment(row).version).toBe(1);
    expect(mapRecruitment({ ...row, version: null }).version).toBe(1);
  });

  it('報名期間（上界不含）照原樣轉成 applyFrom／applyUntil', () => {
    const r = mapRecruitment({ ...row, version: 1 });
    expect(r.applyFrom).toBe('2026-12-01');
    expect(r.applyUntil).toBe('2026-12-31');
    expect(r.requiredDocuments).toEqual(['身分證影本']);
  });
});

describe('版本號：時段、攤位費、場地也要帶（管理員「仍正確」的樂觀鎖）', () => {
  const cols = (s: string) => s.split(/[\s,()]+/);

  it('查詢欄位有 version（與 supabase/tests/42_column_privacy.sql 的 App 欄位清單同步）', () => {
    expect(cols(SESSION_COLUMNS)).toContain('version');
    expect(cols(VENUE_DETAIL_COLUMNS)).toContain('version');
    // 攤位費的 version 是方案本身的（不是巢狀的來源或費用項目）
    expect(cols(FEE_PLAN_COLUMNS.split('source:')[0])).toContain('version');
    // 卡片清單用不到版本號：不多拉欄位
    expect(cols(VENUE_CARD_COLUMNS)).not.toContain('version');
  });

  it('詳細頁帶 needs_review（管理頁的「位置要確認」）；卡片清單不帶', () => {
    expect(cols(VENUE_DETAIL_COLUMNS)).toContain('needs_review');
    expect(cols(VENUE_CARD_COLUMNS)).not.toContain('needs_review');
  });

  it('詳細頁帶 contact_phone（場地頁的「打電話」；與 42_column_privacy.sql 的 App 欄位清單同步）；卡片清單不帶', () => {
    expect(cols(VENUE_DETAIL_COLUMNS)).toContain('contact_phone');
    expect(cols(VENUE_CARD_COLUMNS)).not.toContain('contact_phone');
  });

  it('mapSession、mapFeePlan 轉成數字；沒有就當 1', () => {
    const s = { id: 's', session_type: 'night_market', recurrence: { kind: 'daily' }, valid_during: '[2026-01-01,)' };
    expect(mapSession({ ...s, version: 4 }).version).toBe(4);
    expect(mapSession(s).version).toBe(1);
    const p = { id: 'p', venue_id: 'v', plan_label: '一般攤位', valid_during: '[2026-01-01,)', components: [] };
    expect(mapFeePlan({ ...p, version: '9' }).version).toBe(9);
    expect(mapFeePlan(p).version).toBe(1);
  });

  it('mapVersion：不是正整數一律當 1（猜錯只會被伺服器擋下 PT409，不會寫壞資料）', () => {
    expect(mapVersion(5)).toBe(5);
    expect(mapVersion('12')).toBe(12);
    for (const bad of [null, undefined, '', 0, -1, 1.5, 'abc', Number.NaN, {}]) {
      expect(mapVersion(bad)).toBe(1);
    }
  });
});

describe('mapFeeComponent：amount_max／pct_max 為 null 表示固定值（ADV-04）', () => {
  // supabase/seed/03_demo_taichung.sql 東區市場的兩列（DB 契約：max 為 null ＝ 固定值 = min）
  const management = {
    id: 'de000004-0000-4000-a000-000000000002',
    component: 'management',
    amount_min: 600,
    amount_max: null,
    pct_min: null,
    pct_max: null,
    unit: 'per_month',
    refundable: false,
    note: null,
  };
  const deposit = { ...management, id: 'de000004-0000-4000-a000-000000000005', component: 'deposit', amount_min: 10000, unit: 'one_time', refundable: true };

  it('固定金額不顯示成「起」', () => {
    expect(formatComponentAmount(mapFeeComponent(management))).toBe('NT$600／月');
    expect(formatComponentAmount(mapFeeComponent(deposit))).toBe('NT$10,000（一次）');
    expect(mapFeeComponent(management)).toMatchObject({ amountMin: 600, amountMax: 600 });
  });

  it('百分比固定值同理；有上限的區間照原樣', () => {
    const pct = { ...management, component: 'commission', amount_min: null, amount_max: null, pct_min: 5, pct_max: null, unit: null };
    expect(mapFeeComponent(pct)).toMatchObject({ pctMin: 5, pctMax: 5, amountMin: null, amountMax: null });
    expect(formatComponentAmount(mapFeeComponent(pct))).toBe('營業額 5%');
    expect(mapFeeComponent({ ...management, amount_max: 900 })).toMatchObject({ amountMin: 600, amountMax: 900 });
  });
});

describe('mapVenueSearchRow（search_venues 的列；只回場地）', () => {
  it('欄位對應；DB rank 1–5 → 前端 0–4', () => {
    expect(
      mapVenueSearchRow({
        id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 2, is_demo: true, aliases: ['東市'],
      }),
    ).toEqual({
      kind: 'venue', id: 'v1', title: '東區市場', subtitle: '臺中市東區', lng: 120.69, lat: 24.13, rank: 1, isDemo: true, aliases: ['東市'],
    });
    expect(mapVenueSearchRow({ id: 'v', rank: 1 }).rank).toBe(0);
    expect(mapVenueSearchRow({ id: 'v', rank: 3 }).rank).toBe(2);
    // 拆解比對（俗稱）與「只是那裡的夜市／市場」（migration 20261211000004）
    expect(mapVenueSearchRow({ id: 'v', rank: 4 }).rank).toBe(3);
    expect(mapVenueSearchRow({ id: 'v', rank: 5 }).rank).toBe(4);
  });

  it('缺欄位不出錯：rank 缺漏或超出範圍當成最後一級、座標與副標為 null、名稱空字串、別名空陣列（資料庫還沒更新）', () => {
    expect(mapVenueSearchRow({ id: 'v' })).toEqual({
      kind: 'venue',
      id: 'v',
      title: '',
      subtitle: null,
      lng: null,
      lat: null,
      rank: 4,
      isDemo: false,
      aliases: [],
    });
    expect(mapVenueSearchRow({ id: 'v', rank: 9 }).rank).toBe(4);
    expect(mapVenueSearchRow({ id: 'v', rank: -4 }).rank).toBe(0);
  });

  it('is_demo 只有 true 才算示意（字串、1、null 都不算）', () => {
    for (const v of ['true', 1, null, undefined, false]) expect(mapVenueSearchRow({ id: 'v', is_demo: v }).isDemo).toBe(false);
  });
});

describe('mapClosure（venue_closures 的列 → 例外休市）', () => {
  const notice = {
    id: 'src-c',
    kind: 'organizer_notice',
    title: '春節休市公告',
    publisher: '市場管理委員會',
    url: 'https://example.com/c',
    license: 'fact_only',
    attribution_text: null,
    retrieved_at: '2026-11-25T01:00:00+00:00',
  };

  it('期間、原因、說明、嵌入的來源', () => {
    expect(
      mapClosure({ id: 'c1', during: '[2027-02-05,2027-02-10)', reason: 'lunar_new_year', note: '除夕到初四', source: notice }),
    ).toEqual({
      id: 'c1',
      from: '2027-02-05',
      until: '2027-02-10',
      reason: 'lunar_new_year',
      note: '除夕到初四',
      source: {
        id: 'src-c',
        kind: 'organizer_notice',
        title: '春節休市公告',
        publisher: '市場管理委員會',
        url: 'https://example.com/c',
        license: 'fact_only',
        attributionText: null,
        retrievedAt: '2026-11-25T01:00:00+00:00',
      },
    });
  });

  it('沒有結束日、沒有說明、沒有來源', () => {
    expect(mapClosure({ id: 'c2', during: '[2027-02-05,)', reason: 'renovation', note: null, source: null })).toEqual({
      id: 'c2',
      from: '2027-02-05',
      until: null,
      reason: 'renovation',
      note: null,
      source: null,
    });
  });

  it('五種原因照原樣；認不得的原因當「其他」（不丟掉這筆休市）', () => {
    for (const reason of ['lunar_new_year', 'typhoon', 'renovation', 'festival', 'other']) {
      expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason })?.reason).toBe(reason);
    }
    expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason: 'earthquake' })?.reason).toBe('other');
    expect(mapClosure({ id: 'c', during: '[2027-02-05,2027-02-06)', reason: null })?.reason).toBe('other');
  });

  it('讀不懂的期間回 null（整筆不用；當成「一直休市」的話場地頁每天都說今天休市）', () => {
    for (const during of ['empty', null, undefined, '', '[2027-02-10,2027-02-05)', 'garbage']) {
      expect(mapClosure({ id: 'c', during, reason: 'typhoon' })).toBeNull();
    }
  });

  it('只選公開的欄位（venue_closures 的欄位層級 grant）：不選 created_by，也不用 *', () => {
    const grants = readdirSync(join(__dirname, '../../../../supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => readFileSync(join(__dirname, '../../../../supabase/migrations', f), 'utf8'))
      .join('\n');
    const granted = /grant select \(([^)]*)\)\s*on public\.venue_closures to anon, authenticated/.exec(grants)?.[1];
    expect(granted).toBeDefined();
    const grantedCols = (granted ?? '').split(/[\s,]+/).filter(Boolean);
    const selected = CLOSURE_COLUMNS.split('source:')[0].split(/[\s,]+/).filter(Boolean);
    // 嵌入 data_sources 靠 source_id 這個外鍵：它也要開放
    expect(grantedCols).toContain('source_id');
    expect(selected).toEqual(['id', 'during', 'reason', 'note']);
    for (const col of selected) expect(grantedCols).toContain(col);
    expect(CLOSURE_COLUMNS).not.toContain('created_by');
    expect(CLOSURE_COLUMNS).not.toContain('*');
  });
});
