/**
 * 全國轉檔的審核紀錄（Markdown；寫在輸出資料夾，不進 repo）。
 *
 * 寫入正式資料庫之前，人要看得到：每份資料集讀了幾列、哪些不收（為什麼）、哪些合在一起（會不會合錯）、
 * 哪些換不到座標（要手動）、伺服器判的區和資料上的區不同的場地。build-national.gen.ts 另外在畫面上
 * 印出只有數字的摘要。
 */
import {
  type CountyContext,
  type MergeResult,
  type NationalFile,
  type NationalOutcome,
  type ReadNote,
  type Skipped,
  NATIONAL_FOLDERS,
} from './national';
import { isPinned } from './pins';
import { type ToiletResult, TOILET_SOURCE } from './toilets';

export interface DatasetRead {
  id: string;
  title: string;
  encoding: string;
  records: number;
  candidates: number;
  skipped: number;
}

export interface ReviewInput {
  ctx: CountyContext;
  today: string;
  reads: readonly DatasetRead[];
  merged: MergeResult;
  outcomes: readonly NationalOutcome[];
  files: readonly NationalFile[];
  skipped: readonly Skipped[];
  notes: readonly ReadNote[];
  /**
   * lostChars：有「?」的行數。門牌檔把少數罕用字寫成「?」（data.gov.tw 品質檢測的副本：臺東「土坂村」變「土?村」；
   * 縣府的原檔也有：金門 643 行、南投 8 行），
   * 地址不會有「?」，所以這些行的路名、村里對不到；要說出來，不要默默少對到。
   */
  doorplate: { rows: number; skipped: number; noVillageColumn: boolean; lostChars: number } | null;
  /**
   * 公廁資料（沒有門牌檔的縣市；toilets.ts）：讀了幾頁、這個縣市幾間（不收幾間：區碼不對、座標不在那一區）、
   * 分成幾組，每個場地的比對結果（場地編號 → 結果）。沒有用是 null
   */
  toilets: { pages: number; records: number; skipped: number; groups: number; results: ReadonlyMap<string, ToiletResult> } | null;
  /**
   * 標定檔（pins.ts；VL_NAT_PINS）有幾個點。給了標定檔就只輸出標定的場地（其他場地之前的轉檔已經寫入），
   * 審核紀錄要講清楚，不然看到「輸出 2 份 CSV」會以為少了。沒有給是 null（舊的呼叫不用改）
   */
  pins?: { count: number } | null;
}

/** 表格的一格：| 和換行會弄壞表格 */
function cellText(s: string | null | undefined): string {
  return (s ?? '').replace(/\|/g, '／').replace(/\s*\r?\n\s*/g, ' ').trim() || '－';
}

function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  if (rows.length === 0) return ['（沒有）'];
  return [
    `| ${header.join(' | ')} |`,
    `|${header.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${r.map(cellText).join(' | ')} |`),
  ];
}

const METHOD_LABEL: Readonly<Record<string, string>> = {
  dataset: '資料集座標',
  doorplate_exact: '門牌',
  doorplate_base: '主號門牌',
  toilet: '公廁資料',
};

const TIER_LABEL: Readonly<Record<string, string>> = {
  name_address: '名稱＋地址',
  address: '只有地址',
  name: '只有名稱',
};

const ESTIMATE_LABEL: Readonly<Record<string, string>> = {
  toilet: '公廁資料，',
  pin: '底圖標定，',
};

function placeText(o: NationalOutcome): string {
  if (o.located) return METHOD_LABEL[o.located.method] ?? o.located.method;
  if (o.estimate) return `估計（${ESTIMATE_LABEL[o.estimate.method] ?? ''}誤差約 ${o.estimate.errorM} 公尺）`;
  return `手動：${o.reason ?? ''}`;
}

