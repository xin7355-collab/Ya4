/**
 * 場地沒有電話時列出的機關（src/constants/localOffices.ts，由 src/lib/askFirst.ts 挑）。
 * 放在寫入包旁邊：同一個機關的電話，寫入包裡也有一份，兩邊要一樣——公所換了號碼、只改一邊的話，
 * 同一個鄉鎮的兩個場地頁會叫攤販打不同的電話（2026-12-25 才改正過 12 個寫錯的）。
 * 電話出處有沒有列在「關於」頁：bundle.test.ts。挑哪一個、怎麼說：src/lib/__tests__/askFirst.test.ts。
 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { COUNTY_CODES, loadCountyMap, taiwanMap } from '@/assets/maps';
import { ASK_FIRST_CHECKED_ON, CITY_MARKET_OFFICES, COUNTY_SWITCHBOARDS, TOWN_OFFICE_PHONES } from '@/constants/localOffices';
import { localOfficeFor } from '@/lib/askFirst';
import { parseContactPhone } from '@/lib/contactPhone';
import { isDateOnly } from '@/lib/datetime';

import { phoneFitsCounty, type WriteBundle } from '../bundle';

const ROOT = resolve(__dirname, '../../../..');
const DATA_DIR = join(ROOT, 'supabase/data');

/** 全國 368 個鄉鎮市區（地圖資產，由內政部的行政區界產生） */
const DISTRICTS = COUNTY_CODES.flatMap((countyCode) => {
  const map = loadCountyMap(countyCode);
  return (map?.districts ?? []).map((d) => ({ countyCode, countyName: map!.name, districtCode: d.code, districtName: d.name }));
});
const districtByCode = new Map(DISTRICTS.map((d) => [d.districtCode, d]));
const TOWN_ENTRIES = TOWN_OFFICE_PHONES.flatMap((g) => Object.entries(g.phones));

/** 寫入包照順序寫完之後，每個機關名下的場地各是哪幾支電話（後面的包可以改正前面寫錯的） */
function phonesByOrg(): Map<string, Set<string>> {
  const venues = new Map<string, { org: string; phone: string }>();
  for (const name of readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const b = JSON.parse(readFileSync(join(DATA_DIR, name), 'utf8')) as WriteBundle;
    for (const c of b.contacts ?? []) {
      if (c.contact_phone !== null) venues.set(`${c.district_code}|${c.name}`, { org: c.manager_org, phone: c.contact_phone });
    }
  }
  const out = new Map<string, Set<string>>();
  for (const { org, phone } of venues.values()) out.set(org, (out.get(org) ?? new Set()).add(phone));
  return out;
}

describe('沒有電話時可以先問的機關（localOffices.ts）', () => {
  it('全國 368 個鄉鎮市區都有地方可以問，只有電話對不起來的烈嶼、烏坵不列', () => {
    expect(DISTRICTS).toHaveLength(368);
    const none = DISTRICTS.filter((d) => localOfficeFor(d) === null).map((d) => d.countyName + d.districtName);
    expect(none.sort()).toEqual(['金門縣烈嶼鄉', '金門縣烏坵鄉']);
  });

  it('六都與三個市用全市同一個單位，其他縣才用鄉鎮市公所；公所代碼都是真的、一個公所只寫一次', () => {
    const cities: string[] = taiwanMap.counties.filter((c) => c.name.endsWith('市')).map((c) => c.code);
    expect(cities).toHaveLength(9);
    expect(Object.keys(CITY_MARKET_OFFICES).sort()).toEqual([...cities].sort());

    const codes = TOWN_ENTRIES.map(([code]) => code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.filter((code) => !districtByCode.has(code) || cities.includes(code.slice(0, 5)))).toEqual([]);
    // 縣政府總機只給公所查不到的鄉鎮市用：每一支都真的有鄉鎮市用得到，沒有多放
    const fallback = new Set<string>(DISTRICTS.filter((d) => !codes.includes(d.districtCode)).map((d) => d.countyCode));
    expect(Object.keys(COUNTY_SWITCHBOARDS).filter((code) => cities.includes(code) || !fallback.has(code))).toEqual([]);
  });

  it('檔案裡每支公所電話後面註記的鄉鎮市名和代碼對得上（代碼用眼睛看不出來，抄錯一列要擋得住）', () => {
    const text = readFileSync(join(ROOT, 'src/constants/localOffices.ts'), 'utf8');
    const lines = [...text.matchAll(/^ +'(\d{8})': '[^']+', \/\/ (\S+)$/gm)].map((m) => [m[1], m[2]]);
    expect(lines).toHaveLength(TOWN_ENTRIES.length);
    expect(lines).toEqual(TOWN_ENTRIES.map(([code]) => [code, districtByCode.get(code)?.districtName]));
  });

  it('電話是統一寫法的市話：不是手機、沒有分機、區碼和縣市對得上；不同公所不會是同一支', () => {
    const all = [
      ...Object.entries(CITY_MARKET_OFFICES).map(([code, o]) => [code, o.phone] as const),
      ...Object.entries(COUNTY_SWITCHBOARDS).map(([code, o]) => [code, o.phone] as const),
      ...TOWN_ENTRIES,
    ];
    for (const [code, phone] of all) {
      const r = parseContactPhone(phone);
      expect({ code, r: r.kind === 'ok' && { text: r.phone.text, ext: r.phone.ext, mobile: r.phone.mobile } }).toEqual({
        code,
        r: { text: phone, ext: null, mobile: false },
      });
      expect({ code, phone, fits: phoneFitsCounty(phone, code) }).toEqual({ code, phone, fits: true });
    }
    expect(new Set(all.map(([, phone]) => phone)).size).toBe(all.length);
    expect(isDateOnly(ASK_FIRST_CHECKED_ON)).toBe(true);
  });

  it('同一個機關在寫入包裡的電話（改正之後的）和這裡一樣', () => {
    const phones = phonesByOrg();
    let checked = 0;
    for (const [code, phone] of TOWN_ENTRIES) {
      const d = districtByCode.get(code)!;
      const org = `${d.countyName}${d.districtName}公所`;
      const written = phones.get(org);
      if (!written) continue;
      expect({ org, written: [...written] }).toEqual({ org, written: [phone] });
      checked += 1;
    }
    // 真的有比到：寫入包替九十幾個公所補過電話
    expect(checked).toBeGreaterThan(90);

    // 市的主管單位：臺北各市場的管理員室有自己的電話，所以只要求「有場地用這一支」
    for (const o of Object.values(CITY_MARKET_OFFICES)) expect([...(phones.get(o.name) ?? [])]).toContain(o.phone);
    // 縣政府各局處寫的總機和縣政府那支一樣
    for (const o of Object.values(COUNTY_SWITCHBOARDS)) {
      for (const [org, written] of phones) if (org.startsWith(o.name)) expect([org, ...written]).toEqual([org, o.phone]);
    }
  });
});
