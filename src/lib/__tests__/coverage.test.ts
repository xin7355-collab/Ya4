import { describe, expect, it } from '@jest/globals';

import {
  cardCoverageNote,
  countyCoverage,
  districtCoverage,
  filterCoverageNote,
  homeCoverageNote,
  tileMaybeNote,
  tilesCoverageNote,
  unscheduledCount,
  type Coverage,
  type SessionCoverage,
} from '@/lib/coverage';
import type { CountyVenueCount, DistrictVenueCount } from '@/types/domain';

const county = (countyCode: string, venueCount: number, session?: number | null, fee?: number | null, goods?: number | null) =>
  ({ countyCode, venueCount, sessionVenueCount: session, feeVenueCount: fee, goodsVenueCount: goods }) as CountyVenueCount;
const district = (districtCode: string, total: number, sessionVenueCount?: number | null): DistrictVenueCount => ({
  districtCode,
  total,
  bySession: {},
  otherVenueCount: 0,
  sessionVenueCount,
});
const cov = (total: number, session: number | null = 0, fee: number | null = 0, goods: number | null = 0): Coverage => ({
  total,
  session,
  fee,
  goods,
});
const s = (total: number, session: number | null): SessionCoverage => ({ total, session });

/** 2026-12-25 正式資料的三個縣市 */
const REAL = [county('66000', 119, 54, 0, 0), county('63000', 118, 104, 15, 0), county('10007', 36, 3, 1, 0)];

describe('countyCoverage（幾個縣市合計）', () => {
  it('不指定縣市＝全部相加；指定時只算那幾個；沒有場地的縣市是 0 不是不知道', () => {
    expect(countyCoverage(REAL)).toEqual({ total: 273, session: 161, fee: 16, goods: 0 });
    expect(countyCoverage(REAL, ['10007', '63000'])).toEqual({ total: 154, session: 107, fee: 16, goods: 0 });
    expect(countyCoverage(REAL, ['09007'])).toEqual({ total: 0, session: 0, fee: 0, goods: 0 });
    expect(countyCoverage(REAL, [])).toEqual({ total: 0, session: 0, fee: 0, goods: 0 });
  });

  it('件數還沒取得＝null；手機裡的舊快取沒有這幾欄＝那幾項不知道，總數照算', () => {
    expect(countyCoverage(undefined)).toBeNull();
    expect(countyCoverage([{ countyCode: '66000', venueCount: 119 }])).toEqual({ total: 119, session: null, fee: null, goods: null });
  });

  it('有一個縣市不知道，合計就不知道；沒選到的縣市不影響', () => {
    const rows = [...REAL, county('10017', 24, null, 17, undefined)];
    expect(countyCoverage(rows)).toEqual({ total: 297, session: null, fee: 33, goods: null });
    expect(countyCoverage(rows, ['66000'])).toEqual({ total: 119, session: 54, fee: 0, goods: 0 });
  });
});

describe('districtCoverage／unscheduledCount（沒有營業時間資料的有幾個）', () => {
  it('各區相加；一個區都沒有＝0；有一區不知道就不知道', () => {
    expect(districtCoverage([district('A', 5, 2), district('B', 3, 3)])).toEqual({ total: 8, session: 5 });
    expect(districtCoverage([])).toEqual({ total: 0, session: 0 });
    expect(districtCoverage([district('A', 5, 2), district('B', 3)])).toEqual({ total: 8, session: null });
    expect(districtCoverage(undefined)).toBeNull();
  });

  it('總數減有時段的；不知道＝null（不能當成 0，也不能當成全部）', () => {
    expect(unscheduledCount(s(8, 5))).toBe(3);
    expect(unscheduledCount(s(8, 8))).toBe(0);
    expect(unscheduledCount(s(8, null))).toBeNull();
    expect(unscheduledCount(null)).toBeNull();
    // 兩個彙總讀取時間不同、數字對不上時不出現負數
    expect(unscheduledCount(s(3, 4))).toBe(0);
  });
});

