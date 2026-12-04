import { describe, expect, it } from '@jest/globals';

import {
  applyRecruitment,
  callAccessibilityLabel,
  dialExtensionHint,
  dialFailedMessage,
  isHttpsLink,
  navigateAction,
  venueActionBar,
  type VenueActionInput,
} from '@/lib/venueActions';
import type { Recruitment, RecruitmentStatus } from '@/types/domain';

type R = VenueActionInput['recruitments'][number];

/** 台灣時間 2026-12-04 中午（示意資料的招商截止是 12/10 17:00） */
const NOW = new Date('2026-12-04T12:00:00+08:00');

function rec(id: string, status: RecruitmentStatus, over: Partial<Pick<Recruitment, 'applyUrl' | 'deadlineAt' | 'applyUntil'>> = {}): R {
  return { id, status, applyUrl: 'https://example.com/apply', deadlineAt: null, applyUntil: null, ...over };
}

function venue(over: Partial<VenueActionInput> = {}): VenueActionInput {
  return {
    name: '【示意】測試市集',
    lat: 24.1381,
    lng: 120.6982,
    status: 'published',
    contactPhone: null,
    websiteUrl: null,
    socialUrl: null,
    recruitments: [],
    ...over,
  };
}

describe('isHttpsLink：行動列只開 https:// 網址', () => {
  it.each([
    ['https://example.com', true],
    ['HTTPS://EXAMPLE.COM/a', true],
    ['http://example.com', false],
    ['javascript:alert(1)', false],
    [' https://example.com', false],
    ['', false],
    [null, false],
    [undefined, false],
  ])('%p → %p', (url, ok) => {
    expect(isHttpsLink(url)).toBe(ok);
  });
});

describe('navigateAction：iOS 開 Apple 地圖，其他平台開 Google 地圖', () => {
  it('iOS：Apple 地圖、記 navigate_apple；網址與「地點與聯絡」卡片相同（場地座標，不含使用者位置）', () => {
    expect(navigateAction(venue(), 'ios')).toEqual({
      url: 'https://maps.apple.com/?ll=24.1381,120.6982&q=%E3%80%90%E7%A4%BA%E6%84%8F%E3%80%91%E6%B8%AC%E8%A9%A6%E5%B8%82%E9%9B%86',
      target: 'navigate_apple',
      app: 'Apple 地圖',
    });
  });

  it.each(['android', 'web', 'windows'])('%s：Google 地圖、記 navigate_google', (platform) => {
    expect(navigateAction(venue(), platform)).toEqual({
      url: 'https://www.google.com/maps/search/?api=1&query=24.1381,120.6982',
      target: 'navigate_google',
      app: 'Google 地圖',
    });
  });

  it('座標壞掉（NaN、Infinity）不給導航，不開一個到不了的地方', () => {
    expect(navigateAction(venue({ lat: Number.NaN }), 'ios')).toBeNull();
    expect(navigateAction(venue({ lng: Number.POSITIVE_INFINITY }), 'web')).toBeNull();
  });
});

describe('applyRecruitment：「報名」開哪一筆招商', () => {
  it('沒有招商 → null', () => {
    expect(applyRecruitment([], NOW)).toBeNull();
  });

  it.each<RecruitmentStatus>(['not_announced', 'full', 'closed'])('%s 不能報名 → null', (status) => {
    expect(applyRecruitment([rec('a', status)], NOW)).toBeNull();
  });

  it('沒有報名網址、或不是 https:// 的 → 不算', () => {
    expect(applyRecruitment([rec('a', 'open', { applyUrl: null })], NOW)).toBeNull();
    expect(applyRecruitment([rec('a', 'always_open', { applyUrl: 'http://example.com' })], NOW)).toBeNull();
  });

  it('招商中排在常態招商前面（有截止日、比較急），不論陣列順序', () => {
    const always = rec('a', 'always_open', { applyUrl: 'https://example.com/always' });
    const open = rec('b', 'open', { applyUrl: 'https://example.com/open' });
    expect(applyRecruitment([always, open], NOW)).toBe(open);
    expect(applyRecruitment([open, always], NOW)).toBe(open);
  });

  it('同一種狀態取 id 最小的（資料庫讀回來的順序不固定，按鈕不能每次開到不同頁）', () => {
    const x = rec('7b-2', 'open', { applyUrl: 'https://example.com/2' });
    const y = rec('7b-1', 'open', { applyUrl: 'https://example.com/1' });
    expect(applyRecruitment([x, y], NOW)).toBe(y);
    expect(applyRecruitment([y, x], NOW)).toBe(y);
  });

  it('招商中但沒有網址、常態招商有網址 → 開常態招商那一筆', () => {
    const open = rec('a', 'open', { applyUrl: null });
    const always = rec('b', 'always_open');
    expect(applyRecruitment([open, always], NOW)).toBe(always);
  });

  it('截止時刻：前一毫秒還能報名，到了那一刻就算截止（與 DB deadline_at <= now() 相同）', () => {
    const r = rec('a', 'open', { deadlineAt: '2026-12-10T17:00:00+08:00' });
    expect(applyRecruitment([r], new Date('2026-12-10T16:59:59.999+08:00'))).toBe(r);
    expect(applyRecruitment([r], new Date('2026-12-10T17:00:00+08:00'))).toBeNull();
  });

  it('報名期間（上界不含）：台灣時間上界那天 00:00 起算結束', () => {
    const r = rec('a', 'open', { applyUntil: '2026-12-05' });
    expect(applyRecruitment([r], new Date('2026-12-04T23:59:00+08:00'))).toBe(r);
    // UTC 還是 12/4，台灣已經 12/5：以台灣為準
    expect(applyRecruitment([r], new Date('2026-12-04T16:00:00Z'))).toBeNull();
  });
});

