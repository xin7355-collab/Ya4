/**
 * CI 的金鑰掃描（.github/workflows/ci.yml「金鑰外洩檢查（前端與設定檔…）」）在本機的 npm test 也跑同一條。
 *
 * 為什麼：那一步原本只在 CI 跑。2026-12-27 有一行「打包好的網頁不准夾帶金鑰」的檢查，樣式剛好寫成掃描要找的字，
 * 本機全部通過、推上去 10 秒就被擋，那一版 App 沒有推送到 iPhone。
 * 樣式和範圍直接讀 ci.yml（那邊改了，這裡跟著改）；還沒 git add 的新檔也掃——那一次就是新檔。
 */
import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const CI = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8');
/** 第一個 pattern='…' 是「前端與設定檔」那一步的 */
const PATTERN = /^\s*pattern='([^']+)'$/m.exec(CI)?.[1] ?? '';
const SCOPE = [...(/git grep -IlE "\$pattern" -- (.+)\)$/m.exec(CI)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);

/** git grep 的結束碼：0＝有命中（files 是檔名）、1＝沒有命中、其他＝掃描本身壞了 */
function scan(scope: readonly string[]): { status: number | null; files: string } {
  const run = spawnSync('git', ['grep', '--untracked', '-IlE', PATTERN, '--', ...scope], { cwd: ROOT, encoding: 'utf8' });
  return { status: run.status, files: run.stdout.trim() };
}

describe('CI 的金鑰掃描：前端與設定檔', () => {
  it('從 ci.yml 讀得到樣式與範圍，而且真的掃得到東西', () => {
    expect(SCOPE).toEqual(expect.arrayContaining(['*.ts', '*.tsx', '*.mjs', '*.json', ':!supabase/', ':!docs/']));
    // 這支腳本就是在擋管理用的金鑰，本來就寫著金鑰的開頭（副檔名是 .sh，不在掃描範圍）
    expect(scan(['scripts/app/public-env.sh'])).toEqual({ status: 0, files: 'scripts/app/public-env.sh' });
  });

  it('現在的檔案沒有命中', () => {
    expect(scan(SCOPE)).toEqual({ status: 1, files: '' });
  });
});
