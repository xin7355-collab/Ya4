/**
 * 管理模式「管理的縣市」（#183）：選項、代碼檢查、新增場地地圖的範圍、場地不在管理的縣市時的提醒、記憶體裡的狀態，
 * 以及換縣市不會拿到別的縣市的快取（查詢鍵帶縣市）。
 *
 * 防的是：
 * - 選項漏了縣市、順序和地圖不同，或混進鄉鎮市區代碼（送到伺服器一定被擋，整個管理首頁變成錯誤）。
 * - 新增場地的地圖範圍沒框住縣市（打開看到的是海或別的縣市），或臺中市的範圍看不到以前預設的市區。
 * - 狀態收了不是 22 縣市的值；換縣市後查詢鍵一樣，畫面沿用上一個縣市的數字與清單。
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { TAIWAN_REGION } from '@/components/admin/LocationPicker.types';
import {
  ADMIN_COUNTY_OPTIONS,
  ADMIN_DEFAULT_COUNTY_CODE,
  adminCountyName,
  adminCountyRegion,
  createdVenueCountyLine,
  isAdminCountyCode,
} from '@/features/admin/adminCounty';
import {
  dashboardQueryKey,
  publishDraftsQueryKey,
  staleFactsQueryKey,
  venueListQueryKey,
} from '@/features/admin/useAdmin';
import { COUNTIES } from '@/features/map/adminAreas';
import type { MapRegion } from '@/lib/geo';
import { useAdminCountyStore } from '@/store/adminCounty';

// 查詢鍵的函式在 useAdmin 裡；這裡不連線
jest.mock('@/services/supabase/client', () => ({ isSupabaseConfigured: false, getSupabase: () => null }));

const contains = (r: MapRegion, lng: number, lat: number) =>
  Math.abs(lng - r.longitude) <= r.longitudeDelta / 2 && Math.abs(lat - r.latitude) <= r.latitudeDelta / 2;

afterEach(() => {
  useAdminCountyStore.setState({ countyCode: ADMIN_DEFAULT_COUNTY_CODE });
});

describe('選項與代碼', () => {
  it('全國 22 縣市、不重複，順序和地圖一樣（北到南、東部、離島）', () => {
    expect(ADMIN_COUNTY_OPTIONS).toHaveLength(22);
    expect(new Set(ADMIN_COUNTY_OPTIONS.map((o) => o.value)).size).toBe(22);
    expect(ADMIN_COUNTY_OPTIONS.map((o) => o.value)).toEqual(COUNTIES.map((c) => c.code));
    expect(ADMIN_COUNTY_OPTIONS[0]).toEqual({ value: '63000', label: '臺北市' });
    expect(ADMIN_COUNTY_OPTIONS[21]).toEqual({ value: '09007', label: '連江縣' });
    // 都是 5 碼縣市代碼（伺服器的 p_county_code 只收這種）
    for (const o of ADMIN_COUNTY_OPTIONS) expect(o.value).toMatch(/^\d{5}$/);
  });

  it('預設臺中市，在選項裡', () => {
    expect(ADMIN_DEFAULT_COUNTY_CODE).toBe('66000');
    expect(ADMIN_COUNTY_OPTIONS.find((o) => o.value === ADMIN_DEFAULT_COUNTY_CODE)?.label).toBe('臺中市');
  });

  it('只認 22 縣市的代碼：鄉鎮市區代碼、不存在的代碼、空白、數字都不算', () => {
    for (const o of ADMIN_COUNTY_OPTIONS) expect(isAdminCountyCode(o.value)).toBe(true);
    for (const bad of ['66000020', '99999', '6600', '', ' 66000', null, undefined, 66000]) {
      expect(isAdminCountyCode(bad)).toBe(false);
    }
  });

  it('縣市名稱；不認得的代碼原樣顯示（不是空白）', () => {
    expect(adminCountyName('67000')).toBe('臺南市');
    expect(adminCountyName('10020')).toBe('嘉義市');
    expect(adminCountyName('99999')).toBe('99999');
  });
});

describe('新增場地的地圖範圍', () => {
  it('每個縣市都框住整個縣市（地圖資產的範圍四個角）和縣市中心', () => {
    for (const c of COUNTIES) {
      const r = adminCountyRegion(c.code);
      expect(r).not.toBeNull();
      if (!r) continue;
      const [minLng, minLat, maxLng, maxLat] = c.bbox;
      expect(contains(r, minLng, minLat)).toBe(true);
      expect(contains(r, maxLng, maxLat)).toBe(true);
      expect(contains(r, c.centroid[0], c.centroid[1])).toBe(true);
      // 比全臺灣的範圍小（最長的臺東縣，南北約 2 度）：打開就看得出是哪個縣市
      expect(r.latitudeDelta).toBeLessThan(TAIWAN_REGION.latitudeDelta * 0.6);
      expect(r.longitudeDelta).toBeLessThan(TAIWAN_REGION.longitudeDelta * 0.6);
    }
  });

  it('臺中市的範圍看得到以前預設的市區中心（升級後臺中市的人不會覺得地圖跑掉）', () => {
    const r = adminCountyRegion('66000');
    expect(r && contains(r, 120.6736, 24.1477)).toBe(true);
  });

  it('不認得的代碼 → null（地圖改框住臺灣本島）', () => {
    expect(adminCountyRegion('99999')).toBeNull();
  });

  it('沒給範圍時的臺灣本島：框住本島每個縣市的中心（不含澎湖、金門、連江）', () => {
    const islands = new Set(['10016', '09020', '09007']);
    for (const c of COUNTIES.filter((x) => !islands.has(x.code))) {
      expect(contains(TAIWAN_REGION, c.centroid[0], c.centroid[1])).toBe(true);
    }
  });
});

describe('新增的場地不在管理的縣市', () => {
  it('在別的縣市 → 寫出要切到哪裡；在管理的縣市、沒判定到行政區、不認得的代碼 → 不說', () => {
    expect(createdVenueCountyLine('67000010', '66000')).toBe(
      '這個場地在臺南市：「管理的縣市」要選臺南市，場地清單才找得到它。',
    );
    expect(createdVenueCountyLine('66000020', '66000')).toBeNull();
    expect(createdVenueCountyLine(null, '66000')).toBeNull();
    expect(createdVenueCountyLine('99999001', '66000')).toBeNull();
  });
});

describe('記憶體裡的「管理的縣市」', () => {
  it('預設臺中市；換成 22 縣市之一就換，其他值不理會', () => {
    const s = useAdminCountyStore.getState();
    expect(s.countyCode).toBe('66000');
    s.setCountyCode('67000');
    expect(useAdminCountyStore.getState().countyCode).toBe('67000');
    for (const bad of ['66000020', '99999', '']) {
      useAdminCountyStore.getState().setCountyCode(bad);
      expect(useAdminCountyStore.getState().countyCode).toBe('67000');
    }
  });
});

describe('換縣市不沿用別的縣市的快取', () => {
  it('管理首頁數字、場地清單、一次發佈草稿、待更新清單的查詢鍵都帶縣市', () => {
    const list = { status: null, needs: null, query: '' };
    expect(dashboardQueryKey('66000')).not.toEqual(dashboardQueryKey('67000'));
    expect(venueListQueryKey({ ...list, countyCode: '66000' })).not.toEqual(
      venueListQueryKey({ ...list, countyCode: '67000' }),
    );
    expect(publishDraftsQueryKey('66000')).not.toEqual(publishDraftsQueryKey('67000'));
    expect(staleFactsQueryKey(null, '66000')).not.toEqual(staleFactsQueryKey(null, '67000'));
    expect(venueListQueryKey({ ...list, countyCode: '67000' })).toContain('67000');
  });
});
