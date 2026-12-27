/**
 * 場地詳情驗收（APP_SPEC §4.4「驗收」）。每一項在哪裡驗：
 * - 押金與抽成另列、不算進每營業日估算；估算一定附「怎麼算的」→ 本檔（jest：fee.test.ts、feeShared.test.ts）
 * - 跨午夜寫「翌日」、台灣時間 00:30 判斷營業中 → 本檔（手機設成別的時區也一樣）＋jest schedule.test.ts
 * - 農曆不判斷營業中 → 本檔；不定期 → jest schedule.test.ts（示意資料沒有不定期的場地）
 * - 招商截止後「已截止」＋說明、與清單卡片一致 → 本檔（含 App 放在背景跨過截止時刻）
 * - 攤位費與招商都有固定免責 → 本檔
 * - 合法性、可信度徽章是圖示＋文字＋顏色 → 本檔
 * - 非 https:// 的網址不當成連結 → 本檔（把手機裡的快取改成 http:// 等網址再打開）
 * - 「地點與聯絡」寫出管理或主辦單位（沒有電話也寫），標頭只寫縣市・區 → 本檔
 * - 地圖上的點是大概位置時寫攤位可能在周圍多遠；點準的、已歇業的不寫 → 本檔；幾公尺才寫、分享文字 → jest geo.test.ts、
 *   shareText.test.ts
 * - 正式資料常見、示意資料沒有的樣子（項目備註很長、沒有確認日期、沒有常見攤販種類、平日和假日分成兩個時段）→ 本檔
 * - 公有市場、合法夜市沒有在招攤時寫攤位怎麼申請 → 本檔（示意場地都在臺中市）；各縣市寫什麼、攤販集中區 → jest
 *   stallApplication.test.ts（lib 與 constants 各一份）；按鈕不算 outbound_click → analytics.spec.ts
 * - 沒有電話時列出可以先問的機關（示意資料不列）→ 本檔；挑哪一個機關 → jest askFirst.test.ts、localOffices.test.ts；
 *   點了不算 outbound_click → analytics.spec.ts
 * - 飛航模式下打開看過的場地 → 本檔（重新開 App）；App 開著時斷網 → offline.spec.ts
 * - outbound_click → analytics.spec.ts；底部行動列 → venue-action-bar.spec.ts；租金無法換算 → fee.spec.ts；
 *   示意標籤 → demo-banner.spec.ts
 *
 * 時間用 Playwright 的假時鐘（台灣時間 UTC+8）：2026-12-02 週三、12-03 週四、12-04 週五、12-05 週六、12-06 週日。
 */
import type { Locator } from '@playwright/test';

import type { StallFeeComponent, StallFeePlan, VenueSession } from '../src/types/domain';
import { expect, test } from './fixtures';
import { TENDER_NOTE } from './pages/VenuePage';
import { setVisibility, startAppOfflineOnNextLoad } from './support/appLifecycle';
import {
  DAJIA_TEMPLE,
  DALI_NIGHT,
  EAST_FARMERS,
  EAST_MARKET,
  FENGYUAN_DISTRICT,
  NANTUN_EVENING,
  NORTH_NIGHT,
  QINGSHUI_CLOSED,
  TAICHUNG_STALL_GUIDE,
  TAICHUNG_ZONE_GUIDE,
  TAIPING_MORNING,
  WUQI_CLOSED_BY_NEWS,
  WURI_PAUSED,
  XITUN_FAIR,
} from './support/demo';
import { findHorizontalOverflow } from './support/layout';
import {
  patchCachedVenueOnNextLoad,
  readQueryCache,
  rewriteQueryCache,
  treatCacheAsRealDataOnNextLoad,
} from './support/storage';

/** 徽章長什麼樣：裡面有幾個圖示、文字、代表色（實心徽章看底色，外框徽章看框線顏色） */
async function badgeLook(badge: Locator) {
  await expect(badge).toBeVisible();
  return badge.evaluate((el) => {
    const style = getComputedStyle(el);
    const bg = style.backgroundColor;
    const transparent = bg === 'transparent' || /^rgba\(.*,\s*0\)$/.test(bg);
    return {
      icons: el.querySelectorAll('svg').length,
      text: (el.textContent ?? '').trim(),
      color: transparent ? style.borderTopColor : bg,
    };
  });
}

