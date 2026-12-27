/** 推送前檢查用的 fetch（nodeFetch.ts）：在本機開一個小伺服器，確認送出去、讀回來、連不上、逾時都對 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createClient } from '@supabase/supabase-js';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';

import { classifyApiError } from '@/lib/apiError';
import { SupabaseVenueRepository } from '@/services/repositories/supabase';

import { nodeFetch } from '../nodeFetch';

let base = '';
const received: { method?: string; url?: string; key?: string; body: string }[] = [];
const server = http.createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (part: Buffer) => parts.push(part));
  req.on('end', () => {
    received.push({
      method: req.method,
      url: req.url,
      key: req.headers.apikey as string | undefined,
      body: Buffer.concat(parts).toString('utf8'),
    });
    if (req.url?.includes('hang')) return; // 不回應：試逾時與取消
    if (req.url?.includes('missing')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"code":"PGRST202","message":"no function"}');
      return;
    }
    if (req.url?.includes('gzip')) {
      const packed = gzipSync(JSON.stringify([{ name: '東門市場', asked: req.headers['accept-encoding'] }]));
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
      res.end(req.url.includes('half') ? packed.subarray(0, 20) : packed);
      return;
    }
    // 中文字切成兩段送：要等全部收齊再轉成文字，不然會變亂碼
    const text = Buffer.from(JSON.stringify([{ name: '東門市場' }]), 'utf8');
    res.writeHead(200, { 'content-type': 'application/json', 'content-range': '0-0/1' });
    res.write(text.subarray(0, 12));
    setTimeout(() => res.end(text.subarray(12)), 10);
  });
});

beforeAll(async () => {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

describe('nodeFetch', () => {
  it('標頭、方法、內容照送；回應的狀態、標頭、中文都讀得回來', async () => {
    const res = await nodeFetch(`${base}/ok`, { method: 'POST', headers: { apikey: 'k1' }, body: '{"p_ref":"東"}' });
    expect(received.at(-1)).toEqual({ method: 'POST', url: '/ok', key: 'k1', body: '{"p_ref":"東"}' });
    expect({ ok: res.ok, status: res.status, range: res.headers.get('content-range') }).toEqual({ ok: true, status: 200, range: '0-0/1' });
    expect(await res.text()).toBe('[{"name":"東門市場"}]');
    expect(await res.json()).toEqual([{ name: '東門市場' }]);
  });

  it('請伺服器壓縮、讀回來自己解開；壓縮的內容只收到一半是連線問題，不是空的資料', async () => {
    expect(await (await nodeFetch(`${base}/gzip`)).json()).toEqual([{ name: '東門市場', asked: 'gzip' }]);
    await expect(nodeFetch(`${base}/gzip-half`)).rejects.toThrow('unexpected end of file');
  });

  it('4xx 不丟錯，由 supabase-js 讀狀態', async () => {
    const res = await nodeFetch(new URL(`${base}/missing`));
    expect({ ok: res.ok, status: res.status }).toEqual({ ok: false, status: 404 });
  });

  it('連不上會丟錯；取消（送出前、等回應時）丟 AbortError', async () => {
    await expect(nodeFetch('http://127.0.0.1:1/')).rejects.toThrow('ECONNREFUSED');
    const before = new AbortController();
    before.abort();
    await expect(nodeFetch(`${base}/ok`, { signal: before.signal })).rejects.toMatchObject({ name: 'AbortError' });
    const waiting = new AbortController();
    setTimeout(() => waiting.abort(), 20);
    await expect(nodeFetch(`${base}/hang`, { signal: waiting.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('接上 App 的讀取程式：404 帶著狀態與代碼、逾時算連不上（會重試）', async () => {
    const repo = (path: string) =>
      new SupabaseVenueRepository(
        createClient(`${base}/${path}`, 'k', {
          db: { retry: false, timeout: 60 },
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
          global: { fetch: nodeFetch },
        }),
      );
    await expect(repo('missing').getVenue('abcd2345')).rejects.toMatchObject({ status: 404, code: 'PGRST202' });
    const timedOut: unknown = await repo('hang').getVenue('abcd2345').catch((e: unknown) => e);
    expect(classifyApiError(timedOut)).toBe('network');
  });
});
