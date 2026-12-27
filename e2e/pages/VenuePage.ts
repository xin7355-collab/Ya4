/**
 * 場地頁：營業時段、攤位費模組（含每營業日估算與免責聲明）、招商、底部行動列（導航｜電話｜報名／官網／社群｜收藏）。
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** 攤位費與招商頁固定顯示的免責聲明開頭（CLAUDE.md §8） */
export const FEE_DISCLAIMER = '資訊僅供參考，擺攤前請向主管機關或管理單位確認';
/** 攤位費與招商區塊固定顯示的整段免責（APP_SPEC §6.3，逐字；src/constants/attribution.ts 的 DISCLAIMER_FEE_RECRUITMENT） */
export const FEE_RECRUITMENT_DISCLAIMER = `${FEE_DISCLAIMER}。本平台不經手報名與金流，請勿先匯款。`;
/** 公開標租的截止時間下面、分享出去的文字（src/lib/recruitment.ts 的 TENDER_DOCUMENTS_NOTE） */
export const TENDER_NOTE = '公開標租要先領招標文件，領取可能更早截止，請先看公告。';

export class VenuePage {
  readonly page: Page;
  readonly feeSection: Locator;
  readonly addFavorite: Locator;
  readonly removeFavorite: Locator;
  /** 收藏讀取失敗時，收藏按鈕下方的說明與「重試」 */
  readonly favoriteLoadFailed: Locator;
  readonly favoriteRetry: Locator;
  /** 寫入失敗的短暫訊息（role="alert"，APP_SPEC §4.7 原文） */
  readonly favoriteSaveFailed: Locator;
  /** 營業中／非營業時間／今天休市／春節請先確認徽章（標題列與營業時段列）；暫停營業、已歇業的場地一個都不能有 */
  readonly openStatusBadges: Locator;
  /** 營業時段卡片最下面「近期休市」的標題（今天起 60 天內沒有休市就整塊不出現） */
  readonly closureHeading: Locator;
  /** 營業時段下面的春節提醒（沒有登錄這次春節公告的場地，除夕前 30 天到初五才有） */
  readonly newYearHeading: Locator;
  /** 招商的「前往報名頁面」（現在能報名的才是這個字） */
  readonly applyButton: Locator;
  /** 招商的「看招商說明」：同一個位置的按鈕，尚未公告、已額滿、已截止時寫這個字 */
  readonly recruitmentInfoButton: Locator;
  /** 沒有在招攤時，招商最下面「…的攤位怎麼申請」的標題（公有市場、攤販集中區、夜市三種，畫面只會有一個） */
  readonly stallGuideHeading: Locator;
  /** 上面那一塊的展開列（收合時「看申請步驟」、展開時「收起申請步驟」） */
  readonly stallGuideToggle: Locator;
  /** 「管理或主辦單位：…」（「地點與聯絡」卡片，在電話上面；沒有這筆資料的場地不寫） */
  readonly managerLine: Locator;
  /** 標頭的「又稱：…」（別名；名稱已經看得出來的不列，全部都看得出來時沒有這一行） */
  readonly aliasLine: Locator;
  /** 管理或主辦單位的「打電話 04-…」（「地點與聯絡」卡片；沒有電話或電話看不懂的場地不顯示） */
  readonly callButton: Locator;
  /** 沒有電話時「打給嘉義縣民雄鄉公所 05-…」：可以先問的機關（不是場地的電話；示意資料、已歇業的場地不列） */
  readonly askFirstButton: Locator;
  /** 底部固定行動列的按鈕列（toolbar「常用操作」）；收藏按鈕只在這裡 */
  readonly actionBar: Locator;
  /** 頁面最下面的「回報錯誤」 */
  readonly reportButton: Locator;
  /** 攤位費與招商區塊的免責（整塊是一個無障礙元素，名稱「注意：資訊僅供參考…」） */
  readonly disclaimers: Locator;
  /** 招商「招商中」但報名期限已過時，狀態下面的說明 */
  readonly autoClosedNote: Locator;
  /**
   * 標題下方的合法性按鈕（「合法性」小標＋徽章＋問號，點了打開說明；APP_SPEC §4.4）。
   * 名稱＝徽章念的：已查證「合法性：活動許可」；未查證「合法性未查證。此地點的合法性尚未查證…」
   */
  readonly legalButton: Locator;
  /** 按鈕裡的徽章本身（pill：圖示＋文字＋外框色） */
  readonly legalBadge: Locator;
  /** 合法性說明（底部 sheet；網頁版是 role="dialog"，名稱＝標題「合法性：活動許可」／「合法性未查證」） */
  readonly legalSheet: Locator;
  /** 「資料來源」區的來源清單（每筆來源一個 listitem；APP_SPEC §4.4） */
  readonly sourceList: Locator;
  /**
   * 標題下方的可信度按鈕（「可信度」小標＋徽章＋確認日期＋問號，點了打開說明；DESIGN §5.6）。頁面上第一個可信度按鈕，
   * 營業時段、攤位費、招商另有自己的（sectionCredibilityButtons）。名稱「可信度：官方確認，2026 年 11 月 25 日確認」
   */
  readonly credibilityButton: Locator;
  /** 按鈕裡的徽章本身（pill：圖示＋文字＋底色） */
  readonly venueCredibility: Locator;
  /** 可信度說明（底部 sheet；網頁版是 role="dialog"，名稱＝標題「可信度：官方確認」） */
  readonly credibilitySheet: Locator;
  /** 「地點與聯絡」卡片的官方網站、社群專頁 */
  readonly websiteButton: Locator;
  readonly socialButton: Locator;