/** a 整個在 b 的上方 */
async function expectAbove(a: Locator, b: Locator) {
  const boxA = await a.boundingBox();
  const boxB = await b.boundingBox();
  expect(boxA, '上面那個沒有畫出來').not.toBeNull();
  expect(boxB, '下面那個沒有畫出來').not.toBeNull();
  expect(boxA!.y + boxA!.height).toBeLessThanOrEqual(boxB!.y + 1);
}

test.describe('攤位費', () => {
  test('押金自己一組、標「可退還」，不算進每營業日估算；估算下面一定有「怎麼算的」', async ({ venue }) => {
    await venue.goto(DALI_NIGHT.id);
    await venue.expectFeeModuleWithEstimate();

    const deposits = venue.feeGroup('押金／保證金（另列）');
    await expect(deposits.getByText('押金／保證金', { exact: true })).toBeVisible();
    await expect(deposits.getByText('可退還', { exact: true })).toBeVisible();
    await expect(deposits.getByText('NT$5,000（一次）', { exact: true })).toBeVisible();
    await expect(deposits.getByText('NT$700–900／日', { exact: true })).toHaveCount(0);
    await expect(venue.feeGroup('定期費用').getByText('NT$700–900／日', { exact: true })).toBeVisible();

    // 押金算進去會變成好幾千；估算只算日租
    await expect(venue.feeSection.getByText(DALI_NIGHT.estimate, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('估算含租金與管理、清潔等定期費用。', { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('押金／保證金另列，未列入每日成本。', { exact: true })).toBeVisible();
  });

  test('抽成另列「營業額 5–8%」、報名費列在一次性費用，兩者都不算進估算', async ({ venue }) => {
    await venue.goto(XITUN_FAIR.id);
    await venue.expectFeeModuleWithEstimate();

    const commissions = venue.feeGroup('抽成（另列）');
    await expect(commissions.getByText('營業額抽成', { exact: true })).toBeVisible();
    await expect(commissions.getByText('營業額 5–8%', { exact: true })).toBeVisible();
    await expect(commissions.getByText('依當日營業額', { exact: true })).toBeVisible();
    await expect(venue.feeGroup('一次性費用').getByText('NT$200（一次）', { exact: true })).toBeVisible();
    await expect(venue.feeGroup('定期費用').getByText('NT$600／日', { exact: true })).toBeVisible();

    // 只有日租 600；報名費或抽成算進去就不會是 600
    await expect(venue.feeSection.getByText(XITUN_FAIR.estimate, { exact: true })).toBeVisible();
    await expect(venue.feeSection.getByText('營業額抽成依實際營收計算，未列入估算。', { exact: true })).toBeVisible();
    // 沒有押金就沒有押金那一組
    await expect(venue.feeSection.getByText('押金／保證金（另列）', { exact: true })).toHaveCount(0);
  });
});

test.describe('正式資料常見、示意資料沒有的樣子', () => {
  /** 照正式資料（北斗、關廟公有市場的空攤表）的長度寫的項目備註 */
  const RENT_NOTE = '15 個空攤位：96 號 1,252 元、7 個 1,258 元、4 個 1,409 元、90 和 100 號 2,378 元、103 號 2,504 元';
  const DEPOSIT_NOTE = '簽約時繳，2 個月的使用費（照表上的租金算）；退租時沒有欠費、攤位沒有損壞才退還';
  const RENT: StallFeeComponent = {
    id: 'c1',
    component: 'rent',
    amountMin: 1252,
    amountMax: 2504,
    pctMin: null,
    pctMax: null,
    unit: 'per_month',
    refundable: false,
    note: RENT_NOTE,
  };
  const PLAN: StallFeePlan = {
    id: 'p1',
    venueId: DALI_NIGHT.id,
    planLabel: '攤位',
    locationTier: 'general',
    goodsScope: 'any',
    stallWidthM: null,
    stallDepthM: null,
    sizeNote: null,
    validFrom: null,
    validUntil: null,
    observedAt: null,
    verifiedAt: null,
    verificationLevel: 'unverified',
    source: null,
    note: null,
    powerAvailable: null,
    waterAvailable: null,
    restrictions: null,
    version: 1,
    components: [
      RENT,
      { ...RENT, id: 'c2', component: 'deposit', amountMin: 2200, amountMax: 3400, unit: 'one_time', refundable: true, note: DEPOSIT_NOTE },
    ],
  };

  test('項目備註用整行寬寫在金額下面；金額一行放不下時整段換行、不從中間斷開；沒有的資料寫「尚未確認」或不列', async ({
    page,
    venue,
  }) => {
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.sectionHeading('常見攤販種類')).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain(`"${DALI_NIGHT.id}"`);
    await patchCachedVenueOnNextLoad(page, DALI_NIGHT.id, { goods: [], verifiedAt: null, feePlans: [PLAN] });
    await startAppOfflineOnNextLoad(page);
    await page.reload();

    for (const [group, amountText, noteText] of [
      ['定期費用', 'NT$1,252–2,504／月', RENT_NOTE],
      ['押金／保證金（另列）', 'NT$2,200–3,400（一次）', `可退還・${DEPOSIT_NOTE}`],
    ] as const) {
      await test.step(group, async () => {
        const rows = venue.feeGroup(group);
        const amount = await rows.getByText(amountText, { exact: true }).boundingBox();
        const note = await rows.getByText(noteText, { exact: true }).boundingBox();
        const box = await rows.boundingBox();
        // 內文一行高 24pt；從中間斷成兩行會是 48（以前寫成「NT$2,200–3,400（一」「次）」）
        expect(amount!.height, '金額只有一行').toBeLessThan(30);
        expect(note!.y, '備註在金額下面').toBeGreaterThanOrEqual(amount!.y + amount!.height - 1);
        // 以前備註和金額並排，只分到四成多的寬度
        expect(note!.width, '備註用整行寬').toBeGreaterThan(box!.width * 0.9);
      });
    }
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await expect(page.getByText('場地基本資料確認日期：尚未確認', { exact: true })).toBeVisible();
    // 沒有資料的「常見攤販種類」整張卡片不出現；營業時段、攤位費、招商沒有資料也要留著（讓人知道可以回報）
    await expect(venue.sectionHeading('常見攤販種類')).toHaveCount(0);
    for (const title of ['營業時段', '攤位費', '招商']) await expect(venue.sectionHeading(title)).toBeVisible();
  });

  test('平日、假日分成兩個時段（資料庫照開始時間給，假日在前）：平日排前面；備註一樣時只在最後寫一次', async ({ page, venue }) => {
    /** 照正式資料（梧棲漁港魚貨直銷中心）的長度寫的備註 */
    const NOTE = '觀光旅遊局的資料寫的是整個觀光漁港（同一個門牌）的時間、全年無休；各攤可能不同，去之前請先向管理單位確認。';
    const WEEKEND: VenueSession = {
      id: 's1',
      sessionType: 'daytime_market',
      recurrence: { kind: 'weekly', byday: [6, 7] },
      opensAt: '09:00',
      closesAt: '20:00',
      closesNextDay: false,
      validFrom: null,
      validUntil: null,
      note: NOTE,
      verificationLevel: 'unverified',
      verifiedAt: null,
      version: 1,
    };
    const WEEKDAYS: VenueSession = {
      ...WEEKEND,
      id: 's2',
      recurrence: { kind: 'weekly', byday: [1, 2, 3, 4, 5] },
      opensAt: '10:00',
      closesAt: '19:00',
    };
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain(`"${DALI_NIGHT.id}"`);
    await patchCachedVenueOnNextLoad(page, DALI_NIGHT.id, { sessions: [WEEKEND, WEEKDAYS] });
    await startAppOfflineOnNextLoad(page);
    await page.reload();

    const weekdays = page.getByText('週一至週五　10:00–19:00', { exact: true });
    const weekend = page.getByText('每週六、日　09:00–20:00', { exact: true });
    const shared = page.getByText(`說明（以上 2 個時段都適用）：${NOTE}`, { exact: true });
    await expect(shared).toBeVisible();
    await expectAbove(weekdays, weekend);
    await expectAbove(weekend, shared);
    // 兩個時段下面不再各寫一次
    await expect(page.getByText(NOTE)).toHaveCount(1);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });
});

test.describe('營業時段（手機設成美國時區也用台灣時間判斷）', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('跨午夜寫「翌日」：週四 00:20 還是週三那一場、00:30 收攤；週五凌晨不算（週四沒開）；週六 17:30 開市', async ({
    page,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-03T00:20:00+08:00') });
    await venue.goto(DALI_NIGHT.id);
    await expect(venue.heading(DALI_NIGHT.name)).toBeVisible();
    await page.clock.pauseAt(new Date('2026-12-03T00:29:30+08:00'));

    await expect(page.getByText(DALI_NIGHT.scheduleText, { exact: true })).toBeVisible();
    // 營業中時標題列與營業時段列各一個；不營業時標題列不放，只有時段列說「非營業時間」
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);

    await page.clock.runFor('01:00'); // 週四 00:30:30
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    await page.clock.pauseAt(new Date('2026-12-04T00:20:00+08:00')); // 週五凌晨：前一天週四沒開
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);

    await page.clock.pauseAt(new Date('2026-12-05T17:29:30+08:00')); // 週六開市前
    await expect(venue.openStatusBadges).toHaveText(['非營業時間']);
    await page.clock.runFor('01:00'); // 17:30:30
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);

    await page.clock.pauseAt(new Date('2026-12-06T00:29:00+08:00')); // 週日凌晨：週六那一場還沒收
    await expect(venue.openStatusBadges).toHaveText(['營業中', '營業中']);
  });

  test('農曆的時段不判斷營業中（P1 沒有農曆對照表），改提醒以主辦單位公告為準', async ({ page, venue }) => {
    // 早上 10:00：只看時間（08:00–17:00）會被當成營業中
    await page.clock.install({ time: new Date('2026-12-04T10:00:00+08:00') });
    await venue.goto(DAJIA_TEMPLE.id);
    await expect(page.getByText(DAJIA_TEMPLE.scheduleText, { exact: true })).toBeVisible();
    await expect(page.getByText('農曆日期請以主辦單位公告為準。', { exact: true })).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
  });

  test('只知道是早市（名冊沒寫哪幾天、幾點）：寫還沒有資料和類型從哪裡來，不標營業中也不標非營業時間', async ({ page, venue }) => {
    await page.clock.install({ time: new Date('2026-12-04T07:00:00+08:00') });
    await venue.goto(TAIPING_MORNING.id);
    await expect(venue.heading(TAIPING_MORNING.name)).toBeVisible();
    await expect(page.getByText(TAIPING_MORNING.scheduleText, { exact: true })).toBeVisible();
    await expect(page.getByText(TAIPING_MORNING.sessionNote, { exact: true })).toBeVisible();
    await expect(venue.openStatusBadges).toHaveCount(0);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });
});

