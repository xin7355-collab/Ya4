/** 推送 App 之前的檢查（checkLiveApi.ts）：離線，用示意資料的 repository 當「正常的資料庫」，再讓其中幾項壞掉 */
import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { MockVenueRepository } from '@/services/repositories/mock';
import { SupabaseVenueRepository } from '@/services/repositories/supabase';
import { RepositoryError, type VenueRepository } from '@/services/repositories/types';

import { READ_LABELS, type ReadMethod, VARIANT_LABELS, checkLiveApi, failureAdvice } from '../checkLiveApi';

const ROOT = resolve(__dirname, '../../../..');
const NOW = new Date('2026-12-26T04:00:00Z');
const METHODS = Object.keys(READ_LABELS) as ReadMethod[];
/** 每一次檢查叫的方法：每種讀取各一次，首頁清單再用照縣市排的參數叫一次找攤位 */
const CALLS = [...METHODS, 'findVenues'].sort();
const ITEMS = METHODS.length + Object.keys(VARIANT_LABELS).length;
type Read = (...args: never[]) => Promise<unknown>;

/** 示意資料的 repository，記下每一次呼叫；broken 裡的方法改用指定的行為 */
function setup(broken: Partial<Record<ReadMethod, () => unknown>> = {}) {
  const mock = new MockVenueRepository({ latencyMs: 0 });
  const calls: { method: ReadMethod; args: unknown[] }[] = [];
  const waits: number[] = [];
  const repo = { mode: 'supabase' } as unknown as Record<string, unknown>;
  for (const method of METHODS) {
    repo[method] = async (...args: unknown[]) => {
      calls.push({ method, args });
      const instead = broken[method];
      return instead ? instead() : (mock[method] as unknown as Read).apply(mock, args as never[]);
    };
  }
  const run = () =>
    checkLiveApi(repo as unknown as VenueRepository, {
      now: NOW,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
  const argsOf = (method: ReadMethod) => calls.find((c) => c.method === method)?.args;
  return { mock, calls, waits, run, argsOf };
}

const fail = (error: unknown) => (): never => {
  throw error;
};

describe('checkLiveApi', () => {
  it('App 的每一種公開讀取都試過一次，都讀得到就通過', async () => {
    // 新增讀取方法時要補進檢查，不然新方法用到的函式忘了部署也不會知道
    const reads = Object.getOwnPropertyNames(SupabaseVenueRepository.prototype).filter((m) => m !== 'constructor' && m !== 'run');
    expect([...METHODS].sort()).toEqual(reads.sort());

    const t = setup();
    const report = await t.run();
    expect(t.calls.map((c) => c.method).sort()).toEqual(CALLS);
    expect(report).toEqual({
      ok: true,
      lines: t.calls.map((c) =>
        c.method === 'findVenues' && (c.args[0] as { byArea?: boolean }).byArea
          ? '✓ 首頁清單（findVenuesByArea）'
          : `✓ ${READ_LABELS[c.method]}（${c.method}）`,
      ),
      failed: [],
      unreachable: false,
    });
    expect(t.waits).toEqual([]);
  });

  it('用件數最多的縣市、區，和清單上真的有的場地往下試', async () => {
    const t = setup({ countsByCounty: () => [{ countyCode: '09007', venueCount: 1 }, { countyCode: '66000', venueCount: 13 }] });
    await t.run();
    expect(t.argsOf('countsByDistrict')).toEqual(['66000']);
    const districts = await t.mock.countsByDistrict('66000');
    const top = Math.max(...districts.map((d) => d.total));
    const [district] = t.argsOf('listByDistrict') as [string];
    expect(districts.find((d) => d.districtCode === district)?.total).toBe(top);
    const [first] = await t.mock.listByDistrict(district);
    expect(t.argsOf('getVenue')).toEqual([first?.id]);
    expect(t.argsOf('getVenueStallLists')).toEqual([first?.id]);
    expect(t.argsOf('venueStatuses')).toEqual([[first?.id]]);
    expect(t.argsOf('search')?.[0]).toBe(first?.name);
  });

  it.each([
    ['函式還沒部署', new RepositoryError('讀取場地失敗：Could not find the function public.get_venue_detail https://abcdefghijklmnopqrst.supabase.co', 404, 'PGRST202'), 'HTTP 404、PGRST202'],
    ['欄位還沒有', new RepositoryError('讀取場地失敗：column v.new_column does not exist', 400, '42703'), 'HTTP 400、42703'],
    ['沒有權限', new RepositoryError('讀取場地失敗：permission denied', 401, '42501'), 'HTTP 401、42501'],
    ['App 的轉換程式讀不懂', new TypeError("Cannot read properties of undefined（東門市場 02-0000-0000）"), 'App 讀不懂回應（TypeError）'],
  ])('%s：不重試、擋下，說得出是哪一頁，其他項目照樣試完', async (_name, error, reason) => {
    const t = setup({ getVenue: fail(error) });
    const report = await t.run();
    expect(report.ok).toBe(false);
    expect(report.failed).toEqual(['getVenue']);
    expect(report.lines).toContain(`✗ 場地頁（getVenue）：${reason}`);
    expect(report.lines.filter((l) => l.startsWith('✓'))).toHaveLength(ITEMS - 1);
    expect(t.waits).toEqual([]);
    const advice = failureAdvice(report);
    expect(advice.title).toBe('App 和正式資料庫對不上，這一版沒有推到 iPhone');
    expect(advice.body).toContain('讀不到：場地頁。');
    // 紀錄是公開的：錯誤訊息原文（可能有專案網址、場地內容）一個字都不能出現
    expect(JSON.stringify([report, advice])).not.toMatch(/supabase\.co|get_venue_detail|column|permission|東門市場|02-0000/);
  });

  it('暫時的錯誤照 App 的規則重試（1、2、4 秒），恢復了就算通過', async () => {
    const errors = [new RepositoryError('讀取失敗', 503, null), new RepositoryError('TypeError: Network request failed', 0, null)];
    const t = setup({
      countsByCounty: () => {
        const error = errors.shift();
        if (error) throw error;
        return [{ countyCode: '66000', venueCount: 13 }];
      },
    });
    const report = await t.run();
    expect(report.ok).toBe(true);
    expect(t.waits).toEqual([1000, 2000]);
  });

  it('第一項就一直連不上：停下來，不用每一項都等到逾時', async () => {
    const down = fail(new RepositoryError('FetchError: connect ETIMEDOUT abcdefghijklmnopqrst.supabase.co', 0, null));
    const t = setup(Object.fromEntries(METHODS.map((m): [ReadMethod, () => never] => [m, down])));
    const report = await t.run();
    expect(t.calls.map((c) => c.method)).toEqual(Array(4).fill('countsByCounty'));
    expect(t.waits).toEqual([1000, 2000, 4000]);
    expect(report).toEqual({
      ok: false,
      lines: ['✗ 首頁各縣市件數（countsByCounty）：連不上（逾時或連線中斷）', '其他項目沒有試：連不上資料庫'],
      failed: ['countsByCounty'],
      unreachable: true,
    });
    const advice = failureAdvice(report);
    expect(advice.title).toBe('連不上正式資料庫，這一版沒有推到 iPhone');
    expect(advice.body).toContain('被暫停就按 Restore');
    expect(JSON.stringify([report, advice])).not.toContain('supabase.co');
  });

  it.each([
    ['清單上有的場地打開是空的', 'getVenue', (): unknown => null, '清單上有的場地，打開是空的'],
    ['打開的是別的場地', 'getVenue', (): unknown => ({ id: '別的' }), '清單上有的場地，打開是空的'],
    ['收藏的狀態讀不到（這個方法不會丟錯）', 'venueStatuses', (): unknown => ({ checked: new Set(), statuses: new Map(), failed: 1 }), '讀不到'],
  ] as const)('%s：擋下', async (_name, method, value, reason) => {
    const t = setup({ [method]: value });
    const report = await t.run();
    expect(report.failed).toEqual([method]);
    expect(report.lines).toContain(`✗ ${READ_LABELS[method]}（${method}）：${reason}`);
  });

  it('一個公開的場地都沒有：擋下；其他項目改用固定的參數試，看得出函式在不在', async () => {
    const t = setup({ countsByCounty: () => [], countsByDistrict: () => [], listByDistrict: () => [], getVenue: () => null });
    const report = await t.run();
    expect(report.failed).toEqual(['countsByCounty']);
    expect(report.lines[0]).toBe('✗ 首頁各縣市件數（countsByCounty）：讀得到，但一個公開的場地都沒有');
    expect(t.calls.map((c) => c.method).sort()).toEqual(CALLS);
    expect(t.argsOf('getVenue')).toEqual(['00000000-0000-4000-8000-000000000000']);
  });

  it('首頁清單照縣市排的參數還沒部署：找攤位讀得到也照樣擋下，說得出是首頁清單', async () => {
    const t = setup();
    const { findVenues } = t.mock;
    t.mock.findVenues = (filters, page) => {
      if (filters?.byArea) throw new RepositoryError('找攤位失敗：Could not find the function', 404, 'PGRST202');
      return findVenues.call(t.mock, filters, page);
    };
    const report = await t.run();
    expect(report.failed).toEqual(['findVenuesByArea']);
    expect(report.lines).toContain('✓ 找攤位（findVenues）');
    expect(report.lines).toContain('✗ 首頁清單（findVenuesByArea）：HTTP 404、PGRST202');
    expect(failureAdvice(report).body).toContain('讀不到：首頁清單。');
  });

  it('參數送得到、結果卻沒有照縣市排：擋下（第一筆要在最前面那個有場地的縣市）', async () => {
    const rows = [
      { countyCode: '66000', venueCount: 13 },
      { countyCode: '63000', venueCount: 2 },
      { countyCode: '10017', venueCount: 0 },
    ];
    const first = (countyCode: string) =>
      setup({ countsByCounty: () => rows, findVenues: () => [{ countyCode }] }).run();
    expect((await first('66000')).lines).toContain('✗ 首頁清單（findVenuesByArea）：讀得到，但沒有照縣市排');
    expect((await first('63000')).ok).toBe(true);
  });
});

describe('App Preview 的推送流程', () => {
  const workflow = readFileSync(resolve(ROOT, '.github/workflows/app-preview.yml'), 'utf8');
  const steps = workflow.split(/\n(?= {6}- )/);
  const indexOf = (text: string) => steps.findIndex((s) => s.includes(`run: ${text}`));

  it('準備公開設定 → 推送前檢查 → 推送，而且正式資料版一定會檢查', () => {
    const check = indexOf('npm run -s app:check-api');
    expect(check).toBeGreaterThan(indexOf('bash scripts/app/public-env.sh'));
    expect(indexOf('bash scripts/app/public-env.sh')).toBeGreaterThan(0);
    expect(indexOf('bash scripts/app/eas-update.sh')).toBeGreaterThan(check);
    // 條件和「準備公開設定」一模一樣：有連正式資料庫的那一版才檢查，也一定檢查
    const condition = (i: number) => /\n\s+if: (.+)/.exec(steps[i] ?? '')?.[1];
    expect(condition(check)).toBe(condition(indexOf('bash scripts/app/public-env.sh')));
    // 檢查失敗不能被略過（略過就會照樣推送）
    expect(steps[check]).not.toMatch(/continue-on-error|\|\| true/);
  });

  it('npm run app:check-api 執行的就是這支檢查', () => {
    const scripts = (JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
    expect(scripts['app:check-api']).toBe('jest -c scripts/app/live-api/jest.config.js --ci');
    expect(readFileSync(resolve(ROOT, 'scripts/app/live-api/jest.config.js'), 'utf8')).toContain('live-api/check-live-api.run.ts');
  });
});