export function reviewMarkdown(input: ReviewInput): { markdown: string; summary: string[] } {
  const { ctx, outcomes, merged } = input;
  const count = (g: NationalOutcome['group']) => outcomes.filter((o) => o.group === g).length;
  const byMethod = (m: string) => outcomes.filter((o) => o.group === 'located' && o.located?.method === m).length;
  const sessionRows = (folder: string) =>
    input.files.filter((f) => f.folder === folder).reduce((n, f) => n + f.rows.length - 1, 0);
  const located = count('located');
  const estimated = count('estimated');
  const manual = count('manual');
  const sessionsLocated = sessionRows(NATIONAL_FOLDERS.locatedSessions);
  const sessionsEstimated = sessionRows(NATIONAL_FOLDERS.estimatedSessions);
  const pinnedOutcomes = outcomes.filter(isPinned);
  const pinned = pinnedOutcomes.length;

  const summary = [
    ...input.reads.map((r) => `${r.id}：${r.records} 列，收 ${r.candidates}、不收 ${r.skipped}`),
    `合併後 ${merged.venues.length} 個場地：確切位置 ${located}、估計位置 ${estimated}、要手動 ${manual}`,
    ...(input.toilets
      ? [
          `公廁資料：${input.toilets.records} 間、${input.toilets.groups} 組；確切位置 ${byMethod('toilet')}、估計位置 ${
            outcomes.filter((o) => o.group === 'estimated' && o.estimate?.method === 'toilet').length
          }`,
        ]
      : []),
    ...(input.pins ? [`標定檔 ${input.pins.count} 個點：底圖標定 ${pinned} 個場地（只輸出這些）`] : []),
    `營業時段：確切位置的場地 ${sessionsLocated} 筆、估計位置的場地 ${sessionsEstimated} 筆`,
    `只補資料、沒對上的 ${merged.unmatched.length} 筆；輸出 ${input.files.length} 份 CSV`,
  ];

  const districtDiff = outcomes.filter((o) => o.serverDistrict && o.venue.district && o.serverDistrict !== o.venue.district);
  const multi = merged.venues.filter((v) => v.datasets.length > 1);
  const toilets = input.toilets;
  const toiletEstimated = outcomes.filter((o) => o.group === 'estimated' && o.estimate?.method === 'toilet').length;
  const toiletRows = toilets
    ? outcomes.flatMap((o) => {
        const r = toilets.results.get(o.venue.id);
        if (!r?.match) return [];
        const used = o.located?.method === 'toilet' || o.estimate?.method === 'toilet';
        const result = !used
          ? `沒用（${placeText(o)}）`
          : r.located
            ? '確切位置'
            : `估計（誤差約 ${r.estimate?.errorM ?? '?'} 公尺）`;
        return [
          [
            o.venue.id,
            o.venue.name,
            o.serverDistrict ?? r.match.district,
            TIER_LABEL[r.match.tier] ?? r.match.tier,
            result,
            r.match.groups.map((g) => `${g.place}（${g.points.length} 間）`).join('、'),
            `${Math.round(r.match.spreadM)} 公尺`,
            r.match.address,
          ],
        ];
      })
    : [];
  const lines: string[] = [
    `# ${ctx.name}轉檔審核紀錄（${input.today}）`,
    '',
    '## 數字',
    '',
    ...input.reads.map(
      (r) => `- ${r.title}（${r.id}，${r.encoding}）：${r.records} 列，收 ${r.candidates}、不收 ${r.skipped}`,
    ),
    `- 合併後 ${merged.venues.length} 個場地；只補資料、沒對上的 ${merged.unmatched.length} 筆（沒有新增）`,
    `- 確切位置 ${located}（資料集座標 ${byMethod('dataset')}、門牌 ${byMethod('doorplate_exact')}、主號門牌 ${byMethod('doorplate_base')}、公廁資料 ${byMethod('toilet')}）、估計位置 ${estimated}（公廁資料 ${toiletEstimated}${pinned > 0 ? `、底圖標定 ${pinned}` : ''}）、要手動 ${manual}`,
    `- 營業時段：確切位置的場地 ${sessionsLocated} 筆、估計位置的場地 ${sessionsEstimated} 筆`,
    doorplateLine(input.doorplate),
    ...(toilets
      ? [
          `- ${TOILET_SOURCE.title}（${TOILET_SOURCE.publisher}；${TOILET_SOURCE.url}）讀了 ${toilets.pages} 頁：${ctx.name} ${toilets.records.toLocaleString('en-US')} 間（不收 ${toilets.skipped.toLocaleString('en-US')} 間：區碼不對或座標不在那一區），分成 ${toilets.groups.toLocaleString('en-US')} 組`,
        ]
      : []),
    '',
    ...(toilets
      ? [
          '## 用公廁資料定位的場地',
          '',
          '名稱＋地址、只有地址（公廁看得出是市場），而且對到的公廁彼此在 100 公尺內：確切位置；只有名稱、或彼此太遠：估計位置（對照底圖確認後才發佈）。',
          '',
          ...table(['編號', '名稱', '區', '怎麼對上', '結果', '對到的公廁', '彼此相距', '用的地址'], toiletRows),
          '',
        ]
      : []),
    ...(input.pins
      ? [
          '## 底圖標定的場地（標定檔）',
          '',
          `標定檔 ${input.pins.count} 個點，對到 ${pinned} 個場地。只輸出這些場地（其他場地之前的轉檔已經寫入）；寫入後先是「位置要確認」，下一包用同一個點和依據確認並發佈（位置確認.json）。`,
          '',
          ...table(
            ['編號', '名稱', '區', '誤差', '依據'],
            pinnedOutcomes.map((o) => [
              o.venue.id,
              o.venue.name,
              o.serverDistrict ?? '',
              `${o.estimate?.errorM ?? '?'} 公尺`,
              o.estimate?.basis ?? '',
            ]),
          ),
          '',
        ]
      : []),
    '## 要手動（沒有寫入）',
    '',
    ...table(
      ['編號', '名稱', '區', '地址', '原因', '資料集'],
      outcomes
        .filter((o) => o.group === 'manual')
        .map((o) => [
          o.venue.id,
          o.venue.name,
          o.venue.district ?? '',
          o.venue.addresses.join('／'),
          o.reason ?? '',
          o.venue.datasets.join('、'),
        ]),
    ),
    '',
    '## 伺服器判的區和資料上的區不同（營業時段照伺服器的區）',
    '',
    ...table(
      ['編號', '名稱', '資料上的區', '伺服器判的區', '位置'],
      districtDiff.map((o) => [o.venue.id, o.venue.name, o.venue.district ?? '', o.serverDistrict ?? '', placeText(o)]),
    ),
    '',
    '## 不收的列',
    '',
    ...table(
      ['資料集', '名稱', '原因'],
      input.skipped.map((s) => [s.dataset, s.name, s.reason]),
    ),
    '',
    '## 讀資料時的備註',
    '',
    ...table(
      ['資料集', '名稱', '備註'],
      input.notes.map((n) => [n.dataset, n.name, n.note]),
    ),
    '',
    '## 只補資料、沒對上的（沒有新增）',
    '',
    ...table(
      ['資料集', '名稱', '區', '地址'],
      merged.unmatched.map((c) => [c.dataset, c.name, c.district ?? '', c.address]),
    ),
    '',
    '## 合併了兩份以上資料集的場地（看看有沒有合錯）',
    '',
    ...table(
      ['編號', '名稱', '區', '資料集', '別名', '地址候選'],
      multi.map((v) => [v.id, v.name, v.district ?? '', v.datasets.join('、'), v.aliases.join('、'), v.addresses.join('／')]),
    ),
    '',
    '## 全部場地',
    '',
    ...table(
      ['編號', '名稱', '類型', '合法性', '區', '位置', '時段', '電話', '別名'],
      outcomes.map((o) => [
        o.venue.id,
        o.venue.name,
        o.venue.kind,
        o.venue.legal,
        o.serverDistrict ?? o.venue.district ?? '',
        placeText(o),
        o.venue.sessions.map((s) => `${s.sessionType} ${s.recurrence} ${s.opensAt}–${s.closesAt}${s.note ? `（${s.note}）` : ''}`).join('；'),
        o.venue.phone ?? '',
        o.venue.aliases.join('、'),
      ]),
    ),
    '',
    '## 輸出的檔案',
    '',
    ...input.files.map((f) => `- ${f.folder}/${f.fileName}：${f.rows.length - 1} 列（${f.source.publisher}；${f.source.url}）`),
    '',
  ];
  return { markdown: lines.join('\n'), summary };
}

/** 門牌檔那一行（沒有門牌檔的縣市寫「沒有門牌檔」） */
function doorplateLine(d: ReviewInput['doorplate']): string {
  if (!d) return '- 沒有門牌檔（下載不到或沒有這份資料），座標用公廁資料';
  return `- 門牌檔讀了 ${d.rows.toLocaleString('en-US')} 列（略過 ${d.skipped.toLocaleString('en-US')} 列）${d.noVillageColumn ? '；沒有村里欄' : ''}${
    d.lostChars > 0 ? `；${d.lostChars.toLocaleString('en-US')} 行有罕用字被寫成「?」，那些路與村里的門牌對不到` : ''
  }`;
}