test.describe('招商截止：場地頁與清單卡片同一個狀態', () => {
  test('公開標租：截止時間下面提醒領文件可能更早截止；過了截止時間就不說', async ({ page, venue }) => {
    // 東區公有零售市場：標租，2026-12-31 12:00 截止
    await page.clock.setFixedTime(new Date('2026-12-31T11:59:00+08:00'));
    await venue.goto(EAST_MARKET.id);
    const note = page.getByText(TENDER_NOTE, { exact: true });
    await expect(note).toBeVisible();
    const deadline = await page.getByText('截止時間', { exact: true }).boundingBox();
    const box = await note.boundingBox();
    expect(box!.y, '在截止時間下面').toBeGreaterThan(deadline!.y);
    expect(box!.y - deadline!.y, '緊接在下面').toBeLessThan(60);
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.reload();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('截止前：卡片與場地頁都是「招商中」，截止時間寫還剩幾天', async ({ page, district, venue }) => {
    await page.clock.install({ time: XITUN_FAIR.beforeDeadline });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，/);

    await card.tap();
    await expect(venue.recruitmentStatus('招商中')).toBeVisible();
    await expect(page.getByText(XITUN_FAIR.deadlineBefore, { exact: true })).toBeVisible();
    await expect(page.getByText(TENDER_NOTE, { exact: true }), '抽籤的不用領招標文件').toHaveCount(0);
    await expect(venue.recruitmentStatus('已截止')).toHaveCount(0);
    await expect(venue.autoClosedNote).toHaveCount(0);
    await expect(venue.applyButton).toBeVisible();
    await expect(venue.recruitmentInfoButton).toHaveCount(0);
  });

  test('截止後：卡片與場地頁都是「已截止」，場地頁加說明，不再出現「招商中」', async ({ page, district, venue }) => {
    await page.clock.install({ time: XITUN_FAIR.afterDeadline });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，已截止，/);
    await expect(card).not.toHaveAccessibleName(/招商中/);

    await card.tap();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(venue.autoClosedNote).toBeVisible();
    await expect(page.getByText(XITUN_FAIR.deadlineAfter, { exact: true })).toBeVisible();
    await expect(venue.recruitmentStatus('招商中')).toHaveCount(0);
    // 按鈕還在（看得到當初的公告），但不能再寫「前往報名頁面」：點進去沒有地方報名
    await expect(venue.recruitmentInfoButton).toBeVisible();
    await expect(venue.applyButton).toHaveCount(0);
  });

  test('清單開著、App 放到背景跨過截止時刻：回到前景後卡片也換成「已截止」，和場地頁一樣', async ({
    page,
    district,
    venue,
  }) => {
    await page.clock.install({ time: new Date('2026-12-10T16:30:00+08:00') });
    await district.goto(XITUN_FAIR.district.code);
    const card = district.venueCard(XITUN_FAIR.name);
    await expect(card).toHaveAccessibleName(/，招商中，/);
    await page.clock.pauseAt(new Date('2026-12-10T16:31:00+08:00'));

    await setVisibility(page, 'hidden');
    // 在背景放了一個半小時（iOS 會暫停背景 App 的計時器：系統時間往前跳，計時器沒有跑）
    await page.clock.setSystemTime(new Date('2026-12-10T18:00:00+08:00'));
    await setVisibility(page, 'visible');
    // 讓時間照常走，重新讀取（示意資料也模擬網路延遲）才跑得完
    await page.clock.resume();

    await expect(card).toHaveAccessibleName(/，已截止，/);
    await card.tap();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(venue.autoClosedNote).toBeVisible();
  });
});

