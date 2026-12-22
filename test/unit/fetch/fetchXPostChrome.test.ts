import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TwitterChromeMapError } from '../../../src/fetch/mapTwitterChrome.js';

const fetchFxTwitter = vi.fn();
const fetchTwitterSyndication = vi.fn();

vi.mock('../../../src/fetch/fetchFxTwitter.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchFxTwitter: (...args: unknown[]) => fetchFxTwitter(...args),
}));
vi.mock('../../../src/fetch/fetchTwitterSyndication.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchTwitterSyndication: (...args: unknown[]) => fetchTwitterSyndication(...args),
}));

const { FxTwitterError } = await import('../../../src/fetch/fetchFxTwitter.js');
const { TwitterSyndicationError } = await import('../../../src/fetch/fetchTwitterSyndication.js');
const { fetchXPostChrome } = await import('../../../src/fetch/fetchXPostChrome.js');

const opts = { statusId: '1', sourceUrl: 'https://x.com/a/status/1' };

describe('fetchXPostChrome', () => {
  beforeEach(() => {
    fetchFxTwitter.mockReset();
    fetchTwitterSyndication.mockReset();
  });

  it('uses FxTwitter when it succeeds', async () => {
    fetchFxTwitter.mockResolvedValue({ statusId: '1' });
    await expect(fetchXPostChrome(opts)).resolves.toEqual({ statusId: '1' });
    expect(fetchTwitterSyndication).not.toHaveBeenCalled();
  });

  it('falls back to syndication when FxTwitter fails', async () => {
    fetchFxTwitter.mockRejectedValue(new FxTwitterError('down', 500));
    fetchTwitterSyndication.mockResolvedValue({ statusId: '1', via: 'syndication' });
    await expect(fetchXPostChrome(opts)).resolves.toEqual({ statusId: '1', via: 'syndication' });
  });

  it('does not fall back on mapping errors', async () => {
    fetchFxTwitter.mockRejectedValue(new TwitterChromeMapError('no video'));
    await expect(fetchXPostChrome(opts)).rejects.toThrow(TwitterChromeMapError);
    expect(fetchTwitterSyndication).not.toHaveBeenCalled();
  });

  it('keeps the syndication status code when both fail', async () => {
    fetchFxTwitter.mockRejectedValue(new FxTwitterError('down', 500));
    fetchTwitterSyndication.mockRejectedValue(new TwitterSyndicationError('Forbidden', 403));
    const err = await fetchXPostChrome(opts).catch((e) => e);
    expect(err).toBeInstanceOf(TwitterSyndicationError);
    expect(err.statusCode).toBe(403);
    expect(err.message).toContain('down');
  });
});
