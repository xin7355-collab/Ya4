/**
 * 正式資料的網頁版（ADR-0022）公開了沒。整個開關就是這一行：
 * - null＝還沒公開。Pages 只發佈示意版，分享文字不附網頁連結
 * - 公開時改成 'https://xin7355-collab.github.io/Ya4/app/'（結尾要有斜線）。之後 Pages 會多發佈一份正式版，
 *   分享文字也會附上那個場地的網頁連結
 *
 * 公開要創辦人決定，而且隱私權政策、內容政策要先填好營運者名稱與聯絡 Email：
 * 還有「待補」時，scripts/app/web-live/switch.sh 會讓發佈停下來。
 */
export const WEB_LIVE_URL: string | null = null;