test.describe('公有市場、合法夜市的攤位怎麼申請', () => {
  test('沒有在招攤的公有市場：先寫空攤公告與申請資格，按一下才列步驟、再按收起來；排在免責上面', async ({ page, venue }) => {
    const { agency, announce, who, how, link } = TAICHUNG_STALL_GUIDE;
    await venue.goto(TAIPING_MORNING.id);
    await expect(venue.stallGuideHeading).toHaveText('公有市場的攤位怎麼申請');
    await expect(page.getByText(who, { exact: true })).toBeVisible();
    await expect(page.getByText(announce, { exact: true })).toBeVisible();
    await expect(page.getByText(how, { exact: true })).toHaveCount(0);
    await expectAbove(page.getByText('尚無招商資訊。', { exact: true }), venue.stallGuideHeading);

    await expect(venue.stallGuideToggle).toHaveAttribute('aria-expanded', 'false');
    await venue.stallGuideToggle.tap();
    await expect(venue.stallGuideToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText(how, { exact: true })).toBeVisible();
    // 展開的內容在按鈕上面，寫依據與哪一天查的那一行在最後、免責之前
    const basis = page.getByText(new RegExp(`^依據：${agency}的網站、零售市場管理條例（\\d{4}/\\d{2}/\\d{2} 查）。`));
    await expectAbove(page.getByText(how, { exact: true }), venue.stallGuideToggle);
    await expectAbove(venue.stallGuideToggle, page.getByRole('button', { name: link.label, exact: true }));
    await expectAbove(page.getByRole('button', { name: link.label, exact: true }), basis);
    await expectAbove(basis, venue.disclaimers.nth(1));
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);

    await venue.stallGuideToggle.tap();
    await expect(venue.stallGuideToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText(how, { exact: true })).toHaveCount(0);
  });

  test('正在招攤的公有市場不列（那一筆自己寫了怎麼報名）；過了截止時間就列', async ({ page, venue }) => {
    // 東區公有零售市場的招商 2026-12-31 12:00 截止
    await page.clock.setFixedTime(new Date('2026-12-31T11:59:00+08:00'));
    await venue.goto(EAST_MARKET.id);
    await expect(venue.recruitmentStatus('招商中')).toBeVisible();
    await expect(venue.stallGuideHeading).toHaveCount(0);

    await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+08:00'));
    await page.reload();
    await expect(venue.recruitmentStatus('已截止')).toBeVisible();
    await expect(venue.stallGuideHeading).toBeVisible();
  });

  test('合法夜市：先問誰（寫出管理單位）、誰可以擺、費用一打開就列完，沒有「看申請步驟」；依據寫明照新聞稿', async ({
    page,
    venue,
  }) => {
    await venue.goto(NORTH_NIGHT.id);
    await expect(venue.stallGuideHeading).toHaveText('夜市的攤位怎麼申請');
    await expectAbove(venue.recruitmentStatus('已額滿'), venue.stallGuideHeading);
    const lines = TAICHUNG_ZONE_GUIDE.lines(NORTH_NIGHT.managerOrg);
    expect(lines[0].text).toContain(`先問${NORTH_NIGHT.managerOrg}有沒有空位`);
    for (const line of lines) {
      await expect(page.getByText(line.text, { exact: true }), line.label).toBeVisible();
    }
    await expect(venue.stallGuideToggle).toHaveCount(0);

    const button = page.getByRole('button', { name: '看市府的說明', exact: true });
    const basis = page.getByText(/^依據：臺中市攤販集中區設置管理自治條例（照市府新聞稿寫的重點）（\d{4}\/\d{2}\/\d{2} 查）。/);
    await expectAbove(page.getByText(lines[lines.length - 1].text, { exact: true }), button);
    await expectAbove(button, basis);
    await expectAbove(basis, venue.disclaimers.nth(1));
    expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
  });

  test('活動場地、合法性未查證、暫停營業、已歇業的都不列', async ({ venue }) => {
    for (const v of [XITUN_FAIR, NANTUN_EVENING, WURI_PAUSED, QINGSHUI_CLOSED]) {
      await venue.goto(v.id);
      await expect(venue.heading(v.name)).toBeVisible();
      await expect(venue.sectionHeading('招商')).toBeVisible();
      await expect(venue.stallGuideHeading, v.name).toHaveCount(0);
    }
  });
});

