/**
 * 圖示出口（icons.ts）只用 lucide 的正式名稱，不用改名後保留的別名（STRICT_API.md 問題 2）。
 * 別名的 d.ts 只是 `export { default } from './正式名稱.js'` 轉出，下一個主版本可能移除，到時打包會直接失敗。
 * 同時確認 Metro（esm）、jest（cjs）、型別（d.ts）三個檔案都存在。
 */
import { describe, expect, it, jest } from '@jest/globals';

// 讀測試資料檔。刻意不載入 @types/node（TypeScript 6 預設不載入；一旦載入，Buffer、process 等 Node 全域型別
// 會混進 App 程式的型別檢查），只宣告這裡用到的最小介面；__dirname 由 jest 的 CommonJS 包裝提供。
declare const __dirname: string;
const { existsSync, readFileSync } = jest.requireActual<{
  existsSync(path: string): boolean;
  readFileSync(path: string, encoding: 'utf8'): string;
}>('node:fs');
const join = (...parts: string[]) => parts.join('/');

const ROOT = join(__dirname, '..', '..', '..', '..');
const LUCIDE = join(ROOT, 'node_modules', 'lucide-react-native', 'dist');
const source = readFileSync(join(ROOT, 'src', 'components', 'common', 'icons.ts'), 'utf8');
const names = [...source.matchAll(/from 'lucide-react-native\/icons\/([a-z0-9-]+)'/g)].map((m) => m[1]);
// 別名：`export { default } from './正式名稱.js';`（正式名稱的檔案則是 `export { …, 名稱 as default };`）
const ALIAS = /^export \{ default \} from '\.\/([a-z0-9-]+)\.js';$/m;

describe('icons.ts 的 lucide 圖示', () => {
  it('有讀到圖示清單', () => {
    expect(names.length).toBeGreaterThan(40);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(names)('%s：esm／cjs／d.ts 都存在，而且不是別名', (name) => {
    expect(existsSync(join(LUCIDE, 'esm', 'icons', `${name}.mjs`))).toBe(true);
    expect(existsSync(join(LUCIDE, 'cjs', 'icons', `${name}.js`))).toBe(true);
    const dts = readFileSync(join(LUCIDE, 'types', 'icons', `${name}.d.ts`), 'utf8');
    const alias = ALIAS.exec(dts);
    expect(alias ? `${name} 是 ${alias[1]} 的別名` : null).toBeNull();
  });

  it('別名偵測有效（對照組：triangle-alert 是 triangle-exclamation-point 的別名）', () => {
    const dts = readFileSync(join(LUCIDE, 'types', 'icons', 'triangle-alert.d.ts'), 'utf8');
    expect(ALIAS.exec(dts)?.[1]).toBe('triangle-exclamation-point');
  });

  it('警示三角形用正式名稱 triangle-exclamation-point', () => {
    expect(names).toContain('triangle-exclamation-point');
    expect(names).not.toContain('triangle-alert');
  });
});
