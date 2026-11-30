import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import {
  INSTALL_ID_ROTATE_AFTER_DAYS,
  isUuid,
  parseInstallIdRecord,
  resolveInstallId,
  rotationDueDate,
  serializeInstallIdRecord,
  shouldRotateInstallId,
} from '../analyticsInstallId';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

describe('rotationDueDate：滿 90 天後的第一個台灣週一（含當天剛好是週一）', () => {
  it('90 天後是週日 → 隔天週一', () => {
    // 2026-11-30（一）+ 90 = 2027-02-28（日）
    expect(rotationDueDate('2026-11-30')).toBe('2027-03-01');
  });
  it('跨年：2026-10-01 + 90 = 2026-12-30（三）→ 2027-01-04（一）', () => {
    expect(rotationDueDate('2026-10-01')).toBe('2027-01-04');
  });
  it('90 天後剛好是週一 → 就是那一天', () => {
    // 2026-09-01 + 90 = 2026-11-30（一）
    expect(rotationDueDate('2026-09-01')).toBe('2026-11-30');
  });
  it('閏年 2028-02-29 也照字串運算', () => {
    // 2027-12-01 + 90 = 2028-02-29（二）→ 2028-03-06（一）
    expect(rotationDueDate('2027-12-01')).toBe('2028-03-06');
  });
  it('常數是 90', () => {
    expect(INSTALL_ID_ROTATE_AFTER_DAYS).toBe(90);
  });
});

describe('shouldRotateInstallId', () => {
  const rec = { id: ID_A, createdDate: '2026-10-01' };
  it.each([
    ['2026-12-29', false], // 第 89 天
    ['2026-12-30', false], // 第 90 天（週三）：還要等到週一
    ['2027-01-03', false], // 週日：同一個台灣週還沒結束
    ['2027-01-04', true], // 第一個週一
    ['2027-01-07', true], // 週一之後第一次開啟（中間沒開過）
    ['2027-06-01', true],
  ])('今天 %s → %s', (today, expected) => {
    expect(shouldRotateInstallId(rec, today)).toBe(expected);
  });
  it('建立日期在未來（手機時間被調過）不輪替', () => {
    expect(shouldRotateInstallId({ id: ID_A, createdDate: '2027-05-01' }, '2026-12-01')).toBe(false);
  });
});

describe('resolveInstallId', () => {
  const newId = jest.fn(() => ID_B);
  beforeEach(() => {
    newId.mockClear();
  });

  it('沒有紀錄 → 新 ID，first_open', () => {
    const r = resolveInstallId(null, '2026-11-30', newId);
    expect(r).toEqual({
      record: { id: ID_B, createdDate: '2026-11-30' },
      firstOpen: true,
      rotated: false,
      changed: true,
    });
  });
  it('未到期 → 沿用，不產生新 ID', () => {
    const rec = { id: ID_A, createdDate: '2026-11-30' };
    const r = resolveInstallId(rec, '2027-02-28', newId);
    expect(r).toEqual({ record: rec, firstOpen: false, rotated: false, changed: false });
    expect(newId).not.toHaveBeenCalled();
  });
  it('到期 → 新 ID、rotated（不是 first_open，不會被當成新安裝）、建立日期改成今天', () => {
    const r = resolveInstallId({ id: ID_A, createdDate: '2026-11-30' }, '2027-03-01', newId);
    expect(r).toEqual({
      record: { id: ID_B, createdDate: '2027-03-01' },
      firstOpen: false,
      rotated: true,
      changed: true,
    });
  });
  it('拒絕不是 YYYY-MM-DD 的今天（避免寫入壞資料）', () => {
    expect(() => resolveInstallId(null, '2026/11/30', newId)).toThrow();
  });
});

describe('紀錄的序列化與解析', () => {
  it('來回一致', () => {
    const rec = { id: ID_A, createdDate: '2026-11-30' };
    expect(parseInstallIdRecord(serializeInstallIdRecord(rec))).toEqual(rec);
  });
  it.each([
    [null],
    [''],
    ['not json'],
    ['[]'],
    ['{"id":"abc","createdDate":"2026-11-30"}'],
    [`{"id":"${ID_A}","createdDate":"2026/11/30"}`],
    [`{"id":"${ID_A}"}`],
    ['null'],
  ])('壞掉的內容 %p → null（當成沒有紀錄）', (raw) => {
    expect(parseInstallIdRecord(raw)).toBeNull();
  });
  it('多餘的欄位會被丟掉（只保留 id 與 createdDate）', () => {
    expect(parseInstallIdRecord(`{"id":"${ID_A}","createdDate":"2026-11-30","email":"x@y.z"}`)).toEqual({
      id: ID_A,
      createdDate: '2026-11-30',
    });
  });
  it('isUuid', () => {
    expect(isUuid(ID_A)).toBe(true);
    expect(isUuid(ID_A.toUpperCase())).toBe(true);
    expect(isUuid('11111111-1111-4111-8111-11111111111')).toBe(false);
    expect(isUuid('台中第二市場')).toBe(false);
  });
});
