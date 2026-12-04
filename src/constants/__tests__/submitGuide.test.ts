import { describe, expect, it } from '@jest/globals';

import {
  SUBMIT_ACCEPTS,
  SUBMIT_ACCEPTS_NOTE,
  SUBMIT_COMING_SOON_BODY,
  SUBMIT_COMING_SOON_TITLE,
  SUBMIT_REJECTS,
  SUBMIT_STEPS,
} from '@/constants/submitGuide';

const ALL = [
  SUBMIT_COMING_SOON_TITLE,
  SUBMIT_COMING_SOON_BODY,
  ...SUBMIT_ACCEPTS,
  SUBMIT_ACCEPTS_NOTE,
  ...SUBMIT_REJECTS,
  ...SUBMIT_STEPS,
];

/** 「不收什麼」裡有沒有一條同時提到這些字 */
const rejects = (...words: string[]) => SUBMIT_REJECTS.some((t) => words.every((w) => t.includes(w)));

describe('投稿說明的收錄規則（APP_SPEC §4.8.1、CLAUDE.md §8）', () => {
  it('收：有管理單位、主辦單位或合法招商的場地', () => {
    expect(SUBMIT_ACCEPTS[0]).toContain('管理單位');
    expect(SUBMIT_ACCEPTS[0]).toContain('主辦單位');
    expect(SUBMIT_ACCEPTS[0]).toContain('合法招商');
  });

  it('不收：路邊、騎樓、空地「可以擺」', () => {
    expect(rejects('路邊', '騎樓', '空地')).toBe(true);
  });

  it('不收：頂讓、轉租、收訂金（本站不經手訂金或頂讓金）', () => {
    expect(rejects('頂讓', '轉租', '訂金')).toBe(true);
  });

  it('不收：個人手機、個人 LINE', () => {
    expect(rejects('個人手機', '個人 LINE')).toBe(true);
  });

  it('不收：別人拍的照片或海報檔案；流程與「收什麼」也不要人附照片（P1b 的證據是 https:// 連結或現場確認日期）', () => {
    expect(rejects('別人拍的照片', '海報')).toBe(true);
    for (const t of [...SUBMIT_ACCEPTS, SUBMIT_ACCEPTS_NOTE, ...SUBMIT_STEPS]) expect(t).not.toContain('照片');
    expect(SUBMIT_STEPS.some((t) => t.includes('https://') && t.includes('現場確認'))).toBe(true);
  });
});

describe('投稿說明的文字', () => {
  it('聯絡管道還沒定：不放任何網址、Email、電話或 LINE ID', () => {
    for (const t of ALL) {
      expect(t).not.toMatch(/https?:\/\/[A-Za-z0-9]/);
      expect(t).not.toMatch(/[A-Za-z0-9._-]+@[A-Za-z0-9-]+\./);
      expect(t).not.toMatch(/\d{4,}/);
    }
  });

  it('每一條都有字、沒有重複（畫面用文字當 key）', () => {
    for (const t of ALL) expect(t.trim().length).toBeGreaterThan(0);
    for (const list of [SUBMIT_ACCEPTS, SUBMIT_REJECTS, SUBMIT_STEPS]) expect(new Set(list).size).toBe(list.length);
  });
});
