#!/usr/bin/env node
/**
 * 攤販人生 — 地圖資產產生器 (build-time only, never runs in the app)
 *
 * 來源：taiwan-atlas@2021.9.20（內政部國土測繪中心「鄉鎮市區界線(TWD97經緯度)」衍生之 TopoJSON，MIT）
 *       原始資料授權：政府資料開放授權條款－第1版（須標示來源）
 *
 * 產出：
 *   assets/maps/taiwan.json                 全台縣市 SVG 路徑（含金門、馬祖插圖框）
 *   assets/maps/counties/<countyCode>.json  各縣市鄉鎮市區 SVG 路徑（22 檔，App 端延遲載入）
 *   assets/maps/index.ts                    延遲 require 對照表（Metro 只在呼叫時才解析 JSON）
 *   supabase/seed/01_admin_areas.sql        counties / districts 主檔＋簡化邊界（PostGIS 自動判定行政區用）
 *
 * 執行：npm run map:build
 *
 * 設計原則：
 *   - 只做「示意級」精度（SVG 互動選區用），不可拿來做法律/地籍用途。
 *   - 座標交換一律 WGS84 (EPSG:4326)，SVG 為 Mercator 投影後的平面座標。
 *   - 金門、連江（馬祖）離本島過遠，全台圖以插圖框 (inset) 呈現；烏坵另設小插圖框。
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topoClient from 'topojson-client';
import * as topoSimplify from 'topojson-simplify';
import { geoMercator, geoPath, geoBounds, geoCentroid, geoArea } from 'd3-geo';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PKG = 'taiwan-atlas';
const SOURCE_VERSION = require(`${SOURCE_PKG}/package.json`).version;
const SOURCE_ATTRIBUTION = '內政部國土測繪中心 鄉鎮市區界線(TWD97經緯度)，政府資料開放授權條款第1版；經 taiwan-atlas 轉製';

// ---------- 官方縣市主檔（內政部行政區代碼；名稱採官方「臺」字） ----------
/** @type {Record<string, {name:string, shortName:string, nameEn:string, region:'north'|'central'|'south'|'east'|'islands', sort:number}>} */
const COUNTY_META = {
  '63000': { name: '臺北市', shortName: '台北', nameEn: 'Taipei City', region: 'north', sort: 1 },
  '65000': { name: '新北市', shortName: '新北', nameEn: 'New Taipei City', region: 'north', sort: 2 },
  '10017': { name: '基隆市', shortName: '基隆', nameEn: 'Keelung City', region: 'north', sort: 3 },
  '68000': { name: '桃園市', shortName: '桃園', nameEn: 'Taoyuan City', region: 'north', sort: 4 },
  '10018': { name: '新竹市', shortName: '新竹市', nameEn: 'Hsinchu City', region: 'north', sort: 5 },
  '10004': { name: '新竹縣', shortName: '新竹縣', nameEn: 'Hsinchu County', region: 'north', sort: 6 },
  '10002': { name: '宜蘭縣', shortName: '宜蘭', nameEn: 'Yilan County', region: 'north', sort: 7 },
  '10005': { name: '苗栗縣', shortName: '苗栗', nameEn: 'Miaoli County', region: 'central', sort: 8 },
  '66000': { name: '臺中市', shortName: '台中', nameEn: 'Taichung City', region: 'central', sort: 9 },
  '10007': { name: '彰化縣', shortName: '彰化', nameEn: 'Changhua County', region: 'central', sort: 10 },
  '10008': { name: '南投縣', shortName: '南投', nameEn: 'Nantou County', region: 'central', sort: 11 },
  '10009': { name: '雲林縣', shortName: '雲林', nameEn: 'Yunlin County', region: 'central', sort: 12 },
  '10020': { name: '嘉義市', shortName: '嘉義市', nameEn: 'Chiayi City', region: 'south', sort: 13 },
  '10010': { name: '嘉義縣', shortName: '嘉義縣', nameEn: 'Chiayi County', region: 'south', sort: 14 },
  '67000': { name: '臺南市', shortName: '台南', nameEn: 'Tainan City', region: 'south', sort: 15 },
  '64000': { name: '高雄市', shortName: '高雄', nameEn: 'Kaohsiung City', region: 'south', sort: 16 },
  '10013': { name: '屏東縣', shortName: '屏東', nameEn: 'Pingtung County', region: 'south', sort: 17 },
  '10015': { name: '花蓮縣', shortName: '花蓮', nameEn: 'Hualien County', region: 'east', sort: 18 },
  '10014': { name: '臺東縣', shortName: '台東', nameEn: 'Taitung County', region: 'east', sort: 19 },
  '10016': { name: '澎湖縣', shortName: '澎湖', nameEn: 'Penghu County', region: 'islands', sort: 20 },
  '09020': { name: '金門縣', shortName: '金門', nameEn: 'Kinmen County', region: 'islands', sort: 21 },
  '09007': { name: '連江縣', shortName: '馬祖', nameEn: 'Lienchiang County (Matsu)', region: 'islands', sort: 22 },
};
const WUQIU_TOWN = '09020060'; // 金門縣烏坵鄉（距金門本島約 130km，獨立插圖框）

