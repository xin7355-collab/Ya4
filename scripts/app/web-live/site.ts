/**
 * 正式資料的網頁版（ADR-0022）用到的 HTML：場地頁貼到 LINE 的預覽、找不到的網址怎麼回到 App。
 * 純函式；讀寫檔案在 assembleSite.ts。
 *
 * GitHub Pages 一個 repo 只有一個網站，示意版和正式版要放在一起發佈：
 *   /Ya4/                     示意版（網頁預覽）、隱私權政策、內容政策、iPhone 入口頁
 *   /Ya4/404.html             找不到的網址都由它接手（GitHub Pages 只認最上層這一個）
 *   /Ya4/app/                 正式版
 *   /Ya4/app/venue/<短代碼>/   每個場地一頁：貼到 LINE 會出現場地名稱與重點，點開就是正式版的那一頁
 *   /Ya4/app/data/            資料檔（dataFiles.ts）
 */

export interface PageHead {
  title: string;
  description: string;
  /** 這一頁的完整網址 */
  url: string;
  /** 預覽圖的完整網址 */
  image: string;
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** 場地名稱與說明是資料：放進 HTML 前先把符號換掉，才不會被當成標籤 */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** 在 </head> 前面加內容。用函式取代：字串裡的 $& 這類寫法不會被當成特殊符號 */
function beforeHeadEnd(html: string, content: string): string {
  if (html.split('</head>').length !== 2) throw new Error('網頁的 <head> 和預期的不一樣，沒辦法加內容');
  return html.replace('</head>', () => `${content}\n  </head>`);
}

/** 打包出來的 index.html → 一頁的標題與連結預覽（LINE 讀的是 og:），加入主畫面時用的圖示與名稱 */
export function withPageHead(html: string, head: PageHead): string {
  if ((html.match(/<title>[^<]*<\/title>/g) ?? []).length !== 1) throw new Error('網頁的 <title> 和預期的不一樣');
  const meta = (attribute: string, name: string, content: string) =>
    `<meta ${attribute}="${name}" content="${escapeHtml(content)}" />`;
  return beforeHeadEnd(
    html.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(head.title)}</title>`),
    [
      '',
      meta('name', 'description', head.description),
      meta('property', 'og:type', 'website'),
      meta('property', 'og:site_name', '攤販人生'),
      meta('property', 'og:locale', 'zh_TW'),
      meta('property', 'og:title', head.title),
      meta('property', 'og:description', head.description),
      meta('property', 'og:url', head.url),
      meta('property', 'og:image', head.image),
      `<link rel="apple-touch-icon" href="${escapeHtml(head.image)}" />`,
      meta('name', 'apple-mobile-web-app-title', '攤販人生'),
    ].join('\n    '),
  );
}

/**
 * 最上層的 404.html：網址在正式版底下的（例如重新整理 /Ya4/app/county/63000），轉到正式版的首頁，
 * 原本的網址放在 ?to= 帶過去。其他網址照舊由示意版自己開。
 */
export function withHandOff(html: string, appPath: string): string {
  return beforeHeadEnd(
    html,
    `
    <script>
      (function (app, here) {
        if (here.pathname.indexOf(app) !== 0 || here.pathname === app) return;
        here.replace(app + '?to=' + encodeURIComponent(here.pathname.slice(app.length) + here.search + here.hash));
      })(${JSON.stringify(appPath)}, window.location);
    </script>`,
  );
}

/**
 * 正式版的首頁：把 ?to= 還原成原本的網址，App 的程式載入後就直接開那一頁。
 * 前面固定接正式版的路徑，所以只會留在自己的網站裡；看不懂的就開首頁。
 */
export function withRestore(html: string, appPath: string): string {
  return beforeHeadEnd(
    html,
    `
    <script>
      (function (app, here) {
        var to = /[?&]to=([^&]*)/.exec(here.search);
        if (!to) return;
        var path = '';
        try {
          path = decodeURIComponent(to[1]);
        } catch (error) {
          path = '';
        }
        window.history.replaceState(null, '', app + path.replace(/^[/\\\\]+/, ''));
      })(${JSON.stringify(appPath)}, window.location);
    </script>`,
  );
}
