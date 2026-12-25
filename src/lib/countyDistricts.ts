/**
 * 縣市頁的鄉鎮市區清單（APP_SPEC §4.2「只列有資料的區，依場地數排序；0 筆的區收合為『其他 N 區尚無資料』」）。
 *
 * 為什麼要收合：臺中市 29 區裡有資料的只有一部分，原本 29 列全部列出，有資料的區被一長串「尚無收錄場地」夾在中間，
 * 要捲很久才看得完；正式資料剛開始建的時候更是幾乎整頁都是「尚無收錄場地」。
 * - 件數還沒取得（載入失敗、離線又沒有快取）：不知道哪些區有資料，全部列出、不收合、不顯示件數
 *   （docs/audits/DESIGN_QA.md：件數失敗時不能把 29 區都標成「尚無收錄場地」）
 * - 有篩選分類磚（例：夜市）：件數是該分類的場地數，0 筆的區可能有別的場地，文字換成「沒有「夜市」的資料」。
 *   不能只寫「沒有「夜市」」：公開的場地一半以上還沒有營業時間資料，夜市可能就在裡面，只是我們不知道（src/lib/coverage.ts）
 */

export interface DistrictListItem {
  code: string;
  name: string;
  /** 場地數（有篩選時是該分類的場地數）；null＝件數未知 */
  count: number | null;
}

export interface CountyDistrictList {
  /** 一直顯示的區：有資料的（多到少，同數依代碼）；件數未知時是全部（依代碼） */
  listed: DistrictListItem[];
  /** 收合起來的 0 筆的區（依代碼）；按「其他 N 區尚無資料」才展開 */
  collapsed: DistrictListItem[];
}

/**
 * @param districts 縣市的全部鄉鎮市區（地圖資產）
 * @param counts 各區件數（沒列出的區＝0）；null＝件數未知
 */
export function countyDistrictList(
  districts: readonly { code: string; name: string }[],
  counts: Readonly<Record<string, number>> | null,
): CountyDistrictList {
  const byCode = [...districts].sort((a, b) => a.code.localeCompare(b.code));
  if (counts === null) {
    return { listed: byCode.map((d) => ({ code: d.code, name: d.name, count: null })), collapsed: [] };
  }
  const items = byCode.map((d) => {
    const n = counts[d.code];
    return { code: d.code, name: d.name, count: typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0 };
  });
  return {
    // sort 是穩定排序：同數維持代碼順序
    listed: items.filter((d) => d.count > 0).sort((a, b) => b.count - a.count),
    collapsed: items.filter((d) => d.count === 0),
  };
}

/**
 * 收合列的文字：「其他 16 區尚無資料」；一區都沒有時「29 區都尚無資料」；
 * 有篩選時「其他 20 區沒有「夜市」的資料」「29 區都沒有「夜市」的資料」
 */
export function collapsedDistrictsLabel(n: number, opts: { tileLabel: string | null; anyListed: boolean }): string {
  const head = opts.anyListed ? `其他 ${n} 區` : `${n} 區都`;
  return opts.tileLabel ? `${head}沒有「${opts.tileLabel}」的資料` : `${head}尚無資料`;
}

/** 0 筆的區的副標：沒篩選「尚無收錄場地」；有篩選「沒有「夜市」的資料」（這一區可能有別的場地） */
export function emptyDistrictText(tileLabel: string | null): string {
  return tileLabel ? `沒有「${tileLabel}」的資料` : '尚無收錄場地';
}