describe('venueActionBar：行動列有哪些按鈕', () => {
  it('什麼都沒有的營業中場地：只有導航（收藏不在這裡，一定有）', () => {
    expect(venueActionBar(venue(), 'ios', NOW)).toEqual({
      navigate: expect.objectContaining({ target: 'navigate_apple' }),
      call: null,
      link: null,
    });
  });

  it('電話：統一寫法有分機 → 撥號網址只有主號碼；看不懂的舊值不放', () => {
    const bar = venueActionBar(venue({ contactPhone: '04-2222-3333 轉 123' }), 'ios', NOW);
    expect(bar.call).toMatchObject({ number: '04-2222-3333', ext: '123', telUrl: 'tel:0422223333' });
    expect(venueActionBar(venue({ contactPhone: '請洽管理室' }), 'ios', NOW).call).toBeNull();
    expect(venueActionBar(venue({ contactPhone: '' }), 'ios', NOW).call).toBeNull();
  });

  it('能報名 → 「報名」優先於官網與社群', () => {
    const bar = venueActionBar(
      venue({
        websiteUrl: 'https://example.com/site',
        socialUrl: 'https://example.com/social',
        recruitments: [rec('a', 'open', { applyUrl: 'https://example.com/apply', deadlineAt: '2026-12-10T17:00:00+08:00' })],
      }),
      'web',
      NOW,
    );
    expect(bar.link).toEqual({ kind: 'apply', label: '報名', url: 'https://example.com/apply', target: 'apply_url' });
  });

  it('招商截止了 → 換成官網；沒有官網 → 社群；都沒有 → 不放', () => {
    const after = new Date('2026-12-11T09:00:00+08:00');
    const recruitments = [rec('a', 'open', { deadlineAt: '2026-12-10T17:00:00+08:00' })];
    expect(
      venueActionBar(venue({ recruitments, websiteUrl: 'https://example.com/site', socialUrl: 'https://example.com/social' }), 'ios', after).link,
    ).toEqual({ kind: 'website', label: '官網', url: 'https://example.com/site', target: 'website' });
    expect(venueActionBar(venue({ recruitments, socialUrl: 'https://example.com/social' }), 'ios', after).link).toEqual({
      kind: 'social',
      label: '社群',
      url: 'https://example.com/social',
      target: 'social',
    });
    expect(venueActionBar(venue({ recruitments }), 'ios', after).link).toBeNull();
  });

  it('官網不是 https:// → 跳過，改用社群', () => {
    const bar = venueActionBar(
      venue({ websiteUrl: 'http://example.com/site', socialUrl: 'https://example.com/social' }),
      'ios',
      NOW,
    );
    expect(bar.link?.kind).toBe('social');
  });

  it('暫停營業：常態招商也不放「報名」（招商可能已不適用），改放官網；導航、電話照常', () => {
    const bar = venueActionBar(
      venue({
        status: 'temporarily_closed',
        contactPhone: '04-2222-3333',
        websiteUrl: 'https://example.com/site',
        recruitments: [rec('a', 'always_open')],
      }),
      'ios',
      NOW,
    );
    expect(bar.link?.kind).toBe('website');
    expect(bar.navigate).not.toBeNull();
    expect(bar.call?.number).toBe('04-2222-3333');
    // 沒有官網、社群：這一格不放
    expect(venueActionBar(venue({ status: 'temporarily_closed', recruitments: [rec('a', 'always_open')] }), 'ios', NOW).link).toBeNull();
  });

  it('已歇業：不放導航與報名（已經不能來擺攤）；電話、官網留著（問搬到哪裡、看公告）', () => {
    const bar = venueActionBar(
      venue({
        status: 'permanently_closed',
        contactPhone: '04-2222-3333',
        websiteUrl: 'https://example.com/site',
        recruitments: [rec('a', 'always_open')],
      }),
      'ios',
      NOW,
    );
    expect(bar.navigate).toBeNull();
    expect(bar.link?.kind).toBe('website');
    expect(bar.call).not.toBeNull();
    expect(venueActionBar(venue({ status: 'permanently_closed', recruitments: [rec('a', 'always_open')] }), 'ios', NOW)).toEqual({
      navigate: null,
      call: null,
      link: null,
    });
  });
});

describe('電話的文字', () => {
  const plain = venueActionBar(venue({ contactPhone: '0912-345-678' }), 'ios', NOW).call;
  const withExt = venueActionBar(venue({ contactPhone: '04-2222-3333 轉 123' }), 'ios', NOW).call;

  it('無障礙名稱以畫面上的「電話」開頭，接號碼；有分機一起念', () => {
    expect(plain && callAccessibilityLabel(plain)).toBe('電話 0912-345-678');
    expect(withExt && callAccessibilityLabel(withExt)).toBe('電話 04-2222-3333，接通後轉分機 123');
  });

  it('撥號提示只有分機才需要', () => {
    expect(plain && dialExtensionHint(plain)).toBeNull();
    expect(withExt && dialExtensionHint(withExt)).toBe('接通後請轉分機 123');
  });

  it('不能撥號時給完整號碼（含分機）', () => {
    expect(withExt && dialFailedMessage(withExt)).toBe('這支裝置不能直接撥號，請用手機撥 04-2222-3333 轉 123。');
  });
});
