/**
 * 給 supabase-js 用的 fetch，走 Node 內建的 http／https。
 *
 * 為什麼：推送前檢查用 Jest 執行（App 的程式用 @/ 路徑，一般的 node 跑不起來），而 jest-expo 把全域的 fetch
 * 換成 Expo 的原生版本，在電腦上一呼叫就出錯，連不出去。只做 supabase-js 讀取會用到的部分。
 * 請伺服器壓縮後再傳（gzip）：整份資料讀一次要兩千多個請求，免費方案的流量有上限。
 */
import http from 'node:http';
import https from 'node:https';
import { gunzipSync } from 'node:zlib';

function aborted(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

export const nodeFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    const url = typeof input === 'string' ? input : 'href' in input ? input.href : input.url;
    const headers: Record<string, string> = { 'accept-encoding': 'gzip' };
    new Headers(init?.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const signal = init?.signal;
    if (signal?.aborted) {
      reject(aborted());
      return;
    }
    const request = url.startsWith('http://') ? http.request : https.request;
    const req = request(url, { method: init?.method ?? 'GET', headers }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part));
      res.on('error', reject);
      res.on('end', () => {
        const body = Buffer.concat(parts);
        let text: string;
        try {
          text = (res.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString('utf8');
        } catch (error) {
          // 壓縮的內容只收到一半：和連線中斷一樣，讓上一層重試
          reject(error);
          return;
        }
        const status = res.statusCode ?? 0;
        const received = new Headers();
        for (const [name, value] of Object.entries(res.headers)) if (value != null) received.set(name, String(value));
        resolve({
          ok: status >= 200 && status < 300,
          status,
          statusText: res.statusMessage ?? '',
          headers: received,
          text: async () => text,
          json: async () => JSON.parse(text) as unknown,
        } as Response);
      });
    });
    req.on('error', reject);
    signal?.addEventListener('abort', () => req.destroy(aborted()));
    req.end(typeof init?.body === 'string' ? init.body : undefined);
  });
