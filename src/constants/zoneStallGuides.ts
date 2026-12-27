/**
 * 攤販集中區、合法夜市的攤位怎麼申請（場地頁「招商」；APP_SPEC §4.4、ADR-0014 補充二十九）。
 * 什麼時候列、哪一處用哪一份在 src/lib/stallApplication.ts，畫面在 src/components/venue/StallApplicationGuide.tsx。
 *
 * 為什麼和公有市場（stallApplication.ts）分開：全國的零售市場管理條例管不到攤販集中區和夜市，每個縣市自己訂攤販的規定，
 * 而且差很多——臺北要先有攤販營業許可證、高雄要設籍 6 個月還要向市府登記、新北和桃園是加入自治組織就好、
 * 嘉義市要加入那一段路的自治會、臺南由夜市自己安排。拿公有市場那一套去問會白跑。
 *
 * 只列打開原文看過、而且寫了「誰可以擺」或「攤位歸誰管」的八個縣市；沒有的縣市不列，不拿別的縣市的規定去套。
 * 臺中市的法規網站從查資料的環境打不開，照市府自己的新聞稿寫；新聞稿沒寫到的（攤販個人的資格、道路使用費多少錢）
 * 在畫面上直接說要問，不照搜尋摘要寫。
 * 更新方式：照 sources 一頁一頁重看，改這個檔與 ZONE_GUIDE_CHECKED_ON（docs/DATA_SOURCES.md「攤販集中區與夜市的攤位怎麼申請」）。
 */
import type { StallGuideLine, StallGuideLink } from './stallApplication';

/** 這些規定是哪一天查的（畫面上會寫出來）。嘉義市、臺中市是 2026-12-27 查的，其他六個沒有重看，所以寫比較早的那一天 */
export const ZONE_GUIDE_CHECKED_ON = '2026-12-26';

export interface ZoneStallGuide {
  /** 依據哪些法規（畫面「依據」那一行） */
  basis: string;
  /** 一打開就看得到的：誰可以擺、要問誰。org＝這個場地的管理單位，沒有查到是 null */
  lines: (org: string | null) => readonly StallGuideLine[];
  /** 展開才看得到的；沒有就不出現「看申請步驟」 */
  steps: readonly StallGuideLine[];
  /** 按鈕（最多兩個） */
  links: readonly StallGuideLink[];
  /** 上面每一句的出處（畫面不列；重查時照這裡看） */
  sources: readonly string[];
}

/**
 * 不能套整個縣市那一份說明的，照名稱比：
 * - 臺北的建國假日玉市、藝文特區：掛著「攤販集中區」，其實有自己一套管理辦法（只收特定的人、特定的東西），
 *   簡介與招商（寫入包 20261229-taipei-weekend-markets）已經寫了誰可以擺。
 * - 嘉義市的湖美夜市：民間申請設置、自己的管理委員會安排攤位，不是市府公告的設攤路段；簡介已經寫了先問管理委員會。
 */
export const ZONES_WITH_OWN_RULES: readonly string[] = ['建國假日玉市', '建國假日藝文特區', '湖美夜市'];

const LAWS_TP = 'https://laws.gov.taipei/law/LawSearch/LawArticleContent/';
const TCMA = 'https://www.tcma.gov.taipei/News_Content.aspx?n=';
const NTMK = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/';
// 後面那一長串參數少了，頁面就打得開但沒有內容
const NT_SELF_GOVERNING =
  `${NTMK}LawContent.aspx?mid=30&id=36&s=12&chk=C51A22D5-2632-4DF9-839E-49323C508788` +
  '&param=pn%3d1%26mid%3d30%26id%3d36%26key%3d';
const CYPW = 'https://economic.chiayi.gov.tw/';
const KHEDB = 'https://edbkcg.kcg.gov.tw/';
const TCNEWS = 'https://www.taichung.gov.tw/';
const KHCC = 'https://cissearch.kcc.gov.tw/Upload/Attachment/';

const KAOHSIUNG_BASIS = '高雄市攤販臨時集中場管理自治條例（2020 年 3 月修正）';
const KAOHSIUNG_LINKS: readonly StallGuideLink[] = [
  { label: '看合法集中場名單', url: `${KHEDB}cp.aspx?n=A62702F8E7EFBA04` },
];
// 條例全文在議會提案的附件（法規網站打不開）；2023 年 6 月、2025 年 12 月議會審過修正案，兩次都擱置
const KAOHSIUNG_SOURCES: readonly string[] = [
  `${KHCC}Proposal/116399/47aaa3ad-287c-49d5-8bfb-246af270ca89.pdf`,
  `${KHCC}BulletinDraft/6192/6600de1d-49f0-49d3-aaef-787e48cbba85.pdf`,
  `${KHCC}BulletinDraft/7709/d44fae90-6f25-4ed8-827e-b3f5d67af1bd.pdf`,
  `${KHEDB}cp.aspx?n=A62702F8E7EFBA04`,
];

