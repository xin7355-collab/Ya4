/**
 * 場地頁的合法性徽章點開說明（APP_SPEC §4.4「點徽章 → 說明 sheet（類別意義＋『以主管機關公告為準』）」）。
 * 兩種寬度（iphone-13 390、iphone-se-320）都跑；文字規則的單元測試在 src/lib/__tests__/legalBasisInfo.test.ts。
 *
 * - 示意資料裡有的六種合法性類別各一個示意場地：按鈕的名稱、說明的標題、類別意義、固定提醒都對；關閉後焦點回到按鈕
 *   （「民有市場」2026-12-09 才新增，示意資料沒有這一種：它和其他類別用同一個徽章與說明元件，
 *   文字由 legalBasisInfo.test.ts 對照規格書 §6.1 的表格檢查）
 * - 三種關法：「知道了」、點背後遮罩、Esc（網頁）
 * - 320 寬：說明整個在畫面裡、不左右溢出，「知道了」不被切到
 * - 清單卡片上的徽章不是按鈕（整張卡片才是按鈕；卡片裡再放按鈕會變成巢狀按鈕，VoiceOver 點不到）
 *
 * 類別意義在這裡逐字寫一份（src/constants/kinds.ts 會載入 React Native 的圖示，Playwright 的 Node 環境載不了）：
 * 改了說明文字，這裡會失敗，提醒確認文字是不是真的要改。
 */
import type { Page } from '@playwright/test';

import { LEGAL_BASIS_AUTHORITY_NOTE, LEGAL_UNKNOWN_NOTICE } from '../src/constants/attribution';
import { expect, test } from './fixtures';
import { DAJIA_TEMPLE, DALI_NIGHT, EAST_DISTRICT, EAST_MARKET, FENGYUAN_DISTRICT, NORTH_NIGHT, XITUN_FAIR } from './support/demo';
import { findHorizontalOverflow, stillBox } from './support/layout';

interface LegalCase {
  venue: { id: string; name: string };
  /** 按鈕的無障礙名稱（＝徽章念的） */
  buttonName: string;
  /** 說明的標題（＝對話框的名稱） */
  title: string;
  /** 徽章上的字 */
  badgeText: string;
  /** 類別意義 */
  meaning: string;
}

const CASES: LegalCase[] = [
  {
    venue: EAST_MARKET,
    buttonName: '合法性：公有市場',
    title: '合法性：公有市場',
    badgeText: '公有市場',
    meaning: '由地方政府設置或委託管理的公有零售市場。',
  },
  {
    venue: DALI_NIGHT,
    buttonName: '合法性：攤販集中區',
    title: '合法性：攤販集中區',
    badgeText: '攤販集中區',
    meaning: '依攤販管理自治條例劃設的攤販集中區或合法攤集場。',
  },
  {
    venue: NORTH_NIGHT,
    buttonName: '合法性：合法夜市',
    title: '合法性：合法夜市',
    badgeText: '合法夜市',
    meaning: '經主管機關核准、由自治會或管理單位經營的夜市。',
  },
  {
    venue: DAJIA_TEMPLE,
    buttonName: '合法性：私人場地',
    title: '合法性：私人場地',
    badgeText: '私人場地',
    meaning: '在私人土地上經營、由場地方招商的市集或攤位。',
  },
  {
    venue: XITUN_FAIR,
    buttonName: '合法性：活動許可',
    title: '合法性：活動許可',
    badgeText: '活動許可',
    meaning: '主辦單位取得活動或場地使用許可的臨時市集。',
  },
  {
    venue: FENGYUAN_DISTRICT,
    buttonName: `合法性未查證。${LEGAL_UNKNOWN_NOTICE}`,
    title: '合法性未查證',
    badgeText: '合法性未查證',
    meaning: LEGAL_UNKNOWN_NOTICE,
  },
];

/** 說明裡的「知道了」與背後遮罩 */
function sheetControls(page: Page) {
  return {
    done: page.getByRole('button', { name: '知道了', exact: true }),
    backdrop: page.getByRole('button', { name: '關閉合法性說明', exact: true }),
  };
}

