/**
 * 核對過的政府開放資料集：CSV 匯入選到這些檔案時，資料來源自動填好（src/lib/adminImport.ts knownImportSource）。
 *
 * 為什麼：資料來源選「政府開放資料」一定要填發布機關與網址（場地頁公開的出處與授權標示，伺服器也擋）。
 * 創辦人只用 iPhone，每個檔案都打一次網址很麻煩；2026-12-06 因此改選「管理或主辦單位提供」跳過網址，
 * 那 2 個場地的出處就少了授權標示（政府資料開放授權條款要求標示出處）。
 * 轉檔程式（scripts/data/taichung）產生的匯入檔，檔名一律是資料集名稱，所以用檔名認得出來。
 *
 * - 只放會變成匯入檔名的資料集。內容和轉檔程式的 DATASETS 必須相同，由 scripts/data/taichung/__tests__/drafts.test.ts
 *   檢查（不 import 那支程式：它有一千多行，會被打包進 App）
 * - 新增或修改前先到網址核對資料集名稱、發布機關、授權（政府資料開放授權條款第1版）：這些字會原樣公開在場地頁
 */
export interface KnownOpenDataset {
  /** 資料集名稱（＝匯入檔名去掉 .csv；場地頁出處的名稱） */
  title: string;
  /** 發布機關 */
  publisher: string;
  /** 資料集頁面 */
  url: string;
}

/** 核對日期：2026-12-05（data.gov.tw 的資料集頁） */
export const KNOWN_OPEN_DATASETS: readonly KnownOpenDataset[] = [
  {
    title: '臺中市公有零售市場地址及聯絡電話',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/85003',
  },
  {
    title: '臺中市優良市集獲獎名單',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/146991',
  },
  {
    title: '臺中市公有市場委託經營清冊',
    publisher: '臺中市政府經濟發展局',
    url: 'https://data.gov.tw/dataset/84958',
  },
];
