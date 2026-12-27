/**
 * 公有市場的攤位怎麼申請（場地頁「招商」；APP_SPEC §4.4、ADR-0014 補充二十八）。
 * 什麼時候列、怎麼排成一行一行在 src/lib/stallApplication.ts，畫面在 src/components/venue/StallApplicationGuide.tsx。
 *
 * 為什麼要有：公開的公有市場 449 座裡，查得到招商的只有 22 座，其他的場地頁只寫「尚無招商資訊。」。
 * 可是有空攤時誰能申請、去哪裡看公告，中央的條例和好幾個市府都寫得很清楚，只是攤販不知道去哪裡找。
 *
 * 為什麼放在程式裡、不寫成每座市場的招商：這是整個縣市同一套的規定，不是哪一座市場正在招攤。
 * 寫成招商的話，沒有空攤的市場也會掛上「尚未公告」，規定改一個字要改幾十筆（理由和 localOffices.ts 一樣）。
 *
 * 分兩層：縣市自己有寫的用縣市的（CITY_STALL_GUIDES），沒寫到的用零售市場管理條例（全國一樣，RETAIL_MARKET_ACT）。
 * 只寫打開原文看過的；超過一年的說明在句子裡寫出年份。只在搜尋摘要看到的（例如高雄的受理地點、保留比例）不寫。
 * 更新方式：照 sources 一頁一頁重看，改這個檔與 STALL_GUIDE_CHECKED_ON（docs/DATA_SOURCES.md「公有市場的攤位怎麼申請」）。
 */

/** 這些規定是哪一天查的（畫面上會寫出來） */
export const STALL_GUIDE_CHECKED_ON = '2026-12-26';

/** 全國通用的規定。法規網站用臺北市的（中央法規也收），全國法規資料庫從查資料的環境打不開 */
export const RETAIL_MARKET_ACT = {
  name: '零售市場管理條例',
  url: 'https://laws.gov.taipei/law/LawSearch/LawArticleContent/FL043664',
} as const;

export interface StallGuideLink {
  label: string;
  url: string;
}

/** 說明的一行：左邊欄名（四個字以內，放大字級時內容才放得下）、右邊內容 */
export interface StallGuideLine {
  label: string;
  text: string;
}

export interface CityStallGuide {
  /** 說明是哪個機關寫的（畫面「依據」那一行） */
  agency: string;
  /** 空攤什麼時候公告、在哪裡看 */
  announce: string;
  /** 誰可以申請；沒寫就用條例的「已成年、設籍、一戶一攤為原則」 */
  who?: string;
  /** 申請方式不只一種、資格也不一樣時，一種一行（代替「申請資格」那一行） */
  ways?: readonly StallGuideLine[];
  /** 去哪裡、找誰辦；沒寫就用條例的「向主管機關填申請書」 */
  how?: string;
  /** 要準備的文件 */
  bring?: string;
  /** 好幾個人要同一攤怎麼決定、保留給誰；沒寫就用條例的優先順序（ways 每一種自己寫的除外） */
  pick?: string;
  /** 新攤商的使用費優惠 */
  discount?: string;
  /** 接手別人攤位（頂讓）的人要符合什麼、哪些攤位不能轉讓；句子開頭寫依據哪一份。沒寫就只列條例的規定 */
  transfer?: string;
  /** 按鈕：看空攤公告的地方（最多兩個） */
  links: readonly StallGuideLink[];
  /** 上面每一句的出處（畫面不列；重查時照這裡看） */
  sources: readonly string[];
}

const TCMA = 'https://www.tcma.gov.taipei/News_Content.aspx?n=';
const TNMK = 'https://marketoffice.tainan.gov.tw/';
const NTMK = 'https://www.newtaipeimarket.ntpc.gov.tw/tc/';
const KHEDB = 'https://edbkcg.kcg.gov.tw/';
const CYPW = 'https://economic.chiayi.gov.tw/';