// ---------- 參數 ----------
const NATIONAL_KEEP = 0.12; // 全台圖保留點比例（topojson-simplify quantile）
const COUNTY_KEEP = 0.35; // 縣市圖保留點比例
const DB_KEEP = 0.35; // 資料庫邊界保留點比例（自動判定行政區用）
const DIGITS = 1; // SVG 座標小數位
const NATIONAL_VIEWBOX = [0, 0, 1000, 1300];
const COUNTY_SIZE = 1000; // 縣市圖長邊

// ---------- 工具 ----------
const round = (n, d = 5) => Math.round(n * 10 ** d) / 10 ** d;
const normalizeName = (s) => s.replace(/台/g, '臺').replace(/臺灣/g, '臺灣');

function loadTopology() {
  // 深拷貝必須在 presimplify 之前（presimplify 會寫入 Infinity，JSON 會變 null）
  const raw = JSON.parse(JSON.stringify(require(`${SOURCE_PKG}/towns-10t.json`)));
  return topoSimplify.presimplify(raw);
}

function simplified(presimplifiedTopo, keep) {
  const weight = topoSimplify.quantile(presimplifiedTopo, keep);
  return topoSimplify.simplify(presimplifiedTopo, weight);
}

/** 移除退化環（<4 點）與極小島嶼（保留每個 feature 最大的多邊形）。 */
function cleanFeature(feature, minAreaSr) {
  const g = feature.geometry;
  if (!g) return null;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const valid = polys
    .map((poly) => poly.filter((ring) => ring.length >= 4))
    .filter((poly) => poly.length > 0);
  if (!valid.length) return null;
  const withArea = valid.map((poly) => ({ poly, area: geoArea({ type: 'Polygon', coordinates: poly }) }));
  // geoArea 對順時針外環可能回傳接近 4π 的值，取較小者
  withArea.forEach((x) => (x.area = Math.min(x.area, 4 * Math.PI - x.area)));
  const maxArea = Math.max(...withArea.map((x) => x.area));
  const kept = withArea.filter((x) => x.area >= minAreaSr || x.area === maxArea).map((x) => x.poly);
  return {
    ...feature,
    geometry: kept.length === 1 ? { type: 'Polygon', coordinates: kept[0] } : { type: 'MultiPolygon', coordinates: kept },
  };
}

const fc = (features) => ({ type: 'FeatureCollection', features });
const bbox4 = (f) => {
  const [[w, s], [e, n]] = geoBounds(f);
  return [round(w), round(s), round(e), round(n)];
};
const lngLat = (p) => [round(p[0]), round(p[1])];

/** 依 path 長度取「視覺中心」：用投影後 bbox 中心，若不在多邊形內則退回 centroid。 */
function labelPoint(path, feature) {
  const c = path.centroid(feature);
  return [round(c[0], 1), round(c[1], 1)];
}

function projectGroup(features, extent) {
  const projection = geoMercator().fitExtent(extent, fc(features));
  const path = geoPath(projection).digits(DIGITS);
  return { projection, path };
}