test.describe('免責文字', () => {
  test('攤位費與招商兩個區塊都有整段免責（含「請勿先匯款」）；沒有招商資料時也有', async ({ venue }) => {
    for (const v of [XITUN_FAIR, TAIPING_MORNING]) {
      await venue.goto(v.id);
      await expect(venue.heading(v.name)).toBeVisible();
      await expect(venue.disclaimers).toHaveCount(2);
      // 一段在「攤位費」與「招商」之間，一段在「招商」與「常見攤販種類」之間
      await expectAbove(venue.sectionHeading('攤位費'), venue.disclaimers.nth(0));
      await expectAbove(venue.disclaimers.nth(0), venue.sectionHeading('招商'));
      await expectAbove(venue.sectionHeading('招商'), venue.disclaimers.nth(1));
      await expectAbove(venue.disclaimers.nth(1), venue.sectionHeading('常見攤販種類'));
    }
    await expect(venue.page.getByText('尚無招商資訊。', { exact: true })).toBeVisible();
  });
});

test.describe('徽章', () => {
  test('合法性、可信度徽章都有圖示＋文字＋顏色，不同類別顏色不同（顏色有意義，不只是裝飾）', async ({
    page,
    venue,
  }) => {
    // 豐原廟東商圈 2024-05-01 確認：到 2026-12-04 是 947 天（730–1094 天＝可能過時）
    await page.clock.install({ time: new Date('2026-12-04T12:00:00+08:00') });

    await venue.goto(XITUN_FAIR.id);
    const legalVerified = await badgeLook(venue.legalBadge);
    const official = await badgeLook(venue.venueCredibility);
    expect(legalVerified).toMatchObject({ icons: 1, text: '活動許可' });
    expect(official).toMatchObject({ icons: 1, text: '官方確認' });

    await venue.goto(FENGYUAN_DISTRICT.id);
    await expect(venue.heading(FENGYUAN_DISTRICT.name)).toBeVisible();
    const legalUnknown = await badgeLook(venue.legalBadge);
    const outdated = await badgeLook(venue.venueCredibility);
    expect(legalUnknown).toMatchObject({ icons: 1, text: '合法性未查證' });
    expect(outdated).toMatchObject({ icons: 1, text: '資料可能過時' });

    expect(legalUnknown.color).not.toBe(legalVerified.color);
    expect(outdated.color).not.toBe(official.color);
  });
});

