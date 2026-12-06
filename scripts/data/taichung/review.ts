/**
 * 審核清單（HTML）：創辦人用 iPhone 一個一個看草稿場地，點按鈕用 Apple 地圖確認標記位置，再到 App 匯入。
 * 位置是估計的場地另外一節：寫出怎麼估的、誤差多少，附「看估計的位置」「搜尋名稱」「搜尋地址」，匯入後到 App 確認位置。
 *
 * - 純函式，只 import 型別：Node 直接執行時型別 import 會被拿掉；要顯示的文字都由 drafts.ts 算好放在 build 裡。
 * - 開放資料的每一段文字都經過 escapeHtml：資料是外部來的，裡面的 < 或 " 不能變成標籤或屬性。
 * - 不載入任何外部資源（字型、圖片、程式）：離線也能看，也不會讓別的網站知道誰打開過。
 * - noindex：萬一被放上網，也不要被搜尋引擎收錄（CLAUDE.md §0.2）。
 */
import type { DatasetInfo, DraftBuild, DraftFile, EstimateMethod, VenueGroup, VenueReview } from './drafts';

export interface ReviewMeta {
  /** 產生日期（台灣時間 YYYY-MM-DD） */
  generatedOn: string;
  datasets: readonly DatasetInfo[];
  doorplate: { title: string; publisher: string; url: string; fileName: string; rows: number };
  license: string;
  /** 「要手動新增的場地」清單的檔名 */
  manualListFileName: string;
  /** 估計方式的白話（drafts.ts ESTIMATE_METHOD_LABEL；這個檔案只能 import 型別，由命令列傳進來） */
  estimateMethodLabels: Readonly<Record<EstimateMethod, string>>;
  /** 誤差超過幾公尺算「只知道大概在哪一帶」（drafts.ts COARSE_ESTIMATE_M） */
  coarseEstimateM: number;
}

const ESC: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);
}

/** Apple 地圖：在這個座標放一個標記，標記名稱＝場地名稱 */
export function appleMapsPinUrl(lat: number, lng: number, label: string): string {
  return `https://maps.apple.com/?ll=${lat.toFixed(6)},${lng.toFixed(6)}&q=${encodeURIComponent(label)}`;
}