  constructor(page: Page) {
    this.page = page;
    // 攤位費卡片＝同時包含「攤位費」標題與估算文字的最內層容器
    this.feeSection = page
      .locator('div')
      .filter({ has: page.getByRole('heading', { name: '攤位費', exact: true }) })
      .filter({ has: page.getByText('每營業日固定成本估算') })
      .last();
    this.addFavorite = page.getByRole('button', { name: '加入收藏' });
    this.removeFavorite = page.getByRole('button', { name: '取消收藏' });
    this.favoriteLoadFailed = page.getByText('收藏暫時無法讀取，請稍後再試。', { exact: true });
    this.favoriteRetry = page.getByRole('button', { name: '重試讀取收藏', exact: true });
    this.favoriteSaveFailed = page.getByRole('alert').filter({ hasText: '收藏沒有存成功，請再試一次' });
    this.openStatusBadges = page.getByText(/^(營業中|非營業時間|今天休市|春節請先確認)$/);
    this.closureHeading = page.getByRole('heading', { name: '近期休市', exact: true });
    this.newYearHeading = page.getByRole('heading', { name: '春節營業時間', exact: true });
    this.applyButton = page.getByRole('button', { name: '前往報名頁面' });
    this.recruitmentInfoButton = page.getByRole('button', { name: '看招商說明', exact: true });
    this.stallGuideHeading = page.getByText(/^(公有市場|攤販集中區|夜市)的攤位怎麼申請$/);
    this.stallGuideToggle = page.getByRole('button', { name: /^(看|收起)申請步驟$/ });
    this.managerLine = page.getByText(/^管理或主辦單位：/);
    this.aliasLine = page.getByText(/^又稱：/);
    this.callButton = page.getByRole('button', { name: /^打電話 / });
    this.askFirstButton = page.getByRole('button', { name: /^打給/ });
    this.actionBar = page.getByRole('toolbar', { name: '常用操作' });
    this.reportButton = page.getByRole('button', { name: '回報錯誤', exact: true });
    this.disclaimers = page.getByLabel(`注意：${FEE_RECRUITMENT_DISCLAIMER}`, { exact: true });
    this.autoClosedNote = page.getByText(
      '報名期限已過（台灣時間），視為已截止；如主辦單位延長報名，請以最新公告為準。',
      { exact: true },
    );
    this.legalButton = page.getByRole('button', { name: /^合法性(：|未查證。)/ });
    this.legalBadge = this.legalButton.getByLabel(/^合法性(：|未查證。)/);
    this.legalSheet = page.getByRole('dialog', { name: /^合法性/ });
    this.sourceList = page.getByRole('list', { name: '資料來源', exact: true });
    this.credibilityButton = page.getByRole('button', { name: /^可信度：/ }).first();
    this.venueCredibility = this.credibilityButton.getByLabel(/^可信度：/);
    this.credibilitySheet = page.getByRole('dialog', { name: /^可信度：/ });
    this.websiteButton = page.getByRole('button', { name: '官方網站', exact: true });
    this.socialButton = page.getByRole('button', { name: '社群專頁', exact: true });
  }