test.describe('合法性徽章點開說明（APP_SPEC §4.4）', () => {
  test('示意資料的六種類別：按鈕名稱、說明的標題、類別意義、「以主管機關公告為準」都對；「知道了」關閉後焦點回到按鈕', async ({
    page,
    venue,
  }) => {
    const { done } = sheetControls(page);
    for (const c of CASES) {
      await venue.goto(c.venue.id);
      await expect(venue.heading(c.venue.name)).toBeVisible();
      await expect(venue.legalButton).toHaveAccessibleName(c.buttonName);
      await expect(venue.legalBadge).toHaveText(c.badgeText);
      await expect(venue.legalSheet).toHaveCount(0);

      await venue.legalButton.click();
      const sheet = page.getByRole('dialog', { name: c.title, exact: true });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('heading', { name: c.title, exact: true })).toBeVisible();
      // 說明裡也有同一個徽章（圖示＋文字），讓人知道說的是哪一個
      await expect(sheet.getByLabel(c.buttonName, { exact: true })).toHaveText(c.badgeText);
      await expect(sheet.getByText(c.meaning, { exact: true })).toBeVisible();
      await expect(sheet.getByText(LEGAL_BASIS_AUTHORITY_NOTE, { exact: true })).toBeVisible();
      await expect(sheet).toContainText('以主管機關公告為準');

      await done.click();
      await expect(venue.legalSheet).toHaveCount(0);
      await expect(venue.legalButton).toBeFocused();
    }
  });

  test('小標、徽章、問號在同一條水平線上（以前徽章貼著按鈕上緣，比左右兩邊高 11pt）', async ({ venue }) => {
    for (const v of [EAST_MARKET, FENGYUAN_DISTRICT]) {
      await venue.goto(v.id);
      await expect(venue.heading(v.name)).toBeVisible();
      const middles: number[] = [];
      for (const part of [
        venue.legalButton.getByText('合法性', { exact: true }),
        venue.legalBadge,
        venue.legalButton.locator('svg').last(),
      ]) {
        const box = await part.boundingBox();
        expect(box, '小標、徽章或問號沒有畫出來').not.toBeNull();
        middles.push(box!.y + box!.height / 2);
      }
      expect(Math.max(...middles) - Math.min(...middles), `${v.name}：${middles.join('、')}`).toBeLessThanOrEqual(2);
    }
  });

  test('點背後遮罩、按 Esc 也能關；關了可以再打開', async ({ page, venue }) => {
    const { backdrop } = sheetControls(page);
    await venue.goto(XITUN_FAIR.id);
    await expect(venue.heading(XITUN_FAIR.name)).toBeVisible();

    await venue.legalButton.click();
    await expect(venue.legalSheet).toBeVisible();
    // 遮罩是全畫面的，正中間被說明蓋住：點上緣（說明上方露出的那一塊）
    await backdrop.click({ position: { x: 20, y: 20 } });
    await expect(venue.legalSheet).toHaveCount(0);
    await expect(venue.legalButton).toBeFocused();

    await venue.legalButton.click();
    await expect(venue.legalSheet).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(venue.legalSheet).toHaveCount(0);
    await expect(venue.legalButton).toBeFocused();

    await venue.legalButton.click();
    await expect(venue.legalSheet).toBeVisible();
  });

  test('說明整個在畫面裡：不左右溢出，「知道了」在畫面內、≥ 44pt 高；按鈕本身也 ≥ 44pt 高', async ({
    page,
    venue,
  }) => {
    const { done } = sheetControls(page);
    // 文字最長的是未查證（標題、提醒都比較長）
    await venue.goto(FENGYUAN_DISTRICT.id);
    await expect(venue.heading(FENGYUAN_DISTRICT.name)).toBeVisible();
    const buttonBox = await venue.legalButton.boundingBox();
    expect(buttonBox, '合法性按鈕沒有畫出來').not.toBeNull();
    expect(buttonBox!.height).toBeGreaterThanOrEqual(44);

    await venue.legalButton.click();
    await expect(venue.legalSheet).toBeVisible();
    const overflow = await findHorizontalOverflow(page);
    expect(overflow.offenders).toEqual([]);
    expect(overflow.documentScrollWidth).toBeLessThanOrEqual(overflow.viewportWidth);
    const viewport = page.viewportSize()!;
    await stillBox(done, '說明一直在動，停不下來');
    const sheetBox = await venue.legalSheet.getByRole('heading').boundingBox();
    const doneBox = await done.boundingBox();
    expect(sheetBox, '說明的標題沒有畫出來').not.toBeNull();
    expect(doneBox, '「知道了」沒有畫出來').not.toBeNull();
    expect(sheetBox!.y).toBeGreaterThanOrEqual(0);
    expect(doneBox!.y + doneBox!.height).toBeLessThanOrEqual(viewport.height);
    expect(doneBox!.x).toBeGreaterThanOrEqual(0);
    expect(doneBox!.x + doneBox!.width).toBeLessThanOrEqual(viewport.width);
    expect(doneBox!.height).toBeGreaterThanOrEqual(44);
  });

  test('清單卡片上的合法性徽章不是按鈕（點卡片照樣進場地頁）', async ({ page, district }) => {
    await district.goto(EAST_DISTRICT.code);
    const card = district.venueCard(EAST_MARKET.name);
    await expect(card).toBeVisible();
    await expect(page.getByRole('button', { name: /^合法性(：|未查證)/ })).toHaveCount(0);
    await card.click();
    await expect(page.getByRole('heading', { name: EAST_MARKET.name, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /^合法性(：|未查證)/ })).toHaveCount(1);
  });
});
