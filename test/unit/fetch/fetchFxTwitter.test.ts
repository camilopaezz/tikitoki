import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { FxTwitterError, fetchFxTwitter } from '../../../src/fetch/fetchFxTwitter.js';
import { TwitterChromeMapError } from '../../../src/fetch/mapTwitterChrome.js';

const fixture = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../../fixtures/twitter/fxtwitter-quote-of-video.json',
  ),
  'utf8',
);

function respond(status: number, body: string) {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    text: async () => body,
  }) as unknown as typeof fetch;
}

const opts = (fetchImpl: typeof fetch) => ({
  statusId: '2133882660305113363',
  sourceUrl: 'https://x.com/xinspiteofx/status/2133882660305113363',
  fetchImpl,
});

describe('fetchFxTwitter', () => {
  it('maps a quote-of-video post to chrome', async () => {
    const fetchImpl = respond(200, fixture);
    const chrome = await fetchFxTwitter(opts(fetchImpl));

    expect(String(vi.mocked(fetchImpl).mock.calls[0][0])).toBe(
      'https://api.fxtwitter.com/status/2133882660305113363',
    );
    expect(chrome.layoutKind).toBe('quote_of_video');
    expect(chrome.statusId).toBe('2133882660305113363');
    expect(chrome.outer.author.handle).toBe('xinspiteofx');
    expect(chrome.outer.author.avatarUrl).toMatch(/_400x400\.jpg$/);
    expect(chrome.outer.text.displayText).toMatch(/^Baron Harkonnen/);
    expect(chrome.quote?.author.handle).toBe('infolibnews');
    expect(chrome.primaryVideo.url).toContain('1920x1080');
    expect(chrome.primaryVideo.width).toBe(1920);
    expect(chrome.primaryVideo.durationSec).toBeCloseTo(81.464);
    expect(chrome.primaryVideo.posterUrl).toContain('amplify_video_thumb');
  });

  it('throws FxTwitterError on a 404 JSON body', async () => {
    const fetchImpl = respond(404, '{"code":404,"message":"NOT_FOUND","tweet":null}');
    await expect(fetchFxTwitter(opts(fetchImpl))).rejects.toThrow(FxTwitterError);
  });

  it('throws FxTwitterError on a non-JSON body', async () => {
    const fetchImpl = respond(200, '<!DOCTYPE html><html></html>');
    await expect(fetchFxTwitter(opts(fetchImpl))).rejects.toThrow(FxTwitterError);
  });

  it('surfaces mapping errors for posts without video', async () => {
    const body = JSON.stringify({ code: 200, tweet: { id: '1', text: 'hi', author: {} } });
    await expect(fetchFxTwitter(opts(respond(200, body)))).rejects.toThrow(TwitterChromeMapError);
  });
});