test.describe('管理單位與聯絡', () => {
  test('「地點與聯絡」寫出管理或主辦單位、就在電話上面；沒有電話也寫；沒有資料就不寫；標頭的地點只寫縣市・區', async ({
    page,
    venue,
  }) => {
    // 「地點與聯絡」的內容和地圖按鈕同一次畫出來：地圖按鈕出現了，該有的單位、電話就都在
    const mapButton = page.getByRole('button', { name: 'Apple 地圖', exact: true });

    await test.step('有單位也有電話', async () => {
      await venue.goto(XITUN_FAIR.id);
      await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();
      await expect(venue.managerLine).toHaveText(`管理或主辦單位：${XITUN_FAIR.managerOrg}`);
      await expectAbove(venue.sectionHeading('地點與聯絡'), venue.managerLine);
      await expectAbove(venue.managerLine, venue.callButton);
      // 標頭以前把單位接在後面（「臺中市・西屯區・…」），沒有標示、看起來像地名
      await expect(page.getByText(`臺中市・${XITUN_FAIR.district.name}`, { exact: true })).toBeVisible();
      await expect(page.getByText(XITUN_FAIR.managerOrg)).toHaveCount(1);
    });

    await test.step('有單位、沒有電話：照樣寫單位，沒有「打電話」', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(mapButton).toBeVisible();
      await expect(venue.managerLine).toHaveText(`管理或主辦單位：${EAST_MARKET.managerOrg}`);
      await expect(venue.callButton).toHaveCount(0);
      // 示意資料的場地是假的：不列「可以先問的機關」，不然會有人真的打去問
      await expect(venue.askFirstButton).toHaveCount(0);
    });

    await test.step('沒有這筆資料：不寫（不留一行空的）', async () => {
      await venue.goto(NANTUN_EVENING.id);
      await expect(mapButton).toBeVisible();
      await expect(venue.managerLine).toHaveCount(0);
      await expect(venue.askFirstButton).toHaveCount(0);
    });
  });

  test('沿路擺的夜市：地址下面寫地圖上的點是大概位置、攤位可能在周圍多遠；點準的、已歇業的不寫', async ({ page, venue }) => {
    const mapButton = page.getByRole('button', { name: 'Apple 地圖', exact: true });
    const note = page.getByText('地圖上的點是大概位置');

    await test.step('夾在地址和地圖按鈕中間：按導航之前就看得到', async () => {
      await venue.goto(NORTH_NIGHT.id);
      await expect(mapButton).toBeVisible();
      await expect(note).toHaveText(NORTH_NIGHT.rangeNote);
      await expectAbove(page.getByText(NORTH_NIGHT.address, { exact: true }), note);
      await expectAbove(note, mapButton);
      expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
    });

    await test.step('點就是那座市場：不寫', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(mapButton).toBeVisible();
      await expect(note).toHaveCount(0);
    });

    await test.step('已歇業：沒有攤位可以找，不寫', async () => {
      await venue.goto(WUQI_CLOSED_BY_NEWS.id);
      await expect(mapButton).toBeVisible();
      await expect(note).toHaveCount(0);
    });
  });

  test('正式資料的場地沒有電話：列出可以先問的機關，說清楚不是場地的電話；有電話的場地不列', async ({ page, venue }) => {
    const dialed: string[] = [];
    page.on('request', (r) => {
      if (r.url().startsWith('tel:')) dialed.push(r.url());
    });
    // 三個場地都看過一次（存進手機），再把手機裡的示意資料當成正式資料、離線重開
    for (const v of [EAST_MARKET, NANTUN_EVENING, XITUN_FAIR]) {
      await venue.goto(v.id);
      await expect.poll(() => readQueryCache(page)).toContain(`"${v.id}"`);
    }
    await treatCacheAsRealDataOnNextLoad(page);
    await startAppOfflineOnNextLoad(page);

    await test.step('有管理單位、沒有電話：排在管理單位下面，寫出機關名稱與號碼；行動列不放這一支', async () => {
      await venue.goto(EAST_MARKET.id);
      await expect(venue.askFirstButton).toHaveAccessibleName('打給臺中市政府經濟發展局 04-2228-9111');
      await expect(
        page.getByText('還沒查到這個場地的電話。可以先打給下面的機關，問要找誰、怎麼申請擺攤。', { exact: true }),
      ).toBeVisible();
      await expect(page.getByText('電話取自政府公開資料（2026/12/25 查）。', { exact: true })).toBeVisible();
      await expectAbove(venue.managerLine, venue.askFirstButton);
      await expect(venue.callButton).toHaveCount(0);
      // 行動列的「電話」是打給管理單位，這一支不是
      expect((await venue.barButtonNames()).filter((n) => /電話|打給/.test(n))).toEqual([]);
    });

    await test.step('點了：撥那支號碼，留在場地頁', async () => {
      await venue.askFirstButton.tap();
      await expect.poll(() => dialed).toEqual(['tel:0422289111']);
      await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
      await expect(page.getByText(/不能直接撥號/)).toHaveCount(0);
    });

    await test.step('連管理單位都沒有：說還沒查到歸誰管，不說這個機關就是管理單位', async () => {
      await venue.goto(NANTUN_EVENING.id);
      await expect(venue.askFirstButton).toHaveAccessibleName('打給臺中市政府經濟發展局 04-2228-9111');
      await expect(
        page.getByText('還沒查到這裡歸誰管。可以先打給下面的機關，問管理單位是誰、能不能擺攤。', { exact: true }),
      ).toBeVisible();
      await expect(venue.managerLine).toHaveCount(0);
    });

    await test.step('場地有自己的電話：只有那一支', async () => {
      await venue.goto(XITUN_FAIR.id);
      await expect(venue.callButton).toHaveAccessibleName(`打電話 ${XITUN_FAIR.phone.number}`);
      await expect(venue.askFirstButton).toHaveCount(0);
    });

    await test.step('機關名稱最長的基隆：按鈕裡的字換行，左右不超出畫面，圖示不被擠小', async () => {
      await treatCacheAsRealDataOnNextLoad(page, [['"countyCode":"66000"', '"countyCode":"10017"']]);
      await venue.goto(NANTUN_EVENING.id);
      await expect(venue.askFirstButton).toHaveAccessibleName('打給基隆市政府產業發展處市場及商業發展科 02-2427-1203');
      expect((await findHorizontalOverflow(page)).offenders).toEqual([]);
      expect((await venue.askFirstButton.locator('svg').boundingBox())?.width).toBe(20);
    });
  });
});