// ---------- 主流程 ----------
const presimplified = loadTopology();

// 1) 全台縣市圖
function buildNational() {
  const topo = simplified(presimplified, NATIONAL_KEEP);
  const counties = topoClient.feature(topo, topo.objects.counties).features.map((f) => cleanFeature(f, 2e-7)).filter(Boolean);
  const towns = topoClient.feature(topo, topo.objects.towns).features;

  // 插圖框內的離島會被放大 10~20 倍，必須用較精細的拓樸，否則小島會被簡化成三角形
  const detail = simplified(presimplified, COUNTY_KEEP);
  const kinmenNoWuqiu = cleanFeature(
    { type: 'Feature', properties: {}, geometry: topoClient.merge(detail, detail.objects.towns.geometries.filter((g) => g.properties.COUNTYCODE === '09020' && g.properties.TOWNCODE !== WUQIU_TOWN)) },
    1e-9,
  );
  const wuqiu = topoClient.feature(detail, detail.objects.towns).features.find((f) => f.properties.TOWNCODE === WUQIU_TOWN);
  const matsu = cleanFeature(topoClient.feature(detail, detail.objects.counties).features.find((f) => f.properties.COUNTYCODE === '09007'), 1e-9);

  const main = counties.filter((f) => !['09020', '09007'].includes(f.properties.COUNTYCODE));

  const [, , W, H] = NATIONAL_VIEWBOX;
  const insets = [
    { id: 'matsu', label: '連江縣（馬祖）', frame: [24, 24, 230, 190], countyCode: '09007', features: [matsu] },
    { id: 'kinmen', label: '金門縣', frame: [24, 234, 230, 170], countyCode: '09020', features: [kinmenNoWuqiu] },
    { id: 'wuqiu', label: '烏坵', frame: [24, 424, 110, 90], countyCode: '09020', features: [wuqiu] },
  ];
  const pad = 14;
  const mainGroup = projectGroup(main, [[270, 20], [W - 20, H - 20]]);

  const out = [];
  for (const f of main) {
    const code = f.properties.COUNTYCODE;
    out.push({ code, d: mainGroup.path(f), labelPoint: labelPoint(mainGroup.path, f), inset: null });
  }
  const insetMeta = [];
  for (const inset of insets) {
    const [x, y, w, h] = inset.frame;
    const g = projectGroup(inset.features, [[x + pad, y + pad + 14], [x + w - pad, y + h - pad]]);
    const d = inset.features.map((f) => g.path(f)).join('');
    insetMeta.push({ id: inset.id, label: inset.label, frame: inset.frame, countyCode: inset.countyCode });
    const existing = out.find((o) => o.code === inset.countyCode);
    if (existing) {
      existing.d += d; // 金門＋烏坵合併成同一個可點選區
    } else {
      out.push({ code: inset.countyCode, d, labelPoint: labelPoint(g.path, inset.features[0]), inset: inset.id });
    }
    if (inset.id === 'kinmen') {
      const k = out.find((o) => o.code === '09020');
      k.labelPoint = labelPoint(g.path, inset.features[0]);
      k.inset = 'kinmen';
    }
  }

  // 全國外框（用於陰影/底色）
  const nationPath = mainGroup.path(topoClient.merge(topo, topo.objects.counties.geometries.filter((g) => !['09020', '09007'].includes(g.properties.COUNTYCODE))));

  const fullCounties = counties.reduce((acc, f) => ((acc[f.properties.COUNTYCODE] = f), acc), {});
  const districtCount = towns.reduce((acc, f) => ((acc[f.properties.COUNTYCODE] = (acc[f.properties.COUNTYCODE] || 0) + 1), acc), {});

  const result = {
    schemaVersion: 1,
    source: { package: `${SOURCE_PKG}@${SOURCE_VERSION}`, attribution: SOURCE_ATTRIBUTION },
    viewBox: NATIONAL_VIEWBOX,
    outline: nationPath,
    insets: insetMeta,
    counties: out
      .map((o) => {
        const meta = COUNTY_META[o.code];
        if (!meta) throw new Error(`未知縣市代碼 ${o.code}`);
        const full = fullCounties[o.code];
        return {
          code: o.code,
          name: meta.name,
          shortName: meta.shortName,
          nameEn: meta.nameEn,
          region: meta.region,
          sort: meta.sort,
          districtCount: districtCount[o.code] || 0,
          inset: o.inset,
          labelPoint: o.labelPoint,
          centroid: lngLat(geoCentroid(full)),
          bbox: bbox4(full),
          d: o.d,
        };
      })
      .sort((a, b) => a.sort - b.sort),
  };
  return result;
}