/** 自己有寫攤販規定的縣市（鍵＝縣市代碼 5 碼） */
export const ZONE_STALL_GUIDES: Readonly<Record<string, ZoneStallGuide>> = {
  // 自治條例第 5、6、10、11、18 條；自理組織的會員限「本府核定之有證及登記有案攤販」（注意事項第二點）。
  // 許可證資格、每張 300 元：市場處常見問答與收費標準。公有市場的短期使用、公開標租不看許可證（stallApplication.ts）
  '63000': {
    basis: '臺北市攤販管理自治條例、臨時攤販集中場自理組織設置注意事項',
    lines: () => [
      { label: '誰可以擺', text: '有臺北市「攤販營業許可證」，或是市府登記有案的攤販。' },
      { label: '沒許可證', text: '可以改看公有市場的空攤：短期使用和公開標租的攤位，不用有許可證。' },
      { label: '要問誰', text: '臺北市市場處攤販科。集中場裡的清潔、秩序和規費，由攤商組成的自治會管。' },
    ],
    steps: [
      {
        label: '許可證',
        text:
          '設籍臺北市 6 個月以上，而且符合其中一項：低收入戶；原本就有證或登記有案的攤販；身心障礙者；' +
          '能證明 1984 年底以前就在擺攤、年滿 50 歲、沒有其他收入而且家裡靠你生活。一戶一張，一次 3 年。',
      },
      {
        label: '怎麼申請',
        text: '填申請書送市場處審查；攤位在私人土地上，要附土地所有權人的同意書。每張 300 元，低收入戶免費。',
      },
      {
        label: '拿到以後',
        text: '要自己經營，不能把攤位出租、轉賣或僱用別人經營；停止營業超過 6 個月（重病、當兵除外）會撤銷許可證。',
      },
    ],
    links: [
      { label: '看許可證申請條件', url: `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=CA57287AA4E27F46` },
      { label: '看公有市場空攤', url: `${TCMA}C8C0234CA3FE2D1E&sms=49BD316F1261F897&s=7A8F1C7FB1A210E3` },
    ],
    sources: [
      `${LAWS_TP}FL004766`,
      `${LAWS_TP}FL004781`,
      `${LAWS_TP}FL074113`,
      `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=CA57287AA4E27F46`,
      `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=60552BAF700F0E34`,
      `${TCMA}875016319A1752F6&sms=37203C57F803BCA7&s=BCCE2DED413680E3`,
    ],
  },
  // 集合攤販管理辦法第 8、9 條（2016-05-18 修正）；自治組織設置規定第三、十點（2016-10-04）；
  // 「無針對個別攤販發攤販證」是市場處空攤專區的 Q&A 第七題
  '65000': {
    basis: '新北市集合攤販管理辦法、市場處集合攤販自治組織設置規定',
    lines: () => [
      { label: '誰可以擺', text: '加入這裡的自治組織（自治會）成為會員，才能營業。市府沒有發個人的攤販證。' },
      { label: '要問誰', text: '先問這裡的自治會有沒有空位；問不到就問新北市政府市場處。' },
    ],
    steps: [
      { label: '怎麼加入', text: '填入會申請書、繳入會費，經會員大會決議通過。' },
      {
        label: '拿到以後',
        text: '要自己經營，或和配偶、直系血親一起；不能轉讓、轉借、轉租或委託別人，也不能自己改賣別的。',
      },
    ],
    links: [{ label: '看自治組織的規定', url: NT_SELF_GOVERNING }],
    sources: [
      'https://web.law.ntpc.gov.tw/Scripts/FLAWDAT0202.aspx?fcode=C0040021',
      NT_SELF_GOVERNING,
      `${NTMK}EmptyContent.aspx?mid=59&id=1&chk=950823c5-7095-44ea-925b-b09f391743e0`,
    ],
  },
  // 自治條例第 5、7、18 條（2016-12-06 公布；經發局網站登載的版本）
  '68000': {
    basis: '桃園市攤販集中區管理自治條例',
    lines: (org) => [
      {
        label: '誰可以擺',
        text: '加入這裡的自治組織，才能營業。3% 以上的攤位要給設籍桃園市 6 個月以上的低收入戶或身心障礙者。',
      },
      { label: '要問誰', text: `先問${org ?? '夜市的管理委員會'}；問不到就問桃園市政府經濟發展局。` },
      { label: '拿到以後', text: '不能在規定的時間、地點以外營業，也不能自己改賣別的。' },
    ],
    steps: [],
    links: [{ label: '看自治條例', url: 'https://edb.tycg.gov.tw/News_Content.aspx?n=3794&sms=9977&s=546267' }],
    sources: ['https://edb.tycg.gov.tw/News_Content.aspx?n=3794&sms=9977&s=546267'],
  },
  // 全文打不開（見檔頭），每一句都是市府新聞稿寫的：許可給整個集中區、道路上的要設管理委員會（2015-12-24、2016-06-23）；
  // 一次最長 6 年、期滿可以再申請（2015-12-01）；道路上的收道路使用費（2017-05-12、2018-05-23，沒寫多少）
  '66000': {
    basis: '臺中市攤販集中區設置管理自治條例（照市府新聞稿寫的重點）',
    lines: (org) => [
      {
        label: '要問誰',
        text:
          `先問${org ?? '這裡的管理委員會或經營的業者'}有沒有空位、市府的許可到哪一天；` +
          '問不到就問臺中市政府經濟發展局。',
      },
      {
        label: '誰可以擺',
        text: '市府許可的是整個集中區，一次最長 6 年。個人要符合什麼資格，市府的新聞稿沒有寫，要問管理的單位。',
      },
      { label: '費用', text: '在道路上的集中區，市府會向攤販收道路使用費。多少錢、有沒有其他費用，要先問清楚。' },
    ],
    steps: [],
    links: [{ label: '看市府的說明', url: `${TCNEWS}980527/post` }],
    sources: [
      `${TCNEWS}980527/post`,
      `${TCNEWS}972875/post`,
      `${TCNEWS}971760/post`,
      `${TCNEWS}996009/post`,
      `${TCNEWS}1008064/post`,
    ],
  },
  // 自治條例第 5～7 條（2026-10-01 修正）。整部條例沒有攤販個人的資格，管理組織的任務有「安置攤販」
  '67000': {
    basis: '臺南市攤販管理自治條例（2026 年 10 月修正）',
    lines: (org) => [
      {
        label: '要問誰',
        text:
          `先問${org ?? '夜市的管理組織（管理委員會或負責人）'}：安排攤位是管理組織的工作。` +
          '市場處受理的是整個夜市的設置許可。',
      },
      { label: '誰可以擺', text: '自治條例沒有規定攤販要設籍或有什麼身分，照夜市自己的規定。' },
      { label: '夜市許可', text: '現在的規定是一次 3 年，期滿可以展延一次（最長 3 年）。要長期擺，先問許可到哪一天。' },
    ],
    steps: [],
    links: [{ label: '看自治條例', url: 'https://marketoffice.tainan.gov.tw/News_Content.aspx?n=5472&s=23581' }],
    sources: ['https://marketoffice.tainan.gov.tw/News_Content.aspx?n=5472&s=23581'],
  },
  // 在道路上的、市府規劃設置的：自治條例第 17、18、20、21 條。不在道路上的用下面那一份
  '64000': {
    basis: KAOHSIUNG_BASIS,
    lines: (org) => [
      {
        label: '誰可以擺',
        text:
          '設籍高雄市 6 個月以上，而且符合其中一項：有攤販營業許可證或登記有案；列冊低收入戶；領有身心障礙手冊；' +
          '沒有固定職業收入、家裡靠你生活；2012 年 11 月以前就在高雄的集中場擺攤（附管理委員會證明）。' +
          '同一戶原則上只能一個人申請。',
      },
      {
        label: '要問誰',
        text: `先問${org ?? '這裡的管理委員會'}有沒有空位；申請登記找高雄市政府經濟發展局市場管理處。`,
      },
    ],
    steps: [
      { label: '怎麼申請', text: '向經濟發展局申請登記，核准後加入這裡的管理委員會和高雄市攤販協會，才能營業。' },
      { label: '怎麼決定', text: '同一個設攤地點有好幾個人符合，照上面那幾項的先後順序審核。' },
      { label: '費用', text: '清潔維護費、管理費由管理委員會訂，經濟發展局核准後才能收。' },
      { label: '拿到以後', text: '不能在規定的時間、地點以外營業，也不能自己改賣別的；收攤時要把攤架移走、清理現場。' },
    ],
    links: KAOHSIUNG_LINKS,
    sources: KAOHSIUNG_SOURCES,
  },
  // 自治條例第 6、8、11～13、15、17、20 條（2012-11-20 修正）；空攤一覽表 2026 年 12 月 14 日
  '10017': {
    basis: '基隆市攤販輔導管理自治條例',
    lines: () => [
      {
        label: '誰可以擺',
        text:
          '要先拿到市府的進駐許可，資格由市府公告。有空攤時，市府可以優先給有攤販營業許可的攤販，' +
          '或授權自治組織公開招募。',
      },
      {
        label: '空攤公告',
        text:
          '產業發展處網站的「空攤一覽表」，只列公有市場和中船、安和、明德 3 處攤販集中場（2026 年 12 月版）；' +
          '其他地方要問市府。',
      },
      { label: '要問誰', text: '基隆市政府產業發展處市場及商業發展科。' },
    ],
    steps: [
      {
        label: '攤販許可',
        text:
          '一般攤販的營業許可：設籍基隆市 1 年以上，而且符合其中一項：條例公布（2004 年 2 月）前就列管有案；' +
          '領有身心障礙手冊及冊列低收入戶，並有工作能力；市府公告准許申請。一次最長 3 年。',
      },
      { label: '拿到以後', text: '要自己經營，配偶、直系血親可以一起；不能轉讓、轉借、轉租或委託別人。' },
    ],
    links: [{ label: '看空攤一覽表', url: 'https://www.klcg.gov.tw/tw/economy/2646.html' }],
    sources: [
      'https://exlaw.klcg.gov.tw/LawContent.aspx?id=FL029079',
      'https://www.klcg.gov.tw/tw/economy/2646-325641.html',
    ],
  },
  // 自治會設置辦法第 2～4、6、13 條（2008-08-16 修正）；會員要設籍、滿 20 歲寫在自治會申請設置作業注意事項第三點。
  // 清潔費、管理費不寫進攤位費：只有這兩筆、沒有租金，卡片會算成「約 NT$26／營業日」，像是擺一天只要 26 元
  '10020': {
    basis: '嘉義市設攤區段及攤販集中場自治會設置辦法（2008 年 8 月修正）',
    lines: (org) => [
      {
        label: '誰可以擺',
        text: '照市府的規定，要先加入這裡的自治會才能進去營業；會員要設籍嘉義市、年滿 20 歲。',
      },
      {
        label: '要問誰',
        // 保安攤販集中場的管理單位就是建設處，再寫「問不到就問建設處」會重複
        text: org?.includes('建設處')
          ? '嘉義市政府建設處市場管理科。'
          : `先問${org ?? '這裡的自治會'}有沒有空位；問不到就問嘉義市政府建設處市場管理科。`,
      },
      {
        label: '費用',
        text:
          '規定寫自治會可以向會員收清潔費每月 500 元、管理費每月 300 元。這是 2008 年訂的，' +
          '現在實際收多少、有沒有其他費用，要問自治會。',
      },
    ],
    steps: [],
    links: [
      { label: '看自治會的規定', url: `${CYPW}News_Content.aspx?n=9899&s=20966` },
      { label: '看市府公告的路段', url: `${CYPW}cp.aspx?n=1056` },
    ],
    sources: [
      `${CYPW}News_Content.aspx?n=9899&s=20966`,
      `${CYPW}News_Content.aspx?n=9899&s=20967`,
      `${CYPW}cp.aspx?n=1056`,
    ],
  },
};

/** 高雄市政府名冊的地址寫「(道路外)」的：條例的資格與登記只管道路上、市府規劃設置的 */
export const KAOHSIUNG_OFF_ROAD_GUIDE: ZoneStallGuide = {
  basis: KAOHSIUNG_BASIS,
  lines: (org) => [
    { label: '要問誰', text: `先問${org ?? '這裡的管理委員會'}；問不到就問高雄市政府經濟發展局市場管理處。` },
    {
      label: '誰可以擺',
      text: '市府名冊寫這裡在道路外。除了市府自己規劃設置的，自治條例沒有規定攤販的資格，照管理單位的規定。',
    },
    { label: '費用', text: '清潔維護費、管理費由管理委員會訂，經濟發展局核准後才能收。' },
  ],
  steps: [],
  links: KAOHSIUNG_LINKS,
  sources: KAOHSIUNG_SOURCES,
};
