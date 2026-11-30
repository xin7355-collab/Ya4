import { describe, expect, it } from '@jest/globals';

import {
  mapFeePlan,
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
