import { describe, expect, it } from '@jest/globals';

import { formatComponentAmount } from '@/lib/fee';
import {
  FEE_PLAN_COLUMNS,
  RECRUITMENT_COLUMNS,
  mapFeeComponent,
  mapFeePlan,
  mapRecruitment,
  mapRecurrence,
  mapSession,
  mapVenueCard,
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
