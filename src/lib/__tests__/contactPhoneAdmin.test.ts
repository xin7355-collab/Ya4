/**
 * 場地電話：管理畫面用的說明與比較（src/lib/contactPhoneAdmin.ts；ADR-0014 補充十六）。
 * 規則本身（與 DB 共用的案例）在 contactPhone.test.ts。
 */
import { describe, expect, it } from '@jest/globals';

import { parseContactPhone } from '@/lib/contactPhone';
import {
  CONTACT_PHONE_HINT,
  CONTACT_PHONE_MOBILE_WARNING,
  contactPhoneHint,
  contactPhoneKey,
  contactPhoneManageLine,
} from '@/lib/contactPhoneAdmin';

describe('contactPhoneHint（管理表單電話欄底下的說明）', () => {
  it('空的、還看不懂：固定說明（看不懂的原因按送出後才標紅）', () => {
    expect(contactPhoneHint('')).toBe(CONTACT_PHONE_HINT);
    expect(contactPhoneHint('04-2222')).toBe(CONTACT_PHONE_HINT);
  });

  it('看得懂：顯示會存成什麼；手機再加提醒（不擋）', () => {
    expect(contactPhoneHint('0422223333#123')).toBe('會存成 04-2222-3333 轉 123。');
    expect(contactPhoneHint('0912345678')).toBe(`會存成 0912-345-678。${CONTACT_PHONE_MOBILE_WARNING}`);
  });

  it('固定說明的例子本身看得懂（照著打不會被擋）', () => {
    const example = /例：([^）]+)）/.exec(CONTACT_PHONE_HINT)?.[1] ?? '';
    expect(parseContactPhone(example)).toMatchObject({ kind: 'ok', phone: { text: '04-2222-3333 轉 123' } });
  });
});

describe('contactPhoneKey（比較是不是同一支）', () => {
  it('看得懂的用統一寫法：寫法不同的同一支相等', () => {
    expect(contactPhoneKey('0422223333')).toBe(contactPhoneKey('(04) 2222-3333'));
    expect(contactPhoneKey('04-2222-3333 轉 1')).not.toBe(contactPhoneKey('04-2222-3333'));
  });

  it('沒有電話是 null；看不懂的舊值用去頭尾空白後的原文', () => {
    expect(contactPhoneKey(null)).toBeNull();
    expect(contactPhoneKey('  ')).toBeNull();
    expect(contactPhoneKey(' 請洽管理室 ')).toBe('請洽管理室');
  });
});

describe('contactPhoneManageLine（場地管理頁的電話那一行）', () => {
  it('沒有電話不顯示；看得懂的顯示統一寫法', () => {
    expect(contactPhoneManageLine(null)).toBeNull();
    expect(contactPhoneManageLine(' ')).toBeNull();
    expect(contactPhoneManageLine('04-2222-3333 轉 123')).toEqual({ text: '電話：04-2222-3333 轉 123', warn: false });
  });

  it('看不懂的舊值標出來，說場地頁不會顯示按鈕、去哪裡改', () => {
    expect(contactPhoneManageLine(' 請洽管理室 ')).toEqual({
      text: '電話：請洽管理室（看不懂，場地頁不會顯示「打電話」：請按「修改基本資料」改好或清空）',
      warn: true,
    });
  });
});