/** Apple 地圖：用地址或名稱搜尋（估計位置、要手動新增的場地） */
export function appleMapsSearchUrl(query: string): string {
  return `https://maps.apple.com/?q=${encodeURIComponent(query)}`;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fff;--fg:#1c1c1e;--muted:#636366;--card:#f2f2f7;--line:#c7c7cc;--warn-bg:#fff4d6;--warn-fg:#5c4300;--link:#0a5cb8}
@media (prefers-color-scheme:dark){:root{--bg:#000;--fg:#f2f2f7;--muted:#aeaeb2;--card:#1c1c1e;--line:#48484a;--warn-bg:#3a2e00;--warn-fg:#ffd966;--link:#5aa9ff}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.55 -apple-system,BlinkMacSystemFont,"PingFang TC","Noto Sans TC",sans-serif;-webkit-text-size-adjust:100%}
main{max-width:720px;margin:0 auto;padding:16px;overflow-wrap:anywhere}
h1{font-size:1.5rem;margin:0 0 4px}
h2{font-size:1.25rem;margin:32px 0 8px}
h3{font-size:1.1rem;margin:0 0 2px}
p{margin:8px 0}
ol,ul{padding-left:1.4em}
li{margin:4px 0}
a{color:var(--link)}
.card{background:var(--card);border-radius:12px;padding:14px 16px;margin:12px 0;overflow-wrap:anywhere}
.muted,.meta{color:var(--muted);font-size:.92rem}
.id{color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums;margin-right:4px}
dl{display:grid;grid-template-columns:5em 1fr;gap:4px 10px;margin:10px 0 0}
dt{color:var(--muted)}
dd{margin:0}
a.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;margin-top:6px;border:1px solid var(--line);border-radius:10px;text-decoration:none;font-weight:600}
.flags{margin:10px 0 0;padding:8px 12px 8px 30px;background:var(--warn-bg);color:var(--warn-fg);border-radius:8px;font-size:.95rem}
.source{border-left:4px solid var(--line);padding-left:12px;margin:8px 0}
`;

const e = escapeHtml;

/** 公尺數（千分位） */
const meters = (m: number) => `${m.toLocaleString('en-US')} 公尺`;

function datasetLines(d: DatasetInfo): string {
  return `<div class="source">資料來源類型：政府開放資料<br>資料名稱：${e(d.title)}<br>發布單位：${e(d.publisher)}<br>網址：<a href="${e(d.url)}">${e(d.url)}</a></div>`;
}

/** 「1 場地／臺中市….csv」：同名的檔案在不同資料夾（drafts.ts DRAFT_FOLDERS），一定要連資料夾一起寫 */
function filePath(f: DraftFile): string {
  return `${f.folder}／${f.fileName}`;
}

function fileBlock(f: DraftFile): string {
  const count = f.rows.length - 1;
  const what = f.kind === 'sessions' ? `營業時段 ${count} 筆` : `場地 ${count} 個`;
  return `<li><strong>${e(filePath(f))}</strong>（${what}）${datasetLines(f.dataset)}</li>`;
}

/** 位置那一列：確切座標、估計的位置、沒有座標三種 */
function locationCell(r: VenueReview): string {
  const v = r.venue;
  if (r.located) {
    const how = r.located.address ? `${r.locateLabel ?? ''}（用「${r.located.address.text}」換的）` : (r.locateLabel ?? '');
    return `${e(how)}<br><a class="btn" href="${e(appleMapsPinUrl(r.located.lat, r.located.lng, v.name))}">在 Apple 地圖看標記</a>`;
  }
  const searchName = `<a class="btn" href="${e(appleMapsSearchUrl(`臺中市${v.district ?? ''} ${v.name}`))}">在 Apple 地圖搜尋名稱</a>`;
  const searchAddress = r.address
    ? `<a class="btn" href="${e(appleMapsSearchUrl(r.address))}">在 Apple 地圖搜尋地址</a>`
    : '';
  if (r.estimate) {
    const est = r.estimate;
    return (
      `${e(`${r.locateLabel ?? '估計的位置'}：${est.basis}。誤差約 ${meters(est.errorM)}`)}` +
      `<br><a class="btn" href="${e(appleMapsPinUrl(est.lat, est.lng, v.name))}">在 Apple 地圖看估計的位置</a> ${searchName} ${searchAddress}`
    );
  }
  const query = r.address || `${v.district ?? ''}${v.name}`;
  return `沒有座標<br><a class="btn" href="${e(appleMapsSearchUrl(query))}">在 Apple 地圖搜尋地址</a>`;
}

function venueCard(r: VenueReview, file: DraftFile | null, datasets: readonly DatasetInfo[]): string {
  const v = r.venue;
  const rows: string[] = [];
  const row = (label: string, html: string) => rows.push(`<dt>${e(label)}</dt><dd>${html}</dd>`);
  row('地址', r.address ? e(r.address) : '<span class="muted">（沒有）</span>');
  if (v.phone) row('電話', e(v.phone));
  if (v.aliases.length > 0) row('別名', e(v.aliases.join('、')));
  if (r.sessionText && r.session?.ok) {
    const note = r.session.session.note;
    row('營業時段', e(r.sessionText) + (note ? `<br><span class="muted">備註：${e(note)}</span>` : ''));
  }
  row('位置', locationCell(r));
  const titles = v.sources.map((k) => datasets.find((d) => d.key === k)?.title ?? k);
  row('出現在', e(titles.join('、')));
  if (file) row('匯入檔', e(filePath(file)));
  const flags = r.flags.length > 0 ? `<ul class="flags">${r.flags.map((f) => `<li>${e(f)}</li>`).join('')}</ul>` : '';
  const legal = v.legalBasis ? `合法性：${v.legalBasis}` : '合法性：未查證';
  return `<article class="card" id="${e(v.id)}"><h3><span class="id">${e(v.id)}</span>${e(v.name)}</h3><p class="meta">${e(`${v.venueKind}・${legal}・${v.district ?? '行政區不明'}`)}</p><dl>${rows.join('')}</dl>${flags}</article>`;
}

/** 一個資料夾的檔案的場地卡片（照檔案分節） */
function fileSections(build: DraftBuild, files: readonly DraftFile[], pool: readonly VenueReview[], meta: ReviewMeta): string[] {
  return files.map((f) => {
    const cards = f.venueIds
      .map((id) => pool.find((r) => r.venue.id === id))
      .filter((r): r is VenueReview => r !== undefined)
      .map((r) => venueCard(r, f, meta.datasets));
    return `<h2>${e(filePath(f))}（${cards.length} 個）</h2>${cards.join('')}`;
  });
}

/** 整頁 HTML */
export function renderReviewHtml(build: DraftBuild, meta: ReviewMeta): string {
  const s = build.stats;
  const filesOf = (group: VenueGroup, kind: DraftFile['kind']) =>
    build.files.filter((f) => f.group === group && f.kind === kind);
  const venueFiles = filesOf('located', 'venues');
  const sessionFiles = filesOf('located', 'sessions');
  const estimatedVenueFiles = filesOf('estimated', 'venues');
  const estimatedSessionFiles = filesOf('estimated', 'sessions');
  const manualSessionFiles = filesOf('manual', 'sessions');
  const flagged = build.reviews.filter((r) => r.flags.length > 0).length;
  const coarse = build.estimated.filter((r) => r.estimate?.coarse);
  const methods = (Object.keys(s.byEstimateMethod) as EstimateMethod[])
    .filter((k) => s.byEstimateMethod[k] > 0)
    .map((k) => `${meta.estimateMethodLabels[k]} ${s.byEstimateMethod[k]}`)
    .join('、');
  const venueLink = (r: VenueReview) => `<a href="#${e(r.venue.id)}">${e(r.venue.id)} ${e(r.venue.name)}</a>`;

  const parts: string[] = [];
  parts.push(
    `<h1>臺中市場地草稿</h1><p class="muted">由臺中市政府開放資料轉出（${e(meta.generatedOn)}）。這些檔案還沒有匯入，正式資料庫沒有任何變動。</p>` +
      `<p>匯入檔分在${e([...new Set(build.files.map((f) => `「${f.folder}」`))].join(''))}資料夾，編號就是匯入的順序。收到的是 zip 檔的話，在「檔案」App 點一下就會解開成資料夾。</p>`,
  );
  const sessionExtras = [
    s.sessionsForEstimated > 0 ? `另 ${s.sessionsForEstimated} 筆是估計位置的場地的（估計位置的場地匯入後再匯入）` : '',
    s.sessionsForManual > 0 ? `另 ${s.sessionsForManual} 筆等手動新增場地後再匯入` : '',
  ].filter((x) => x !== '');
  parts.push(
    `<div class="card"><p><strong>共 ${s.venues} 個場地</strong></p><ul>` +
      `<li>有座標、可以直接匯入：${s.located} 個（門牌完全相符 ${s.byMethod.doorplate_exact}、門牌主號相符 ${s.byMethod.doorplate_base}、觀光景點座標 ${s.byMethod.tourist_spot}）</li>` +
      (s.estimated > 0
        ? `<li>門牌對不到、位置是估計的：${s.estimated} 個（用${e(methods)}）。匯入後標「位置要確認」，在 App 確認位置之前不能發佈` +
          (coarse.length > 0
            ? `；其中 ${coarse.length} 個只知道大概在哪一帶（誤差超過 ${meters(meta.coarseEstimateM)}）：${coarse.map(venueLink).join('、')}`
            : '') +
          '</li>'
        : '') +
      (s.manual > 0 ? `<li>沒有座標、要在 App 手動新增：${s.manual} 個</li>` : '') +
      `<li>營業時段：${s.sessions} 筆可以匯入${sessionExtras.length > 0 ? `，${sessionExtras.join('，')}` : ''}${s.sessionProblems > 0 ? `；${s.sessionProblems} 個場地的營業時間看不懂，沒有放進去` : ''}</li>` +
      `<li>有 ${flagged} 個有座標的場地有「要看的地方」（黃底），匯入前請先看過</li>` +
      (build.excluded.length > 0 ? `<li>沒有放進來：${build.excluded.length} 個（已停業，見最後）</li>` : '') +
      (build.unreadable.length > 0
        ? `<li>原始資料有壞掉的字、沒有用：${build.unreadable.length} 筆（見最後，要看同一個場地是不是已經在清單裡）</li>`
        : '') +
      `</ul></div>`,
  );

  const steps: string[] = [];
  steps.push(
    // 資料來源由 App 認檔名自動填好（src/constants/openDataSources.ts，2026-12-06 起）；下面照樣列出，讓創辦人對得起來
    `<li>管理首頁 →「CSV 匯入」→ 選「場地」，依序選下面${venueFiles.length > 1 ? ` ${venueFiles.length} ` : ''}個檔案匯入。資料來源 App 會自動填好（畫面寫「已經自動填好」，內容和下面一樣），直接按「開始匯入」：<ul>${venueFiles.map(fileBlock).join('')}</ul></li>`,
  );
  if (sessionFiles.length > 0) {
    // 2026-12-06 創辦人先匯入營業時段，場地還沒建立，全部「找不到場地」
    steps.push(
      `<li>場地${venueFiles.length > 1 ? '檔全部' : ''}匯入完成後，才選「營業時段」匯入（營業時段是用場地名稱對到場地，場地還沒匯入會全部失敗）：<ul>${sessionFiles.map(fileBlock).join('')}</ul></li>`,
    );
  }
  if (estimatedVenueFiles.length > 0) {
    // 匯入前的檢查與匯入結果的說法照 App（src/lib/importVenueCsv.ts、src/components/admin/ImportResultView.tsx）。
    // 檢查是一個檔案一個檔案做的，數字是那個檔案的列數，不是全部估計位置的場地數（寫總數會讓人以為少匯入了）
    const firstEstimatedCount = (estimatedVenueFiles[0]?.rows.length ?? 1) - 1;
    const estimatedCheck =
      estimatedVenueFiles.length === 1
        ? `匯入前的檢查會寫「${firstEstimatedCount} 列的位置是估計的」，這是正常的`
        : `匯入前的檢查會寫「${firstEstimatedCount} 列的位置是估計的」這類提醒（數字和檔名後面的場地數一樣），這是正常的`;
    steps.push(
      `<li>位置是估計的場地：一樣選「場地」，依序匯入下面的檔案。${estimatedCheck}：<ul>${estimatedVenueFiles.map(fileBlock).join('')}</ul></li>`,
    );
    if (estimatedSessionFiles.length > 0) {
      steps.push(
        `<li>估計位置的場地匯入完成後，再選「營業時段」匯入：<ul>${estimatedSessionFiles.map(fileBlock).join('')}</ul></li>`,
      );
    }
    // 按鈕名稱照 App（ESTIMATED_VENUES_LINK_LABEL、VenueLocationCard）。
    // 不教「Apple 地圖分享 → 拷貝 → 貼上座標」：分享地點拷貝到的可能是不含座標的短網址（沒在實機驗證過），貼上會失敗
    steps.push(
      '<li>確認估計的位置（確認之前不能發佈，一次發佈的清單裡也勾不了）：匯入結果或管理首頁按「看位置要確認的場地」，一個一個打開，到「位置」：<ul>' +
        '<li>先用下面卡片的「在 Apple 地圖搜尋名稱」（或打電話問），找到場地真正的位置。</li>' +
        '<li>位置不對：按「改位置」，把地圖放大，在場地真正的位置點一下（照畫面上的說明存好）。</li>' +
        '<li>看過地圖、位置確實沒錯：按「位置沒錯」。</li>' +
        (coarse.length > 0 ? `<li>${coarse.length} 個只知道大概在哪一帶（卡片寫「估計的範圍很大」），一定要改位置。</li>` : '') +
        '</ul></li>',
    );
  }
  if (build.manual.length > 0) {
    // 「新增場地」表單沒有別名欄、而且一定要選確認方式（src/components/admin/NewVenueFormView.tsx）：
    // 開放資料是幾年前的，不能當成「官方公告」確認，所以先打電話再建立。
    steps.push(
      `<li>「要手動新增的場地」（${build.manual.length} 個，清單在最後，也在「${e(meta.manualListFileName)}」）用 App 的「新增場地」一個一個建立：<ul>` +
        '<li>先打電話確認還有在營業（順便問管理單位的名稱），確認方式選「電話確認」，狀態選「存草稿」。</li>' +
        '<li>場地名稱照卡片一字不差地打：營業時段是用名稱和行政區對到場地的，名稱不一樣就對不上。類型、合法性依據、地址、電話也照卡片填。</li>' +
        '<li>位置：按卡片的「在 Apple 地圖搜尋地址」找到場地，再到 App 的地圖點同一個位置（先放大地圖）；或按「貼上座標」，貼上從 Google 地圖複製的座標。</li>' +
        '<li>別名建立後到場地管理頁的「別名與簡介」補。</li>' +
        `</ul>${manualSessionFiles.length > 0 ? `都建立好再匯入營業時段：<ul>${manualSessionFiles.map(fileBlock).join('')}</ul>` : ''}</li>`,
    );
  }
  // 按鈕名稱照 App（VenueStatusCard「發佈這個場地」、匯入結果的「確認資料仍正確」、修改表單「修改基本資料」）
  steps.push(
    '<li>匯入的場地都是草稿、待驗證，App 上還看不到。一個一個打電話確認：內容沒錯就在場地管理頁按「確認資料仍正確」，有錯就修改；' +
      '順便問管理單位的名稱，用「修改基本資料」補上。確認過再按「發佈這個場地」。</li>',
  );
  // 1、2 和估計位置之前的版本一樣：已經匯入過的再匯入一次，伺服器會擋下同名的（疑似重複），但每一列都會出現在結果裡
  const already =
    estimatedVenueFiles.length > 0 && venueFiles.length > 0
      ? `<p>已經照之前的審核清單匯入過${e([...new Set([...venueFiles, ...sessionFiles].map((f) => `「${f.folder}」`))].join(''))}的話，這些不要再匯入（再匯入一次不會多出重複的場地，但每一列都會顯示疑似重複或失敗），直接從「${e(estimatedVenueFiles[0]?.folder ?? '')}」開始。</p>`
      : '';
  parts.push(`<h2>怎麼匯入</h2>${already}<ol>${steps.join('')}</ol>`);

  parts.push(...fileSections(build, venueFiles, build.reviews, meta));

  if (estimatedVenueFiles.length > 0) {
    parts.push(
      `<h2>位置是估計的場地（${build.estimated.length} 個）</h2><p class="muted">門牌資料對不到這些地址（路口、某某路旁、只有路名或里名、門牌資料沒有那一號），位置是用附近的門牌估計的。卡片寫了怎麼估的、誤差大概多少；匯入後在 App 確認位置之前不能發佈（步驟見上面「怎麼匯入」）。</p>`,
    );
    parts.push(...fileSections(build, estimatedVenueFiles, build.estimated, meta));
  }

  if (build.manual.length > 0) {
    parts.push(
      `<h2>要手動新增的場地（${build.manual.length} 個）</h2><p class="muted">附近的門牌也估計不出位置，要在 App 用「新增場地」建立（步驟見上面「怎麼匯入」）。</p>` +
        build.manual.map((r) => venueCard(r, null, meta.datasets)).join(''),
    );
  }

  if (build.excluded.length > 0) {
    parts.push(
      `<h2>沒有放進來的（${build.excluded.length} 個）</h2><ul>${build.excluded
        .map((x) => `<li>${e(x.name)}（${e(x.district ?? '行政區不明')}）：${e(x.reason)}</li>`)
        .join('')}</ul>`,
    );
  }

  if (build.unreadable.length > 0) {
    // 名稱照原文顯示（壞掉的字在 iPhone 上是一個黑色菱形問號），讓人看得出是哪個場地、哪裡壞掉
    const title = (k: string) => meta.datasets.find((d) => d.key === k)?.title ?? k;
    parts.push(
      `<h2>原始資料有壞掉的字、沒有用的（${build.unreadable.length} 筆）</h2>` +
        '<p class="muted">市府的檔案裡這幾筆有讀不懂的字（檔案被截斷或有亂碼）。為了不讓錯字進 App，這幾筆沒有用。' +
        '同一個場地如果已經在上面的清單裡（別的資料集或別的年度有它），就不用管；不在的話，請電話確認後用「新增場地」建立。</p>' +
        `<ul>${build.unreadable
          .map(
            (u) =>
              `<li>「${e(title(u.source))}」第 ${u.index} 筆：${e(u.name)}（${e(u.district ?? '行政區不明')}），${e(u.columns.join('、'))}有壞掉的字</li>`,
          )
          .join('')}</ul>`,
    );
  }

  const sources = meta.datasets
    .map((d) => `<li><a href="${e(d.url)}">${e(d.title)}</a>（${e(d.publisher)}）：${e(d.role)}</li>`)
    .join('');
  parts.push(
    `<h2>資料來源與授權</h2><ul>${sources}<li><a href="${e(meta.doorplate.url)}">${e(meta.doorplate.title)}</a>（${e(meta.doorplate.publisher)}）：用門牌換座標、估計對不到門牌的位置（${e(meta.doorplate.fileName)}，${meta.doorplate.rows.toLocaleString('en-US')} 筆）</li></ul><p class="muted">以上資料皆依${e(meta.license)}使用。資訊僅供參考，擺攤前請向主管機關或管理單位確認。</p>`,
  );

  return `<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>臺中市場地草稿審核</title><style>${STYLE}</style></head><body><main>${parts.join('\n')}</main></body></html>\n`;
}
