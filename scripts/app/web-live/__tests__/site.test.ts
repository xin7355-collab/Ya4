import { describe, expect, it } from '@jest/globals';
import { runInNewContext } from 'node:vm';

import { escapeHtml, withHandOff, withPageHead, withRestore } from '../site';

const APP = '/Ya4/app/';
const HTML = '<!doctype html><html><head><title>攤販人生</title></head><body><div id="root"></div></body></html>';
const HEAD = { title: '甲市場', description: '說明', url: 'https://a.example/', image: 'https://a.example/icon.png' };

/** 跑頁面裡最後一段 script，像瀏覽器打開那個網址一樣；回傳它把網址換成什麼（沒有換＝null） */
function open(html: string, url: string): string | null {
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'));
  const { pathname, search, hash } = new URL(url, 'https://a.example');
  let next: string | null = null;
  const go = (to: string) => {
    next = to;
  };
  const window = {
    location: { pathname, search, hash, replace: go },
    history: { replaceState: (_state: unknown, _title: string, to: string) => go(to) },
  };
  runInNewContext(script, { window });
  return next;
}

describe('withPageHead（場地頁的標題與 LINE 預覽）', () => {
  it('換掉標題、加上 og:，場地名稱裡的符號不會變成標籤或特殊寫法', () => {
    const html = withPageHead(HTML, { ...HEAD, title: `A"><script>alert(1)</script>$&'市場`, description: '每攤 $$100 & 起' });
    expect(html).toContain('<title>A&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;$&amp;&#39;市場</title>');
    expect(html).toContain('<meta property="og:description" content="每攤 $$100 &amp; 起" />');
    expect(html).not.toContain('<script>alert');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.indexOf('og:title')).toBeLessThan(html.indexOf('</head>'));
  });

  it('打包出來的樣子和預期不同（沒有 title、沒有 head）：停下來，不做出沒有預覽的網頁', () => {
    expect(() => withPageHead(HTML.replace(/<title>.*<\/title>/, ''), HEAD)).toThrow('<title>');
    expect(() => withPageHead(HTML.replace('</head>', ''), HEAD)).toThrow('<head>');
  });

  it('escapeHtml', () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });
});

describe('找不到的網址怎麼回到正式版（404.html → 首頁）', () => {
  const notFound = withHandOff(HTML, APP);
  const home = withRestore(HTML, APP);

  it('示意版的網址不動，由示意版自己開', () => {
    expect(open(notFound, '/Ya4/county/66000')).toBeNull();
    expect(open(notFound, '/Ya4/apple')).toBeNull();
    // 正式版的首頁本來就有檔案，不會到 404；真的到了也不能一直轉圈
    expect(open(notFound, APP)).toBeNull();
  });

  it.each([
    '/Ya4/app/county/63000',
    '/Ya4/app/stall-items?q=%E8%B1%AC%E8%82%89&x=a%26b',
    '/Ya4/app/venue/abcdef00#fees',
    '/Ya4/app/search?q=100%25',
  ])('%s：轉到首頁再還原，網址一字不差', (url) => {
    const handedOff = open(notFound, url);
    expect(handedOff).toMatch(/^\/Ya4\/app\/\?to=/);
    expect(open(home, handedOff as string)).toBe(url);
  });

  it('從 LINE 點進來多帶參數也還原得回來；沒有 ?to= 就不動', () => {
    expect(open(home, '/Ya4/app/?openExternalBrowser=1&to=county%2F63000')).toBe('/Ya4/app/county/63000');
    expect(open(home, '/Ya4/app/')).toBeNull();
    expect(open(home, '/Ya4/app/?q=to')).toBeNull();
  });

  it('?to= 塞別的網站、看不懂的編碼：都留在自己的網站裡', () => {
    expect(open(home, '/Ya4/app/?to=%2F%2Fevil.example%2Fx')).toBe('/Ya4/app/evil.example/x');
    expect(open(home, '/Ya4/app/?to=%5C%5Cevil.example')).toBe('/Ya4/app/evil.example');
    expect(open(home, '/Ya4/app/?to=https%3A%2F%2Fevil.example')).toBe('/Ya4/app/https://evil.example');
    expect(open(home, '/Ya4/app/?to=%E0%A4%A')).toBe('/Ya4/app/');
  });
});
