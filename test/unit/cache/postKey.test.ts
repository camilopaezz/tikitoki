import { describe, expect, it } from 'vitest';
import { normalizePostUrl, sentMediaKey } from '../../../src/cache/postKey.js';

const options = { targetSizeMb: 45, crossfadeSeconds: 0.4, silentSlideSeconds: 3 };

describe('normalizePostUrl', () => {
  it.each([
    ['https://x.com/user/status/123?s=20&t=abc', 'https://x.com/i/status/123'],
    ['https://mobile.twitter.com/Other/status/123/#x', 'https://x.com/i/status/123'],
    ['https://x.com/user/status/123/photo/2', 'https://x.com/i/status/123/video/2'],
    ['https://www.instagram.com/reel/AbC_-1/?igsh=xyz', 'https://www.instagram.com/reel/AbC_-1/'],
    ['https://instagram.com/reels/AbC_-1', 'https://www.instagram.com/reel/AbC_-1/'],
    [
      'https://www.instagram.com/someone/p/AbC/?img_index=2&utm_source=ig',
      'https://www.instagram.com/p/AbC/',
    ],
    [
      'https://www.tiktok.com/@some.user/video/777?_r=1&_t=abc&is_from_webapp=1',
      'https://www.tiktok.com/@/video/777',
    ],
    ['https://m.tiktok.com/@/photo/777', 'https://www.tiktok.com/@/photo/777'],
    ['https://www.tiktok.com/t/ZTabc/?k=1', 'https://www.tiktok.com/t/ZTabc'],
  ])('%s -> %s', (url, expected) => {
    expect(normalizePostUrl(url)).toBe(expected);
  });

  it('keeps shortcode case, since it identifies the post', () => {
    expect(normalizePostUrl('https://instagram.com/p/abc')).not.toBe(
      normalizePostUrl('https://instagram.com/p/ABC'),
    );
  });

  it.each([
    'not a url',
    'https://x.com/user',
    'https://www.tiktok.com/',
    'https://vt.tiktok.com/ZSabc/',
    'https://www.instagram.com/share/reel/TOKEN/',
    'https://www.instagram.com/stories/user/123/',
    'https://www.instagram.com/reels/audio/111/',
    'https://evil-tiktok.com/@u/video/1',
  ])('does not recognize %s', (url) => {
    expect(normalizePostUrl(url)).toBeUndefined();
  });
});

describe('sentMediaKey', () => {
  const url = 'https://x.com/u/status/123';

  it('separates modes and every render option', () => {
    const keys = [
      sentMediaKey(url, 'passthrough', options),
      sentMediaKey(url, 'xrender', options),
      sentMediaKey(url, 'sticker', options),
      sentMediaKey(url, 'passthrough', { ...options, targetSizeMb: 20 }),
      sentMediaKey(url, 'passthrough', { ...options, crossfadeSeconds: 1 }),
      sentMediaKey(url, 'passthrough', { ...options, silentSlideSeconds: 9 }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('has no key for unrecognized links', () => {
    expect(sentMediaKey('https://x.com/user', 'passthrough', options)).toBeUndefined();
  });
});
