import { describe, expect, it } from '@jest/globals';

import {
  cardCoverageNote,
  countyCoverage,
  districtCoverage,
  filterCoverageNote,
  homeCoverageNote,
  tileMaybeNote,
  tilesCoverageNote,
  untypedCount,
  type Coverage,
  type SessionCoverage,
} from '@/lib/coverage';
import type { CountyVenueCount, DistrictVenueCount } from '@/types/domain';

/** 件數的順序：場地、知道哪一類、攤位費、可擺類別、知道哪幾天 */
const county = (
  countyCode: string,
  venueCount: number,
  session?: number | null,
  fee?: number | null,
  goods?: number | null,
  day: number | null | undefined = session,
): CountyVenueCount => ({
  countyCode,
  venueCount,
  sessionVenueCount: session,
  feeVenueCount: fee,
  goodsVenueCount: goods,
  openDaysVenueCount: day,
});
const district = (districtCode: string, total: number, sessionVenueCount?: number | null): DistrictVenueCount => ({
  districtCode,
  total,
  bySession: {},
  otherVenueCount: 0,
  sessionVenueCount,
});
const cov = (
  total: number,
  session: number | null = 0,
  fee: number | null = 0,
  goods: number | null = 0,
  day: number | null = session,
): Coverage => ({ total, session, day, fee, goods });
const s = (total: number, session: number | null): SessionCoverage => ({ total, session });

/** 正式資料的三個縣市：2026-12-25 知道哪幾天的（最後一個數字），和照名冊補上「是哪一類」之後的 */
const REAL = [county('66000', 119, 103, 0, 0, 54), county('63000', 118, 113, 15, 0, 104), county('10007', 36, 35, 1, 0, 3)];

describe('countyCoverage（幾個縣市合計）', () => {
  it('不指定縣市＝全部相加；指定時只算那幾個；沒有場地的縣市是 0 不是不知道', () => {
    expect(countyCoverage(REAL)).toEqual({ total: 273, session: 251, day: 161, fee: 16, goods: 0 });
    expect(countyCoverage(REAL, ['10007', '63000'])).toEqual({ total: 154, session: 148, day: 107, fee: 16, goods: 0 });
    expect(countyCoverage(REAL, ['09007'])).toEqual({ total: 0, session: 0, day: 0, fee: 0, goods: 0 });
    expect(countyCoverage(REAL, [])).toEqual({ total: 0, session: 0, day: 0, fee: 0, goods: 0 });
  });

  it('件數還沒取得＝null；手機裡的舊快取沒有這幾欄＝那幾項不知道，總數照算', () => {
    expect(countyCoverage(undefined)).toBeNull();
    expect(countyCoverage([{ countyCode: '66000', venueCount: 119 }])).toEqual({
      total: 119,
      session: null,
      day: null,
      fee: null,
      goods: null,
    });
    // 前一版 App 存在手機裡的件數有「哪一類」、沒有「哪幾天」：只有星期不知道
    const older = { countyCode: '66000', venueCount: 119, sessionVenueCount: 54, feeVenueCount: 0, goodsVenueCount: 0 };
    expect(countyCoverage([older])).toEqual({ total: 119, session: 54, day: null, fee: 0, goods: 0 });
  });

  it('有一個縣市不知道，合計就不知道；沒選到的縣市不影響', () => {
    const rows = [...REAL, county('10017', 24, null, 17, undefined, 7)];
    expect(countyCoverage(rows)).toEqual({ total: 297, session: null, day: 168, fee: 33, goods: null });
    expect(countyCoverage(rows, ['66000'])).toEqual({ total: 119, session: 103, day: 54, fee: 0, goods: 0 });
  });
});

describe('districtCoverage／untypedCount（還不知道是哪一類市場的有幾個）', () => {
  it('各區相加；一個區都沒有＝0；有一區不知道就不知道', () => {
    expect(districtCoverage([district('A', 5, 2), district('B', 3, 3)])).toEqual({ total: 8, session: 5 });
    expect(districtCoverage([])).toEqual({ total: 0, session: 0 });
    expect(districtCoverage([district('A', 5, 2), district('B', 3)])).toEqual({ total: 8, session: null });
    expect(districtCoverage(undefined)).toBeNull();
  });

  it('總數減有時段的；不知道＝null（不能當成 0，也不能當成全部）', () => {
    expect(untypedCount(s(8, 5))).toBe(3);
    expect(untypedCount(s(8, 8))).toBe(0);
    expect(untypedCount(s(8, null))).toBeNull();
    expect(untypedCount(null)).toBeNull();
    // 兩個彙總讀取時間不同、數字對不上時不出現負數
    expect(untypedCount(s(3, 4))).toBe(0);
  });
});