describe('分類磚、摘要卡、首頁的說明', () => {
  it('一部分沒有：說另有幾個、沒有算進來', () => {
    expect(tilesCoverageNote(s(36, 3))).toBe('另有 33 個場地還沒有營業時間資料，沒有算在這四類裡。');
    expect(cardCoverageNote(s(36, 3))).toBe('另有 33 個場地還沒有營業時間資料');
    expect(homeCoverageNote(s(36, 3), 'map')).toBe('另有 33 個場地還沒有營業時間資料，沒有算進來。');
    expect(homeCoverageNote(s(36, 3), 'list')).toBe('另有 33 個場地還沒有營業時間資料，沒有列在這裡。');
  });

  it('全部都沒有：不能寫「另有」（四類都是 0，不是還有別的場地）', () => {
    expect(tilesCoverageNote(s(24, 0))).toBe('這 24 個場地都還沒有營業時間資料，所以四類都是 0。');
    expect(tilesCoverageNote(s(1, 0))).toBe('這個場地還沒有營業時間資料，所以四類都是 0。');
    expect(cardCoverageNote(s(24, 0))).toBe('24 個場地都還沒有營業時間資料');
  });

  it('每個都有、一個場地都沒有、不知道：都不寫', () => {
    for (const c of [s(12, 12), s(0, 0), s(12, null), null]) {
      expect(tilesCoverageNote(c)).toBeNull();
      expect(cardCoverageNote(c)).toBeNull();
      expect(homeCoverageNote(c, 'map')).toBeNull();
      expect(homeCoverageNote(c, 'list')).toBeNull();
    }
  });

  it('上千的數字加千分位', () => {
    expect(homeCoverageNote(s(3000, 1766), 'map')).toBe('另有 1,234 個場地還沒有營業時間資料，沒有算進來。');
    expect(tilesCoverageNote(s(1234, 0))).toBe('這 1,234 個場地都還沒有營業時間資料，所以四類都是 0。');
  });

  it('鄉鎮市區頁選了分類卻一筆都沒有：說可能就在還沒有營業時間資料的那幾個裡', () => {
    expect(tileMaybeNote(3)).toBe('可能就在還沒有營業時間資料的 3 個場地裡。');
  });
});

describe('filterCoverageNote（找攤位設了條件，沒有那種資料的場地不會出現）', () => {
  it('一部分沒有：說這個範圍有幾個沒有、不會出現', () => {
    expect(filterCoverageNote('fee', '臺北市', cov(118, 104, 15))).toBe(
      '臺北市有 103 個場地還沒有攤位費資料，不會出現。',
    );
    expect(filterCoverageNote('session', '全台', cov(1153, 502, 82))).toBe(
      '全台有 651 個場地還沒有營業時間資料，不會出現。',
    );
    expect(filterCoverageNote('goods', '全台', cov(1153, 502, 82, 7))).toBe(
      '全台有 1,146 個場地還沒有可擺類別資料，不會出現。',
    );
  });

  it('一個都沒有：說都還沒有、所以沒有結果', () => {
    expect(filterCoverageNote('fee', '臺中市', cov(119, 54, 0))).toBe(
      '臺中市 119 個場地都還沒有攤位費資料，所以沒有結果。',
    );
    expect(filterCoverageNote('session', '嘉義縣', cov(24, 0))).toBe(
      '嘉義縣 24 個場地都還沒有營業時間資料，所以沒有結果。',
    );
    expect(filterCoverageNote('goods', '全台', cov(1153, 502, 82, 0))).toBe(
      '全台 1,153 個場地都還沒有可擺類別資料，所以沒有結果。',
    );
  });

  it('縣市不到 10 個場地不寫數字（counts.ts 的規則）；剛好 10 個才寫', () => {
    expect(filterCoverageNote('fee', '連江縣', cov(2, 1, 0))).toBe('連江縣的場地都還沒有攤位費資料，所以沒有結果。');
    expect(filterCoverageNote('session', '連江縣', cov(9, 1, 0))).toBe('連江縣還沒有營業時間資料的場地不會出現。');
    expect(filterCoverageNote('session', '某縣', cov(10, 1, 0))).toBe('某縣有 9 個場地還沒有營業時間資料，不會出現。');
  });

  it('不知道件數（還沒取得、舊快取沒有這一欄、有距離條件）：只說一般的那一句，不說「都還沒有」', () => {
    const generic = '還沒有攤位費資料的場地不會出現。';
    expect(filterCoverageNote('fee', '臺中市', null)).toBe(generic);
    expect(filterCoverageNote('fee', '臺中市', cov(119, 54, null))).toBe(generic);
    expect(filterCoverageNote('session', '全台', cov(1153, null))).toBe('還沒有營業時間資料的場地不會出現。');
  });

  it('範圍裡沒有場地（空狀態會說資料建置中）、或每個都有：不寫', () => {
    expect(filterCoverageNote('fee', '某縣', cov(0))).toBeNull();
    expect(filterCoverageNote('fee', '某縣', cov(12, 12, 12))).toBeNull();
    expect(filterCoverageNote('session', '某縣', cov(3, 3))).toBeNull();
  });
});