test.describe('網址只接受 https://', () => {
  test('手機裡存的資料網址不是 https://：官網、社群、報名都不當成連結，行動列也不放', async ({ page, venue }) => {
    // 固定在招商截止前：示意資料的招商 2026-12-10 17:00 截止，沒固定時間的話，
    // 之後每次跑都會變「已截止」、報名按鈕也不出現，測不到「網址不是 https:// 才不放報名」
    await page.clock.install({ time: XITUN_FAIR.beforeDeadline });
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.websiteButton).toBeVisible();
    await expect(venue.applyButton).toBeVisible();
    // 等這個場地存進手機（persister 節流約 1 秒）
    await expect.poll(() => readQueryCache(page)).toContain(XITUN_FAIR.applyUrl);

    const counts = await rewriteQueryCache(page, [
      [XITUN_FAIR.websiteUrl, XITUN_FAIR.websiteUrl.replace('https://', 'http://')],
      [XITUN_FAIR.socialUrl, 'javascript:alert(1)'],
      [XITUN_FAIR.applyUrl, XITUN_FAIR.applyUrl.replace('https://', 'ftp://')],
      // 記號：確定畫面上的是改過的那份快取，不是重新讀到的資料
      [XITUN_FAIR.address, `${XITUN_FAIR.address}（快取）`],
    ]);
    expect(counts.every((n) => n > 0), `快取裡找不到要改的網址：${counts.join(', ')}`).toBe(true);

    // 離線重新開 App：只能用手機裡那份
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(page.getByText(`${XITUN_FAIR.address}（快取）`, { exact: true })).toBeVisible();
    await expect(venue.actionBar).toBeVisible();

    await expect(venue.websiteButton).toHaveCount(0);
    await expect(venue.socialButton).toHaveCount(0);
    await expect(venue.applyButton).toHaveCount(0);
    const names = await venue.barButtonNames();
    expect(names.filter((n) => /報名|官網|社群/.test(n))).toEqual([]);
    // 招商資料本身照常顯示（只是沒有報名按鈕）
    await expect(venue.recruitmentStatus('招商中')).toBeVisible();
  });
});