// 2) 各縣市鄉鎮市區圖
function buildCounties() {
  const topo = simplified(presimplified, COUNTY_KEEP);
  const towns = topoClient.feature(topo, topo.objects.towns).features;
  const byCounty = {};
  for (const t of towns) (byCounty[t.properties.COUNTYCODE] ||= []).push(t);

  const results = {};
  for (const [code, list] of Object.entries(byCounty)) {
    const cleaned = list.map((f) => cleanFeature(f, 5e-9)).filter(Boolean);
    let groups;
    // 金門縣：烏坵另設右上角插圖框，避免本島被壓縮
    if (code === '09020') {
      const main = cleaned.filter((f) => f.properties.TOWNCODE !== WUQIU_TOWN);
      const wq = cleaned.filter((f) => f.properties.TOWNCODE === WUQIU_TOWN);
      groups = [
        { features: main, extent: [[20, 20], [COUNTY_SIZE - 20, COUNTY_SIZE * 0.75 - 20]] },
        { features: wq, extent: [[COUNTY_SIZE - 200, COUNTY_SIZE * 0.75 + 20], [COUNTY_SIZE - 40, COUNTY_SIZE - 40]], inset: '烏坵鄉（插圖，比例不同）' },
      ];
    } else {
      // 依實際長寬比決定畫布
      const b = geoBounds(fc(cleaned));
      const midLat = ((b[0][1] + b[1][1]) / 2) * (Math.PI / 180);
      const wDeg = (b[1][0] - b[0][0]) * Math.cos(midLat);
      const hDeg = b[1][1] - b[0][1];
      const ratio = wDeg / hDeg;
      const w = ratio >= 1 ? COUNTY_SIZE : Math.round(COUNTY_SIZE * ratio);
      const h = ratio >= 1 ? Math.round(COUNTY_SIZE / ratio) : COUNTY_SIZE;
      groups = [{ features: cleaned, extent: [[20, 20], [Math.max(w, 300) - 20, Math.max(h, 300) - 20]] }];
    }
    let maxX = 0;
    let maxY = 0;
    const insets = [];
    const districts = [];
    for (const g of groups) {
      if (!g.features.length) continue;
      const { path } = projectGroup(g.features, g.extent);
      maxX = Math.max(maxX, g.extent[1][0] + 20);
      maxY = Math.max(maxY, g.extent[1][1] + 20);
      if (g.inset) insets.push({ label: g.inset, frame: [g.extent[0][0] - 10, g.extent[0][1] - 10, g.extent[1][0] - g.extent[0][0] + 20, g.extent[1][1] - g.extent[0][1] + 20] });
      for (const f of g.features) {
        const p = f.properties;
        districts.push({
          code: p.TOWNCODE,
          name: normalizeName(p.TOWNNAME),
          nameEn: p.TOWNENG,
          labelPoint: labelPoint(path, f),
          centroid: lngLat(geoCentroid(f)),
          bbox: bbox4(f),
          d: path(f),
        });
      }
    }
    districts.sort((a, b) => a.code.localeCompare(b.code));
    const meta = COUNTY_META[code];
    results[code] = {
      schemaVersion: 1,
      source: { package: `${SOURCE_PKG}@${SOURCE_VERSION}`, attribution: SOURCE_ATTRIBUTION },
      code,
      name: meta.name,
      shortName: meta.shortName,
      viewBox: [0, 0, Math.round(maxX), Math.round(maxY)],
      insets,
      districts,
    };
  }
  return results;
}