  /** 區塊標題（「營業時段」「攤位費」「招商」「常見攤販種類」「地點與聯絡」「資料來源」） */
  sectionHeading(title: string): Locator {
    return this.page.getByRole('heading', { name: title, exact: true });
  }

  /** 攤位費方案卡裡的一組費用（「定期費用」「押金／保證金（另列）」「抽成（另列）」「一次性費用」）：組標題的上一層就是那一組 */
  feeGroup(title: string): Locator {
    return this.feeSection.getByText(title, { exact: true }).locator('xpath=..');
  }

  /** 資料來源清單的每一筆（依畫面順序） */
  sourceItems(): Locator {
    return this.sourceList.getByRole('listitem');
  }

  /** 某筆來源的「開啟來源網頁」（無障礙名稱帶來源標題，好幾筆時才分得出來） */
  sourceLink(title: string): Locator {
    return this.page.getByRole('button', { name: `開啟來源網頁：${title}`, exact: true });
  }

  /**
   * 某個區塊（營業時段、攤位費、招商）裡的可信度按鈕：同時包含區塊標題與可信度按鈕的最內層容器＝那張卡片。
   * 標頭、時段、方案的名稱可能一模一樣（同一天確認），只能用所在的卡片分。
   */
  sectionCredibilityButtons(title: '營業時段' | '攤位費' | '招商'): Locator {
    const button = this.page.getByRole('button', { name: /^可信度：/ });
    return this.page
      .locator('div')
      .filter({ has: this.sectionHeading(title) })
      .filter({ has: button })
      .last()
      .getByRole('button', { name: /^可信度：/ });
  }

  /** 招商狀態徽章（無障礙名稱「招商狀態：已截止」） */
  recruitmentStatus(label: '招商中' | '常態招商' | '尚未公告' | '已額滿' | '已截止'): Locator {
    return this.page.getByLabel(`招商狀態：${label}`, { exact: true });
  }

  /** 行動列裡的按鈕（只找行動列，不會找到頁面裡同名的按鈕） */
  barButton(name: string | RegExp): Locator {
    return this.actionBar.getByRole('button', { name, exact: typeof name === 'string' ? true : undefined });
  }

  /** 行動列按鈕的無障礙名稱，依畫面順序 */
  async barButtonNames(): Promise<string[]> {
    return this.actionBar
      .getByRole('button')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? (e.textContent ?? '').trim()));
  }

  /** 暫停營業／已歇業橫幅（整塊是一個無障礙元素，名稱「暫停營業：這個場地…」） */
  closureBanner(label: '暫停營業' | '已歇業'): Locator {
    return this.page.getByLabel(new RegExp(`^${label}：`));
  }

  /** 標題列的營業狀態徽章（無障礙名稱「營業狀態：暫停營業」） */
  availabilityBadge(label: '暫停營業' | '已歇業'): Locator {
    return this.page.getByLabel(`營業狀態：${label}`, { exact: true });
  }

  async goto(id: string) {
    await this.page.goto(`/venue/${id}`);
  }

  /** 場地名稱標題（內容區的 h1，含【示意】前綴；導覽列標題不含前綴） */
  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true });
  }

  async expectFeeModuleWithEstimate() {
    await expect(this.feeSection).toBeVisible();
    await expect(this.feeSection.getByText('每營業日固定成本估算').first()).toBeVisible();
    // 例：「約 NT$192–249／營業日」「約 NT$350／營業日」
    await expect(this.feeSection.getByText(/^約 NT\$[\d,]+(–[\d,]+)?／營業日$/).first()).toBeVisible();
    await expect(this.feeSection.getByText(new RegExp(`^${FEE_DISCLAIMER}`))).toBeVisible();
  }
}
