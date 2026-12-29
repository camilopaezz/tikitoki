import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { GrammyError } from 'grammy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  createReadStream: vi.fn(() => Readable.from(['x'])),
}));

import { type RunPostOptions, runPost } from '../../../src/bot/runPost.js';
import { SentMediaStore } from '../../../src/cache/sentMediaStore.js';

const URL_A = 'https://x.com/user/status/123?s=20';
const URL_B = 'https://twitter.com/i/status/123?t=other';

function telegramError(code: number, description: string) {
  return new GrammyError(
    'Call failed',
    { ok: false, error_code: code, description },
    'sendVideo',
    {},
  );
}

/** Fake chat whose uploads get ids from a counter and whose resends echo the id. */
function fakeCtx() {
  let nextId = 0;
  const message = (type: string, media: unknown, extra = {}) => {
    const id = ++nextId;
    const file_id = typeof media === 'string' ? media : `file-${id}`;
    const body = type === 'photo' ? [{ file_id: `small-${id}` }, { file_id }] : { file_id };
    return { message_id: id, chat: { id: 1 }, [type]: body, ...extra };
  };
  return {
    chat: { id: 1 },
    replyWithVideo: vi.fn(async (media: unknown): Promise<unknown> => message('video', media)),
    replyWithPhoto: vi.fn(async (media: unknown): Promise<unknown> => message('photo', media)),
    replyWithAnimation: vi.fn(async (media: unknown) => message('animation', media)),
    replyWithMediaGroup: vi.fn(
      async (items: { type: string; media: unknown }[]): Promise<unknown[]> =>
        items.map((item) => message(item.type, item.media, { media_group_id: 'g' })),
    ),
    api: {
      editMessageText: vi.fn().mockResolvedValue(true),
      deleteMessages: vi.fn().mockResolvedValue(true),
    },
  };
}