// 3) 資料庫種子：public.counties / public.districts（輕量欄位）＋ private.admin_area_boundaries（邊界，不對外公開）
function buildSeedSql() {
  const topo = simplified(presimplified, DB_KEEP);
  const towns = topoClient.feature(topo, topo.objects.towns).features.map((f) => cleanFeature(f, 1e-10)).filter(Boolean);
  const counties = topoClient.feature(topo, topo.objects.counties).features.map((f) => cleanFeature(f, 1e-10)).filter(Boolean);
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const toMulti = (g) => {
    const coords = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    const r = coords.map((poly) => poly.map((ring) => ring.map(([x, y]) => [round(x, 5), round(y, 5)])));
    return JSON.stringify({ type: 'MultiPolygon', coordinates: r });
  };
  // st_makevalid 可能回傳 GeometryCollection，用 st_collectionextract(…, 3) 只取多邊形，確保是 MultiPolygon
  const geom = (g) =>
    `extensions.st_multi(extensions.st_collectionextract(extensions.st_makevalid(extensions.st_setsrid(extensions.st_geomfromgeojson(${q(toMulti(g))}), 4326)), 3))`;
  const point = (f) => {
    const [lng, lat] = geoCentroid(f);
    return `extensions.st_setsrid(extensions.st_makepoint(${round(lng)}, ${round(lat)}), 4326)::extensions.geography`;
  };

  const lines = [];
  lines.push('-- 由 scripts/map/build-map-assets.mjs 自動產生，請勿手動修改');
  lines.push(`-- 資料來源：${SOURCE_ATTRIBUTION}`);
  lines.push('-- 邊界為簡化版本（示意級精度），僅供自動判定行政區，不可作為地籍/法律依據。');
  lines.push('-- 邊界存放於 private schema（不經 API 暴露），避免 select * 造成大量 egress；App 端使用 assets/maps 的同源 SVG。');
  lines.push('begin;');
  lines.push('');
  lines.push('insert into public.counties (code, name, short_name, name_en, region, sort_order, district_count, centroid) values');
  const cRows = counties
    .map((f) => {
      const code = f.properties.COUNTYCODE;
      const m = COUNTY_META[code];
      const count = towns.filter((t) => t.properties.COUNTYCODE === code).length;
      return `  (${q(code)}, ${q(m.name)}, ${q(m.shortName)}, ${q(m.nameEn)}, ${q(m.region)}, ${m.sort}, ${count}, ${point(f)})`;
    })
    .sort();
  lines.push(cRows.join(',\n'));
  lines.push('on conflict (code) do update set name = excluded.name, short_name = excluded.short_name, name_en = excluded.name_en, region = excluded.region, sort_order = excluded.sort_order, district_count = excluded.district_count, centroid = excluded.centroid;');
  lines.push('');

  const sortedTowns = towns.sort((a, b) => a.properties.TOWNCODE.localeCompare(b.properties.TOWNCODE));
  const tRows = sortedTowns.map((f) => {
    const p = f.properties;
    return `  (${q(p.TOWNCODE)}, ${q(p.COUNTYCODE)}, ${q(normalizeName(p.TOWNNAME))}, ${q(p.TOWNENG)}, ${point(f)})`;
  });
  for (let i = 0; i < tRows.length; i += 100) {
    lines.push('insert into public.districts (code, county_code, name, name_en, centroid) values');
    lines.push(tRows.slice(i, i + 100).join(',\n'));
    lines.push('on conflict (code) do update set county_code = excluded.county_code, name = excluded.name, name_en = excluded.name_en, centroid = excluded.centroid;');
    lines.push('');
  }

  // 邊界：分批（每批 25 筆）避免單一語句過大
  const bRows = [
    ...counties.sort((a, b) => a.properties.COUNTYCODE.localeCompare(b.properties.COUNTYCODE)).map((f) => `  (${q(f.properties.COUNTYCODE)}, 'county', ${geom(f.geometry)})`),
    ...sortedTowns.map((f) => `  (${q(f.properties.TOWNCODE)}, 'district', ${geom(f.geometry)})`),
  ];
  for (let i = 0; i < bRows.length; i += 25) {
    lines.push('insert into private.admin_area_boundaries (code, level, boundary) values');
    lines.push(bRows.slice(i, i + 25).join(',\n'));
    lines.push('on conflict (code) do update set level = excluded.level, boundary = excluded.boundary;');
    lines.push('');
  }
  // 代表點改用 ST_PointOnSurface：幾何重心可能落在多邊形外（如大甲區、枋山鄉、澎湖各鄉），會造成自動判定錯區
  lines.push('update public.counties c set centroid = extensions.st_pointonsurface(b.boundary)::extensions.geography from private.admin_area_boundaries b where b.code = c.code;');
  lines.push('update public.districts d set centroid = extensions.st_pointonsurface(b.boundary)::extensions.geography from private.admin_area_boundaries b where b.code = d.code;');
  lines.push('');
  lines.push('commit;');
  return { sql: lines.join('\n') + '\n', countyCount: counties.length, townCount: towns.length };
}