describe('分類磚、摘要卡、首頁的說明', () => {
  it('一部分沒有：說另有幾個、沒有算進來', () => {
    expect(tilesCoverageNote(s(36, 3))).toBe('另有 33 個場地還不知道是哪一類，沒有算在這四類裡。');
    expect(cardCoverageNote(s(36, 3))).toBe('另有 33 個場地還不知道是哪一類');
    expect(homeCoverageNote(s(36, 3), 'map')).toBe('另有 33 個場地還不知道是哪一類，沒有算進來。');
    expect(homeCoverageNote(s(36, 3), 'list')).toBe('另有 33 個場地還不知道是哪一類，沒有列在這裡。');
  });

  it('全部都沒有：不能寫「另有」（四類都是 0，不是還有別的場地）', () => {
    expect(tilesCoverageNote(s(24, 0))).toBe('這 24 個場地都還不知道是哪一類，所以四類都是 0。');
    expect(tilesCoverageNote(s(1, 0))).toBe('這個場地還不知道是哪一類，所以四類都是 0。');
    expect(cardCoverageNote(s(24, 0))).toBe('24 個場地都還不知道是哪一類');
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
    expect(homeCoverageNote(s(3000, 1766), 'map')).toBe('另有 1,234 個場地還不知道是哪一類，沒有算進來。');
    expect(tilesCoverageNote(s(1234, 0))).toBe('這 1,234 個場地都還不知道是哪一類，所以四類都是 0。');
  });

  it('鄉鎮市區頁選了分類卻一筆都沒有：說可能就在還不知道是哪一類的那幾個裡', () => {
    expect(tileMaybeNote(3)).toBe('可能就在還不知道是哪一類的 3 個場地裡。');
  });
});

describe('filterCoverageNote（找攤位設了條件，沒有那種資料的場地不會出現）', () => {
  it('一部分沒有：說這個範圍有幾個沒有、不會出現', () => {
    expect(filterCoverageNote('fee', '臺北市', cov(118, 104, 15))).toBe(
      '臺北市有 103 個場地還沒有攤位費資料，不會出現。',
    );
    expect(filterCoverageNote('session', '全台', cov(1153, 948, 82, 0, 502))).toBe(
      '全台有 205 個場地還不知道是哪一類市場，不會出現。',
    );
    expect(filterCoverageNote('goods', '全台', cov(1153, 502, 82, 7))).toBe(
      '全台有 1,146 個場地還沒有可擺類別資料，不會出現。',
    );
  });

  it('時段看「是哪一類市場」、星期看「哪幾天營業」：只知道是早市的場地，選早市找得到、選星期找不到', () => {
    const c = cov(1153, 948, 82, 0, 502);
    expect(filterCoverageNote('day', '全台', c)).toBe('全台有 651 個場地還沒有營業日資料，不會出現。');
    expect(filterCoverageNote('day', '嘉義縣', cov(24, 21, 0, 0, 0))).toBe(
      '嘉義縣 24 個場地都還沒有營業日資料，所以沒有結果。',
    );
    expect(filterCoverageNote('session', '某縣', cov(12, 12, 0, 0, 5))).toBeNull();
    expect(filterCoverageNote('day', '某縣', cov(12, 12, 0, 0, 5))).toBe('某縣有 7 個場地還沒有營業日資料，不會出現。');
  });

  it('一個都沒有：說都還沒有、所以沒有結果', () => {
    expect(filterCoverageNote('fee', '臺中市', cov(119, 54, 0))).toBe(
      '臺中市 119 個場地都還沒有攤位費資料，所以沒有結果。',
    );
    expect(filterCoverageNote('session', '嘉義縣', cov(24, 0))).toBe(
      '嘉義縣 24 個場地都還不知道是哪一類市場，所以沒有結果。',
    );
    expect(filterCoverageNote('goods', '全台', cov(1153, 502, 82, 0))).toBe(
      '全台 1,153 個場地都還沒有可擺類別資料，所以沒有結果。',
    );
  });

  it('縣市不到 10 個場地不寫數字（counts.ts 的規則）；剛好 10 個才寫', () => {
    expect(filterCoverageNote('fee', '連江縣', cov(2, 1, 0))).toBe('連江縣的場地都還沒有攤位費資料，所以沒有結果。');
    expect(filterCoverageNote('session', '連江縣', cov(9, 1, 0))).toBe('連江縣還不知道是哪一類市場的場地不會出現。');
    expect(filterCoverageNote('session', '某縣', cov(10, 1, 0))).toBe('某縣有 9 個場地還不知道是哪一類市場，不會出現。');
  });

  it('不知道件數（還沒取得、舊快取沒有這一欄、有距離條件）：只說一般的那一句，不說「都還沒有」', () => {
    const generic = '還沒有攤位費資料的場地不會出現。';
    expect(filterCoverageNote('fee', '臺中市', null)).toBe(generic);
    expect(filterCoverageNote('fee', '臺中市', cov(119, 54, null))).toBe(generic);
    expect(filterCoverageNote('session', '全台', cov(1153, null))).toBe('還不知道是哪一類市場的場地不會出現。');
    expect(filterCoverageNote('day', '全台', cov(1153, 948, 82, 0, null))).toBe('還沒有營業日資料的場地不會出現。');
  });

  it('範圍裡沒有場地（空狀態會說資料建置中）、或每個都有：不寫', () => {
    expect(filterCoverageNote('fee', '某縣', cov(0))).toBeNull();
    expect(filterCoverageNote('fee', '某縣', cov(12, 12, 12))).toBeNull();
    expect(filterCoverageNote('session', '某縣', cov(3, 3))).toBeNull();
  });
});