/** 自己有寫怎麼申請的縣市（鍵＝縣市代碼 5 碼） */
export const CITY_STALL_GUIDES: Readonly<Record<string, CityStallGuide>> = {
  // 三條路：短期使用、公開標租（誰都能投）、長期配租（限身分）。空攤明細表、常見問答（2026-04、2026-12 更新）、
  // 興隆市場 2026 年 12 月的標租公告與招標文件；2027 年起放寬一戶一攤是 2026-09-03 的新聞稿。
  // 短期使用的期限兩邊寫的不一樣：受理短期申請使用原則（FL077638）2026-05-04 起是最長 12 個月，
  // 常見問答（4 月更新）與 12 月的明細表都還寫 6 個月。照明細表寫，兩個都講
  '63000': {
    agency: '臺北市市場處',
    announce:
      '市場處網站的「公有市(商)場空攤明細表」，寫哪幾座有空攤、每一攤限定賣什麼、使用費多少。' +
      '公開標租的攤位另外列在「公開招標公告專欄」。',
    ways: [
      {
        label: '短期使用',
        text:
          '標租 2 次沒有人得標的攤位才開放。明細表寫 6 個月（2026 年 5 月起規定最長可以到 12 個月），期滿不能續約。' +
          '有完全行為能力就能申請，同一攤先申請的優先。',
      },
      {
        label: '公開標租',
        text: '3 年，期滿市場處同意可以續約。成年的中華民國國民都能投標，出價高於底價、而且最高的人得標。',
      },
      {
        label: '長期配租',
        text:
          '4 年。限設籍臺北市滿 6 個月的身心障礙者、原住民或領有攤販營業許可證的人；' +
          '一戶一攤為原則（市場處說 2027 年起放寬）。',
      },
    ],
    how:
      '短期使用、長期配租：先到市場選好攤位，再到市場處公有零售市場科填申請表；長期配租也可以在「台北服務通」網路申辦。' +
      '公開標租：照公告領標、投標。',
    bring:
      '短期使用：印章、一年內 2 吋照片 2 張、身分證影本。長期配租：印章、戶口名簿影本，' +
      '再加身心障礙手冊影本、身分證影本（原住民）或攤販營業許可證正本；保證人要一起去。',
    transfer:
      '照市府的轉讓辦法：要成年、設籍臺北市滿 6 個月，一戶一攤為原則；契約接著原本剩下的期間，不重新算。' +
      '公開標租、甄選拿到的攤位，和用身心障礙、原住民、退除役官兵身分配到的攤位，都不能轉讓。',
    links: [
      { label: '看空攤明細表', url: `${TCMA}C8C0234CA3FE2D1E&sms=49BD316F1261F897&s=7A8F1C7FB1A210E3` },
      { label: '看公開標租公告', url: 'https://www.tcma.gov.taipei/News.aspx?n=875016319A1752F6&sms=37203C57F803BCA7' },
    ],
    sources: [
      `${TCMA}C8C0234CA3FE2D1E&sms=49BD316F1261F897&s=7A8F1C7FB1A210E3`,
      'https://www.tcma.gov.taipei/News.aspx?n=875016319A1752F6&sms=37203C57F803BCA7',
      `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=60552BAF700F0E34`,
      'https://laws.gov.taipei/law/LawSearch/LawArticleContent/FL077638',
      `${TCMA}875016319A1752F6&sms=37203C57F803BCA7&s=BCCE2DED413680E3`,
      `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=308C59467205D248`,
      `${TCMA}1B4C0C7262E0B622&sms=87415A8B9CE81B16&s=D55A22FDE140EA8D`,
      'https://laws.gov.taipei/Law/LawSearch/LawArticleContent/FL004790',
      `${TCMA}AC4FE820872E03E6&sms=72544237BBE4C5F6&s=4EF6071D069A585D`,
      'https://laws.gov.taipei/law/LawSearch/LawArticleContent/FL052920',
    ],
  },
  // 例行性空攤申請 Q&A（2022-08-22，一直釘在空攤專區最上面）、115 年 12 月份招募公告（2026-12-02）
  '65000': {
    agency: '新北市政府市場處',
    announce: '原則上每月 1–10 日公告當月的空攤和使用費，看市場處網站的「空攤」專區或各市場的公佈欄。',
    how: '向市場的管理人員拿申請書和契約書，公告期間送到市場管理室或市場處，也可以寄到市場處。',
    pick:
      '同一攤 2 人以上申請，截止後 7 天內公開抽籤。公告過 2 次以上的空攤，公告期間可以直接找管理人員申請，不用抽籤。' +
      '原住民隨時可以申請。',
    discount:
      '設籍新北市的成年市民可以一起申請「空攤活化計畫」：第 1 年每月使用費 1 元、第 2 年 5 折（水電和自治會費另計）。' +
      '同一攤有人用一般方式申請時，一般申請的人優先。',
    transfer:
      '照市府的轉讓辦法：要成年、設籍新北市滿 6 個月，同一個行政區一戶一攤；契約接著原本剩下的期間，不重新算。',
    links: [{ label: '看每月空攤公告', url: `${NTMK}Empty.aspx?mid=59` }],
    sources: [
      `${NTMK}EmptyContent.aspx?mid=59&id=1&chk=950823c5-7095-44ea-925b-b09f391743e0`,
      `${NTMK}EmptyContent.aspx?mid=59&id=206&chk=5d52a07c-2ab9-4bcf-bc7f-85085df17bcb`,
      'https://web.law.ntpc.gov.tw/Scripts/FLAWDAT0202.aspx?fcode=C0040030',
    ],
  },
  // 市政新聞 2024-11-22。經濟發展局網站從查資料的環境打不開，公告頁沒有親自看過：按鈕連到寫明路徑的市府新聞
  '66000': {
    agency: '臺中市政府',
    announce: '經濟發展局網站的「業務專區 > 市場管理業務 > 公有零售市場管理 > 招商專區」（市府 2024 年 11 月的新聞寫的）。',
    how: '公告期間找市場的現場管理人員，問空攤在哪裡、辦登記。',
    pick: '每次公告保留 5%（至少 1 攤）給身心障礙者和原住民優先登記。',
    links: [{ label: '看市府的說明', url: 'https://www.taichung.gov.tw/2826115/post' }],
    sources: ['https://www.taichung.gov.tw/2826115/post'],
  },
  // 常見問答（2017-05-09 修改）與 2026 年 12 月的空攤公告（新營第一、下營），兩邊寫的一樣，公告多了保證人
  '67000': {
    agency: '臺南市市場處',
    announce: '市場處網站的「公有零售市場攤位申請」，有空攤才公告，時間不固定。',
    who: '已成年、設籍臺南市；一戶限一攤，要有保證人。',
    how: '受理期間內把申請書送到那座市場的管理室，或掛號寄到市場處。',
    bring: '申請書、全戶戶籍謄本、保證人的戶籍謄本（都要 3 個月內的）、營業種類確認表。',
    pick: '只有 1 人申請就直接簽約，2 人以上由市場處通知公開抽籤。',
    links: [{ label: '看空攤公告', url: `${TNMK}News.aspx?n=5465&sms=10212` }],
    sources: [
      `${TNMK}News_Content.aspx?n=5468&s=23552`,
      `${TNMK}News_Content.aspx?n=5465&sms=10212&s=8850804`,
      `${TNMK}News_Content.aspx?n=5465&sms=10212&s=8852142`,
    ],
  },
  // 市場管理業務處理天數（網站 2026-12-25 更新）、應備資料（2025-04-15）；公告地點與抽籤是 2019-11-19 的公告
  '64000': {
    agency: '高雄市政府經濟發展局',
    announce:
      '原則上每 2 個月公告一次、受理 2 週。2019 年那次貼在各區公所、各公有市場的公告欄和經發局網站；' +
      '過了受理期間，網站上不一定找得到。',
    who: '已成年、設籍高雄市；同一戶的親屬一戶一攤為原則。',
    bring: '使用申請書、身分證正反面影本、全部戶籍謄本、攤（鋪）位管制卡 2 份；身心障礙者、原住民另附證明文件影本。',
    pick: '同一攤 2 人以上登記就公開抽籤（2019 年的公告）。',
    transfer:
      '照市場管理處 2025 年 4 月的文件：要成年、設籍高雄市，一戶一攤，軍公教人員不能申請。' +
      '向市場的管理員辦，原本的攤商和接手的人各有要準備的文件。',
    links: [
      { label: '看經發局公告', url: `${KHEDB}News.aspx?n=9A7F03ABA05E4DEF&sms=BE8A73D3A0435784` },
      { label: '看申請要準備的文件', url: `${KHEDB}cp.aspx?n=013DFB9266E07119` },
    ],
    sources: [
      `${KHEDB}cp.aspx?n=36791E24B403DF1D`,
      `${KHEDB}cp.aspx?n=A38EEEA07883DC3D`,
      `${KHEDB}cp.aspx?n=013DFB9266E07119`,
      `${KHEDB}News_Content.aspx?n=9A7F03ABA05E4DEF&sms=BE8A73D3A0435784&s=6C584509EF9F690D`,
      'https://orgws.kcg.gov.tw/001/KcgOrgUploadFiles/334/relfile/69507/136913/f68719c8-ce5d-472e-bc65-6d50be186207.pdf',
    ],
  },
  // 忠貞市場 2025 年 5 月的公告寫「空攤位將另行公告開放申請」，那一次 6 月 13 日收件截止
  '68000': {
    agency: '桃園市政府經濟發展局',
    announce: '有空攤時由經濟發展局公告開放申請，看經發局網站的「最新消息」（例如 2025 年 6 月受理過忠貞市場的空攤）。',
    links: [{ label: '看經發局最新消息', url: 'https://edb.tycg.gov.tw/News.aspx?n=3749&sms=9954' }],
    sources: [
      'https://edb.tycg.gov.tw/News_Content.aspx?n=3749&s=1525358',
      'https://edb.tycg.gov.tw/News_Content.aspx?n=3749&s=1557497',
    ],
  },
  // 2026 年 12 月 14 日的空攤一覽表；零售市場攤鋪位設置及管理辦法第 5 條（2013 年）
  '10017': {
    agency: '基隆市政府',
    announce:
      '產業發展處網站的「空攤一覽表」，寫各市場的空攤數和租金（查的時候是 2026 年 12 月版）。' +
      '沒有寫什麼時候受理，要先打電話問。',
    pick: '保留給身心障礙者的空攤，公開 1 個月沒有人申請，才開放其他人。',
    transfer:
      '照市府的轉讓辦法：要成年、設籍基隆市滿 6 個月，一戶一攤，不能已經在市內的公有市場或攤販集中場租別的攤位。' +
      '契約期限和原本的攤商一樣。',
    links: [{ label: '看空攤一覽表', url: 'https://www.klcg.gov.tw/tw/economy/2646.html' }],
    sources: [
      'https://www.klcg.gov.tw/tw/economy/2646-325641.html',
      'https://exlaw.klcg.gov.tw/LawContent.aspx?id=GL000411',
      'https://exlaw.klcg.gov.tw/LawContent.aspx?id=FL047325',
    ],
  },
  // 113 年第 1、2 次公開招攬公告（2024-03-19、2024-08-22）；評審看第 1 次的結果公告標題
  '10020': {
    agency: '嘉義市政府建設處',
    announce: '建設處網站「市場管理科」的公告。查得到的上一次是 2024 年 8 月，受理 2 週。',
    who: '已成年、設籍嘉義市，在市內的公有市場沒有別的攤位；一戶一攤為限。',
    how: '受理期間內專人送到，或掛號寄到嘉義市政府建設處市場管理科。',
    bring: '申請表、資格切結書、營運計畫書（公告附件有空白表格）。',
    pick: '由市府評審。',
    links: [{ label: '看攤位公告', url: `${CYPW}News.aspx?n=8251&sms=13581` }],
    sources: [
      `${CYPW}News_Content.aspx?n=8251&s=809768`,
      `${CYPW}News_Content.aspx?n=8251&s=814529`,
      `${CYPW}News_Content.aspx?n=8251&s=832389`,
    ],
  },
};