test.describe('飛航模式', () => {
  test('看過的場地：飛航模式下重新開 App 還打得開（附「更新於」時間）；沒看過的說還沒存過資料', async ({
    page,
    venue,
    network,
  }) => {
    await page.clock.install({ time: new Date('2026-12-04T09:00:00+08:00') });
    await venue.goto(EAST_MARKET.id);
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect.poll(() => readQueryCache(page)).toContain(EAST_MARKET.id);

    // 晚上九點，飛航模式，重新開 App（資料已經放了 12 小時，App 會想重新讀、讀不到）
    await page.clock.setSystemTime(new Date('2026-12-04T21:00:00+08:00'));
    await startAppOfflineOnNextLoad(page);
    await page.reload();
    await expect(venue.heading(EAST_MARKET.name)).toBeVisible();
    await expect(network.root).toContainText('目前離線，顯示上次儲存的資料（更新於 今天 09:00）');
    await expect(venue.feeSection).toBeVisible();
    await expect(venue.actionBar).toBeVisible();
    await expect(page.getByText('資料載入失敗', { exact: true })).toHaveCount(0);

    // 對照：從沒打開過的場地
    await venue.goto(EAST_FARMERS.id);
    await expect(page.getByText('這裡還沒有存過資料，連上網路後會自動載入。', { exact: true })).toBeVisible();
    await expect(venue.heading(EAST_FARMERS.name)).toHaveCount(0);
  });
});