describe('runPost', () => {
  let dir: string;
  let store: SentMediaStore;
  let ctx: ReturnType<typeof fakeCtx>;
  const worker = vi.fn();

  const run = (overrides: Partial<RunPostOptions> = {}) =>
    runPost({
      ctx: ctx as never,
      placeholderId: 99,
      userId: 42,
      url: URL_A,
      mode: 'passthrough',
      worker,
      outputOptions: { targetSizeMb: 45, crossfadeSeconds: 0.4, silentSlideSeconds: 3 },
      sentMedia: store,
      ...overrides,
    });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'run-post-'));
    store = new SentMediaStore({ path: join(dir, 'store.json'), ttlDays: 1 });
    ctx = fakeCtx();
    worker.mockReset().mockResolvedValue({ outputPath: '/tmp/out.mp4', kind: 'video' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it('resends by file id when the same post is linked differently', async () => {
    await run();
    await run({ url: URL_B });
    expect(worker).toHaveBeenCalledOnce();
    expect(ctx.replyWithVideo).toHaveBeenLastCalledWith('file-1');
    expect(ctx.api.editMessageText).toHaveBeenLastCalledWith(1, 99, 'Done!');
  });

  it('downloads again for another mode or render option', async () => {
    await run();
    await run({ mode: 'xrender' });
    await run({
      outputOptions: { targetSizeMb: 20, crossfadeSeconds: 0.4, silentSlideSeconds: 3 },
    });
    expect(worker).toHaveBeenCalledTimes(3);
  });

  it('resends a silent video as the animation Telegram turned it into', async () => {
    ctx.replyWithVideo.mockResolvedValue({
      message_id: 1,
      chat: { id: 1 },
      animation: { file_id: 'gif' },
      document: { file_id: 'gif' },
    });
    await run({ mode: 'sticker' });
    await run({ mode: 'sticker' });
    expect(worker).toHaveBeenCalledOnce();
    expect(ctx.replyWithAnimation).toHaveBeenCalledWith('gif');
  });

  it('resends every album file in order, using the largest photo size', async () => {
    const media = Array.from({ length: 11 }, (_, i) => ({
      type: i === 1 ? 'video' : 'photo',
      path: `/tmp/${i}`,
    }));
    worker.mockResolvedValue({ outputPath: '/tmp/0', kind: 'album', media });
    await run();
    await run();
    expect(worker).toHaveBeenCalledOnce();
    expect(ctx.replyWithMediaGroup.mock.calls[1][0]).toEqual(
      media.slice(0, 10).map(({ type }, i) => ({ type, media: `file-${i + 1}` })),
    );
    expect(ctx.replyWithPhoto).toHaveBeenLastCalledWith('file-11');
  });

  it('does not cache an album holding a file it could not resend', async () => {
    worker.mockResolvedValue({ outputPath: '/a', kind: 'image', images: ['/a', '/b'] });
    ctx.replyWithMediaGroup.mockResolvedValue([
      { message_id: 1, chat: { id: 1 }, photo: [{ file_id: 'a' }] },
      { message_id: 2, chat: { id: 1 }, media_group_id: 'g', animation: { file_id: 'b' } },
    ]);
    await run();
    await run();
    expect(worker).toHaveBeenCalledTimes(2);
  });

  it('downloads again and stores the new id when Telegram rejects the old one', async () => {
    await run();
    ctx.replyWithVideo.mockRejectedValueOnce(
      telegramError(400, 'Bad Request: wrong file identifier/HTTP URL specified'),
    );
    await run();
    expect(worker).toHaveBeenCalledTimes(2);
    await run();
    expect(worker).toHaveBeenCalledTimes(2);
    expect(ctx.replyWithVideo).toHaveBeenLastCalledWith('file-2');
  });

  it('removes the part of a rejected album that was already resent', async () => {
    const images = Array.from({ length: 11 }, (_, i) => `/tmp/${i}.jpg`);
    worker.mockResolvedValue({ outputPath: images[0], kind: 'image', images });
    await run();
    ctx.replyWithPhoto.mockRejectedValueOnce(telegramError(400, 'Bad Request: wrong file'));
    await run();
    expect(worker).toHaveBeenCalledTimes(2);
    expect(ctx.api.deleteMessages).toHaveBeenCalledWith(
      1,
      Array.from({ length: 10 }, (_, i) => i + 12),
    );
  });

  it('keeps the entry and does not download on errors unrelated to the file', async () => {
    await run();
    ctx.replyWithVideo.mockRejectedValueOnce(telegramError(429, 'Too Many Requests'));
    await expect(run()).rejects.toThrow('Too Many Requests');
    expect(worker).toHaveBeenCalledOnce();
    await run();
    expect(worker).toHaveBeenCalledOnce();
  });

  it('does not cache a render with missing parts', async () => {
    worker.mockResolvedValueOnce({ outputPath: '/tmp/out.mp4', incomplete: true });
    await run({ mode: 'xrender' });
    await run({ mode: 'xrender' });
    expect(worker).toHaveBeenCalledTimes(2);
  });

  it('caches nothing when the upload fails', async () => {
    ctx.replyWithVideo.mockRejectedValueOnce(new Error('upload failed'));
    await expect(run()).rejects.toThrow('upload failed');
    await run();
    expect(worker).toHaveBeenCalledTimes(2);
  });

  it('bypassCache always runs the worker and leaves the stored id alone', async () => {
    await run();
    await run({ bypassCache: true });
    expect(worker).toHaveBeenCalledTimes(2);
    await run();
    expect(ctx.replyWithVideo).toHaveBeenLastCalledWith('file-1');
  });

  it('matches different TikTok short links to one post', async () => {
    const fetchMock = vi.fn(async () => ({
      url: 'https://www.tiktok.com/@user/video/777?_r=1',
    }));
    vi.stubGlobal('fetch', fetchMock);
    await run({ url: 'https://vm.tiktok.com/AAA/' });
    await run({ url: 'https://vt.tiktok.com/BBB/' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(worker).toHaveBeenCalledOnce();
    expect(worker.mock.calls[0][0].url).toBe('https://www.tiktok.com/@user/video/777?_r=1');
  });
});