// ---------- 寫檔 ----------
const national = buildNational();
const countyMaps = buildCounties();
const seed = buildSeedSql();

const mapsDir = join(ROOT, 'assets', 'maps');
const countiesDir = join(mapsDir, 'counties');
rmSync(countiesDir, { recursive: true, force: true });
mkdirSync(countiesDir, { recursive: true });
writeFileSync(join(mapsDir, 'taiwan.json'), JSON.stringify(national));
for (const [code, data] of Object.entries(countyMaps)) writeFileSync(join(countiesDir, `${code}.json`), JSON.stringify(data));

const codes = Object.keys(countyMaps).sort();
const indexTs = `/* 由 scripts/map/build-map-assets.mjs 自動產生，請勿手動修改 */
import type { CountyMapAsset, TaiwanMapAsset } from '@/types/map';

/** 全台縣市圖（約 ${Math.round(JSON.stringify(national).length / 1024)} KB），首頁立即需要，直接載入。 */
export const taiwanMap: TaiwanMapAsset = require('./taiwan.json');

/** 各縣市鄉鎮市區圖：以函式包裝 require，呼叫時才解析 JSON，避免啟動時一次載入 22 縣市。 */
const loaders: Record<string, () => CountyMapAsset> = {
${codes.map((c) => `  '${c}': () => require('./counties/${c}.json'),`).join('\n')}
};

export const COUNTY_CODES = ${JSON.stringify(codes)} as const;

export function loadCountyMap(countyCode: string): CountyMapAsset | null {
  const loader = loaders[countyCode];
  return loader ? loader() : null;
}
`;
writeFileSync(join(mapsDir, 'index.ts'), indexTs);

const seedDir = join(ROOT, 'supabase', 'seed');
mkdirSync(seedDir, { recursive: true });
writeFileSync(join(seedDir, '01_admin_areas.sql'), seed.sql);

// ---------- 報告 ----------
const kb = (s) => `${(s / 1024).toFixed(1)} KB`;
console.log(`taiwan.json          ${kb(JSON.stringify(national).length)}  (${national.counties.length} 縣市)`);
let total = 0;
let districtTotal = 0;
for (const [code, data] of Object.entries(countyMaps)) {
  const size = JSON.stringify(data).length;
  total += size;
  districtTotal += data.districts.length;
  const empty = data.districts.filter((d) => !d.d).map((d) => d.name);
  if (empty.length) console.warn(`  ! ${code} 空路徑: ${empty.join(',')}`);
}
console.log(`counties/*.json      ${kb(total)}  (${Object.keys(countyMaps).length} 檔, ${districtTotal} 鄉鎮市區)`);
console.log(`01_admin_areas.sql   ${kb(seed.sql.length)}  (${seed.countyCount} 縣市, ${seed.townCount} 鄉鎮市區)`);
if (national.counties.length !== 22 || districtTotal !== 368) {
  console.error('行政區數量異常（預期 22 縣市 / 368 鄉鎮市區）');
  process.exit(1);
}
