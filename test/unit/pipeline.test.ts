import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveTikTokUrl = vi.fn();
const dumpJson = vi.fn();
const downloadSlideshow = vi.fn();
const downloadVideo = vi.fn();
const renderSlideshow = vi.fn();
const resolveInstagramUrl = vi.fn();
const resolveTwitterUrl = vi.fn();
const dumpInstagramCarousel = vi.fn();
const downloadInstagramCarousel = vi.fn();
const extractMusicFromDir = vi.fn();
const fetchXPostChrome = vi.fn();
const downloadXAssets = vi.fn();
const renderXPost = vi.fn();

vi.mock('../../src/fetch/resolveUrl.js', () => ({
  resolveTikTokUrl: (...args: unknown[]) => resolveTikTokUrl(...args),
  // classify re-exports nothing from here; rewriteToVideoUrl unused by pipeline.
}));
vi.mock('../../src/fetch/dumpJson.js', () => ({
  dumpJson: (...args: unknown[]) => dumpJson(...args),
}));
vi.mock('../../src/fetch/downloadSlideshow.js', () => ({
  downloadSlideshow: (...args: unknown[]) => downloadSlideshow(...args),
}));
vi.mock('../../src/fetch/downloadVideo.js', () => ({
  downloadVideo: (...args: unknown[]) => downloadVideo(...args),
}));
vi.mock('../../src/render/renderSlideshow.js', () => ({
  renderSlideshow: (...args: unknown[]) => renderSlideshow(...args),
}));
vi.mock('../../src/fetch/resolveInstagramUrl.js', () => ({
  resolveInstagramUrl: (...args: unknown[]) => resolveInstagramUrl(...args),
}));
vi.mock('../../src/fetch/resolveTwitterUrl.js', () => ({
  resolveTwitterUrl: (...args: unknown[]) => resolveTwitterUrl(...args),
}));
vi.mock('../../src/fetch/fetchXPostChrome.js', () => ({
  fetchXPostChrome: (...args: unknown[]) => fetchXPostChrome(...args),
}));
vi.mock('../../src/fetch/downloadXAssets.js', () => ({
  downloadXAssets: (...args: unknown[]) => downloadXAssets(...args),
}));
vi.mock('../../src/render/x/renderXPost.js', () => ({
  renderXPost: (...args: unknown[]) => renderXPost(...args),
}));
const makeStickerVideo = vi.fn();
vi.mock('../../src/render/sticker.js', () => ({
  makeStickerVideo: (...args: unknown[]) => makeStickerVideo(...args),
}));
vi.mock('../../src/fetch/extractInstagramMusic.js', () => ({
  extractMusicFromDir: (...args: unknown[]) => extractMusicFromDir(...args),
}));
vi.mock('../../src/fetch/downloadInstagramCarousel.js', () => ({
  downloadInstagramCarousel: (...args: unknown[]) => downloadInstagramCarousel(...args),
}));
vi.mock('../../src/fetch/dumpInstagramCarousel.js', () => {
  class MixedCarouselError extends Error {
    constructor() {
      super('Mixed carousels (images + videos) are not supported yet.');
      this.name = 'MixedCarouselError';
    }
  }
  return {
    dumpInstagramCarousel: (...args: unknown[]) => dumpInstagramCarousel(...args),
    MixedCarouselError,
  };
});

import type { Config } from '../../src/config/index.js';
import type { PostInfo } from '../../src/fetch/classify.js';
import { MixedCarouselError } from '../../src/fetch/dumpInstagramCarousel.js';
import { createPipeline } from '../../src/pipeline.js';

const config: Config = {
  botToken: 'test-token',
  cookiesPath: undefined,
  instagramCookiesPath: undefined,
  twitterCookiesPath: undefined,
  concurrency: 2,
  cooldownSeconds: 30,
  hourlyCap: 60,
  targetSizeMb: 45,
  crossfadeSeconds: 0.4,
  silentSlideSeconds: 3,
};

function baseJob() {
  return { jobId: 'pipe-test', userId: 1, url: 'https://www.tiktok.com/@user/photo/123' };
}

describe('createPipeline', () => {
  beforeEach(() => {
    resolveTikTokUrl.mockReset();
    dumpJson.mockReset();
    downloadSlideshow.mockReset();
    downloadVideo.mockReset();
    renderSlideshow.mockReset();
    resolveInstagramUrl.mockReset();
    resolveTwitterUrl.mockReset();
    dumpInstagramCarousel.mockReset();
    downloadInstagramCarousel.mockReset();
    extractMusicFromDir.mockReset();
    fetchXPostChrome.mockReset();
    downloadXAssets.mockReset();
    renderXPost.mockReset();
  });

  it('runs the slideshow path: fetch -> download -> render -> upload', async () => {
    const job = baseJob();
    resolveTikTokUrl.mockResolvedValue({
      url: 'https://www.tiktok.com/@user/photo/123',
      isSlideshow: true,
    });
    const info: PostInfo = { album: true, duration: 9, thumbnails: [{ url: 'http://x/1' }] };
    dumpJson.mockResolvedValue(info);
    downloadSlideshow.mockResolvedValue({
      images: ['/tmp/a.jpg', '/tmp/b.jpg'],
      audio: '/tmp/audio.m4a',
      duration: 9,
    });
    renderSlideshow.mockResolvedValue({ outputPath: '/tmp/out.mp4' });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Rendering', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/out.mp4' });

    expect(resolveTikTokUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(dumpJson).toHaveBeenCalledWith(
      expect.objectContaining({ isSlideshow: true, url: job.url, jobId: job.jobId }),
    );
    expect(dumpJson.mock.calls[0][0].pagesDir).toBeTruthy();
    expect(downloadSlideshow).toHaveBeenCalledWith({
      info,
      outDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(renderSlideshow).toHaveBeenCalledWith({
      jobId: job.jobId,
      images: ['/tmp/a.jpg', '/tmp/b.jpg'],
      audioPath: '/tmp/audio.m4a',
      audioDuration: 9,
      audioStartMs: undefined,
      targetSizeMb: 45,
      crossfadeSeconds: 0.4,
      silentSlideSeconds: 3,
    });
    expect(downloadVideo).not.toHaveBeenCalled();
  });

  it('runs the video path: fetch -> download -> upload (skips Rendering)', async () => {
    const job = { ...baseJob(), jobId: 'pipe-test-video' };
    resolveTikTokUrl.mockResolvedValue({
      url: 'https://www.tiktok.com/@user/video/123',
      isSlideshow: false,
    });
    const info: PostInfo = { formats: [{ vcodec: 'h264', height: 1080, width: 1920 }] };
    dumpJson.mockResolvedValue(info);
    downloadVideo.mockResolvedValue('/tmp/video.mp4');

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/video.mp4', kind: 'video' });

    expect(resolveTikTokUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(dumpJson).toHaveBeenCalledWith(
      expect.objectContaining({
        isSlideshow: false,
        url: 'https://www.tiktok.com/@user/video/123',
        jobId: job.jobId,
      }),
    );
    expect(dumpJson.mock.calls[0][0].pagesDir).toBeUndefined();
    expect(downloadVideo).toHaveBeenCalledWith({
      url: 'https://www.tiktok.com/@user/video/123',
      outDir: expect.any(String),
      cookiesPath: undefined,
      maxSizeMb: 45,
      jobId: job.jobId,
    });
    expect(downloadSlideshow).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('passes cookiesPath through to dumpJson and downloadVideo', async () => {
    const job = { ...baseJob(), jobId: 'pipe-test-cookies' };
    const withCookies: Config = { ...config, cookiesPath: '/data/cookies.txt' };
    resolveTikTokUrl.mockResolvedValue({ url: job.url, isSlideshow: false });
    dumpJson.mockResolvedValue({ formats: [{ vcodec: 'h264', height: 720 }] });
    downloadVideo.mockResolvedValue('/tmp/video.mp4');

    const onStage = vi.fn().mockResolvedValue(undefined);
    const runPipeline = createPipeline({ config: withCookies });
    await runPipeline(job, onStage);

    expect(dumpJson).toHaveBeenCalledWith(
      expect.objectContaining({ cookiesPath: '/data/cookies.txt' }),
    );
    expect(downloadVideo).toHaveBeenCalledWith(
      expect.objectContaining({ cookiesPath: '/data/cookies.txt' }),
    );
  });

  it('propagates errors from downloadVideo without entering Rendering', async () => {
    const job = { ...baseJob(), jobId: 'pipe-test-err' };
    resolveTikTokUrl.mockResolvedValue({ url: job.url, isSlideshow: false });
    dumpJson.mockResolvedValue({ formats: [{ vcodec: 'h264', height: 720 }] });
    downloadVideo.mockRejectedValue(new Error('yt-dlp exploded'));

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    await expect(runPipeline(job, onStage)).rejects.toThrow('yt-dlp exploded');
    expect(stages).toEqual(['Fetching']);
    expect(onStage).not.toHaveBeenCalledWith('Rendering');
    expect(onStage).not.toHaveBeenCalledWith('Uploading');
  });

  it('propagates errors from renderSlideshow after Rendering is announced', async () => {
    const job = { ...baseJob(), jobId: 'pipe-test-render-err' };
    resolveTikTokUrl.mockResolvedValue({ url: job.url, isSlideshow: true });
    dumpJson.mockResolvedValue({ album: true, thumbnails: [{ url: 'http://x/1' }] });
    downloadSlideshow.mockResolvedValue({ images: ['/tmp/a.jpg'], duration: 3 });
    renderSlideshow.mockRejectedValue(new Error('ffmpeg died'));

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    await expect(runPipeline(job, onStage)).rejects.toThrow('ffmpeg died');
    expect(stages).toEqual(['Fetching', 'Rendering']);
    expect(onStage).not.toHaveBeenCalledWith('Uploading');
  });

  it('routes Instagram reel URLs through downloadVideo with instagramCookiesPath', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-reel',
      url: 'https://www.instagram.com/reel/DYXQG03PTPI/',
    };
    const withIgCookies: Config = { ...config, instagramCookiesPath: '/data/ig-cookies.txt' };
    resolveInstagramUrl.mockResolvedValue({
      url: 'https://www.instagram.com/reel/DYXQG03PTPI/',
      isCarousel: false,
      isReel: true,
    });
    downloadVideo.mockResolvedValue('/tmp/ig-reel.mp4');

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config: withIgCookies });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/ig-reel.mp4', kind: 'video' });

    expect(resolveInstagramUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(dumpInstagramCarousel).not.toHaveBeenCalled();
    expect(downloadVideo).toHaveBeenCalledWith({
      url: 'https://www.instagram.com/reel/DYXQG03PTPI/',
      outDir: expect.any(String),
      cookiesPath: '/data/ig-cookies.txt',
      maxSizeMb: 45,
      jobId: job.jobId,
      platform: 'instagram',
    });
    expect(resolveTikTokUrl).not.toHaveBeenCalled();
    expect(dumpJson).not.toHaveBeenCalled();
    expect(downloadInstagramCarousel).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('routes Instagram carousel URLs through dump -> download -> render', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-carousel',
      url: 'https://www.instagram.com/p/DZx_kFmGLwy/',
      mode: 'slideshow' as const,
    };
    const withIgCookies: Config = { ...config, instagramCookiesPath: '/data/ig-cookies.txt' };
    resolveInstagramUrl.mockResolvedValue({
      url: 'https://www.instagram.com/p/DZx_kFmGLwy/',
      isCarousel: true,
      isReel: false,
    });
    const entries = [
      {
        id: 'a',
        thumbnails: [{ url: 'http://cdn/1.jpg', width: 1080, height: 1080 }],
      },
      {
        id: 'b',
        thumbnails: [{ url: 'http://cdn/2.jpg', width: 1080, height: 1080 }],
      },
    ];
    dumpInstagramCarousel.mockResolvedValue({ entries });
    extractMusicFromDir.mockReturnValue({
      url: 'http://cdn/audio.m4a',
      duration: 12,
      startTimeMs: 28000,
    });
    downloadInstagramCarousel.mockResolvedValue({
      images: ['/tmp/ig/images/slide_000.jpg', '/tmp/ig/images/slide_001.jpg'],
      audio: '/tmp/ig/audio.m4a',
      duration: 12,
      audioStartMs: 28000,
    });
    renderSlideshow.mockResolvedValue({ outputPath: '/tmp/ig-out.mp4' });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config: withIgCookies });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Rendering', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/ig-out.mp4' });

    expect(resolveInstagramUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(dumpInstagramCarousel).toHaveBeenCalledWith({
      url: 'https://www.instagram.com/p/DZx_kFmGLwy/',
      cookiesPath: '/data/ig-cookies.txt',
      pagesDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(extractMusicFromDir).toHaveBeenCalledWith(expect.any(String));
    expect(downloadInstagramCarousel).toHaveBeenCalledWith({
      entries,
      music: { url: 'http://cdn/audio.m4a', duration: 12, startTimeMs: 28000 },
      outDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(renderSlideshow).toHaveBeenCalledWith({
      jobId: job.jobId,
      images: ['/tmp/ig/images/slide_000.jpg', '/tmp/ig/images/slide_001.jpg'],
      audioPath: '/tmp/ig/audio.m4a',
      audioDuration: 12,
      audioStartMs: 28000,
      targetSizeMb: 45,
      crossfadeSeconds: 0.4,
      silentSlideSeconds: 3,
    });
    expect(resolveTikTokUrl).not.toHaveBeenCalled();
    expect(dumpJson).not.toHaveBeenCalled();
    expect(downloadVideo).not.toHaveBeenCalled();
    expect(downloadSlideshow).not.toHaveBeenCalled();
  });

  it('rejects video entries only when rendering a slideshow', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-mixed',
      url: 'https://www.instagram.com/p/mixed/',
      mode: 'slideshow' as const,
    };
    resolveInstagramUrl.mockResolvedValue({ url: job.url, isCarousel: true, isReel: false });
    dumpInstagramCarousel.mockResolvedValue({
      entries: [{ id: 'video', hasVideo: true, videos: [{ url: 'https://cdn/v.mp4' }] }],
    });
    await expect(createPipeline({ config })(job, vi.fn())).rejects.toBeInstanceOf(
      MixedCarouselError,
    );
    expect(downloadInstagramCarousel).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('downloads a single Instagram image and skips Rendering', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-single',
      url: 'https://www.instagram.com/p/single/',
    };
    const withIgCookies: Config = { ...config, instagramCookiesPath: '/data/ig-cookies.txt' };
    resolveInstagramUrl.mockResolvedValue({
      url: job.url,
      isCarousel: true,
      isReel: false,
    });
    const entries = [
      {
        id: 'a',
        thumbnails: [{ url: 'http://cdn/1.jpg', width: 1080, height: 1350 }],
      },
    ];
    dumpInstagramCarousel.mockResolvedValue({ entries });
    downloadInstagramCarousel.mockResolvedValue({
      images: ['/tmp/ig/images/slide_000.jpg'],
    });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config: withIgCookies });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({
      outputPath: '/tmp/ig/images/slide_000.jpg',
      kind: 'image',
      images: ['/tmp/ig/images/slide_000.jpg'],
    });
    expect(downloadInstagramCarousel).toHaveBeenCalledWith({
      entries,
      music: {},
      maxSizeMb: 45,
      outDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(extractMusicFromDir).not.toHaveBeenCalled();
    expect(downloadVideo).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('keeps Instagram reels on downloadVideo even when a dump would return cover images', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-reel-not-photo',
      url: 'https://www.instagram.com/reel/PHOTO/',
    };
    resolveInstagramUrl.mockResolvedValue({
      url: job.url,
      isCarousel: false,
      isReel: true,
    });
    dumpInstagramCarousel.mockResolvedValue({
      entries: [
        {
          id: 'reel-cover',
          thumbnails: [{ url: 'http://cdn/reel.jpg', width: 1080, height: 1920 }],
        },
      ],
    });
    downloadVideo.mockResolvedValue('/tmp/ig-reel.mp4');

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/ig-reel.mp4', kind: 'video' });
    expect(dumpInstagramCarousel).not.toHaveBeenCalled();
    expect(downloadInstagramCarousel).not.toHaveBeenCalled();
    expect(downloadVideo).toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('downloads a multi-image carousel as photos when mode is passthrough', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-album',
      url: 'https://www.instagram.com/p/DZx_kFmGLwy/',
    };
    resolveInstagramUrl.mockResolvedValue({
      url: job.url,
      isCarousel: true,
      isReel: false,
    });
    const entries = [
      { id: 'a', thumbnails: [{ url: 'http://cdn/1.jpg', width: 1080, height: 1080 }] },
      { id: 'b', thumbnails: [{ url: 'http://cdn/2.jpg', width: 1080, height: 1080 }] },
    ];
    dumpInstagramCarousel.mockResolvedValue({ entries });
    downloadInstagramCarousel.mockResolvedValue({
      images: ['/tmp/ig/images/slide_000.jpg', '/tmp/ig/images/slide_001.jpg'],
    });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({
      outputPath: '/tmp/ig/images/slide_000.jpg',
      kind: 'image',
      images: ['/tmp/ig/images/slide_000.jpg', '/tmp/ig/images/slide_001.jpg'],
    });
    expect(downloadInstagramCarousel).toHaveBeenCalledWith({
      entries,
      music: {},
      maxSizeMb: 45,
      outDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(extractMusicFromDir).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
    expect(downloadVideo).not.toHaveBeenCalled();
  });

  it('renders a single Instagram image as a slideshow when mode is slideshow', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-ig-single-ss',
      url: 'https://www.instagram.com/p/single/',
      mode: 'slideshow' as const,
    };
    resolveInstagramUrl.mockResolvedValue({
      url: job.url,
      isCarousel: true,
      isReel: false,
    });
    const entries = [
      { id: 'a', thumbnails: [{ url: 'http://cdn/1.jpg', width: 1080, height: 1350 }] },
    ];
    dumpInstagramCarousel.mockResolvedValue({ entries });
    extractMusicFromDir.mockReturnValue({ url: 'http://cdn/audio.m4a', duration: 8 });
    downloadInstagramCarousel.mockResolvedValue({
      images: ['/tmp/ig/images/slide_000.jpg'],
      audio: '/tmp/ig/audio.m4a',
      duration: 8,
    });
    renderSlideshow.mockResolvedValue({ outputPath: '/tmp/ig-single.mp4' });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Rendering', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/ig-single.mp4' });
    expect(downloadInstagramCarousel).toHaveBeenCalledWith({
      entries,
      music: { url: 'http://cdn/audio.m4a', duration: 8 },
      outDir: expect.any(String),
      jobId: job.jobId,
    });
    expect(renderSlideshow).toHaveBeenCalled();
    expect(downloadVideo).not.toHaveBeenCalled();
  });

  it('rejects slideshow mode for non-Instagram URLs', async () => {
    const job = {
      ...baseJob(),
      url: 'https://www.tiktok.com/@u/video/1',
      mode: 'slideshow' as const,
    };
    const runPipeline = createPipeline({ config });
    await expect(runPipeline(job, async () => {})).rejects.toThrow(
      'Slideshow render only works with Instagram links.',
    );
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('routes Twitter/X status URLs through downloadVideo with twitterCookiesPath', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-twitter',
      url: 'https://x.com/user/status/1234567890',
    };
    const withTwitterCookies: Config = {
      ...config,
      twitterCookiesPath: '/data/twitter-cookies.txt',
    };
    resolveTwitterUrl.mockResolvedValue({
      url: 'https://x.com/user/status/1234567890',
    });
    downloadVideo.mockResolvedValue('/tmp/twitter.mp4');

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({ config: withTwitterCookies });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/twitter.mp4', kind: 'video' });

    expect(resolveTwitterUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(downloadVideo).toHaveBeenCalledWith({
      url: 'https://x.com/user/status/1234567890',
      outDir: expect.any(String),
      cookiesPath: '/data/twitter-cookies.txt',
      maxSizeMb: 45,
      jobId: job.jobId,
      platform: 'twitter',
    });
    expect(resolveTikTokUrl).not.toHaveBeenCalled();
    expect(resolveInstagramUrl).not.toHaveBeenCalled();
    expect(dumpJson).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('routes twitter.com URLs the same as x.com', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-twitter-com',
      url: 'https://twitter.com/user/status/99',
    };
    resolveTwitterUrl.mockResolvedValue({ url: 'https://x.com/user/status/99' });
    downloadVideo.mockResolvedValue('/tmp/twitter.mp4');

    const onStage = vi.fn().mockResolvedValue(undefined);
    const runPipeline = createPipeline({ config });
    await runPipeline(job, onStage);

    expect(resolveTwitterUrl).toHaveBeenCalledWith(job.url, job.jobId);
    expect(downloadVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://x.com/user/status/99',
        platform: 'twitter',
      }),
    );
    expect(resolveTikTokUrl).not.toHaveBeenCalled();
  });

  it('runs xrender: chrome → assets → renderXPost with Rendering stage', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-xrender',
      url: 'https://x.com/user/status/1234567890',
      mode: 'xrender' as const,
    };
    resolveTwitterUrl.mockResolvedValue({ url: 'https://x.com/user/status/1234567890' });
    const chrome = {
      layoutKind: 'simple_video',
      statusId: '1234567890',
      sourceUrl: 'https://x.com/user/status/1234567890',
    };
    fetchXPostChrome.mockResolvedValue(chrome);
    const assets = {
      layoutKind: 'simple_video',
      primaryVideo: { path: '/v.mp4' },
      incomplete: true,
    };
    downloadXAssets.mockResolvedValue(assets);
    renderXPost.mockResolvedValue({ outputPath: '/tmp/xrender.mp4', timings: {} });

    const stages: string[] = [];
    const onStage = vi.fn(async (stage: string) => {
      stages.push(stage);
    });

    const runPipeline = createPipeline({
      config: { ...config, twitterCookiesPath: '/data/twitter.txt' },
    });
    const result = await runPipeline(job, onStage);

    expect(stages).toEqual(['Fetching', 'Rendering', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/xrender.mp4', incomplete: true });
    expect(fetchXPostChrome).toHaveBeenCalledWith(
      expect.objectContaining({ statusId: '1234567890' }),
    );
    expect(downloadXAssets).toHaveBeenCalledWith(
      expect.objectContaining({
        chrome,
        cookiesPath: '/data/twitter.txt',
      }),
    );
    expect(renderXPost).toHaveBeenCalledWith(
      expect.objectContaining({
        assets,
        jobId: job.jobId,
        targetSizeMb: 45,
      }),
    );
    expect(downloadVideo).not.toHaveBeenCalled();
    expect(renderSlideshow).not.toHaveBeenCalled();
  });

  it('rejects xrender for non-Twitter URLs', async () => {
    const job = {
      ...baseJob(),
      url: 'https://www.tiktok.com/@u/video/1',
      mode: 'xrender' as const,
    };
    const runPipeline = createPipeline({ config });
    await expect(runPipeline(job, async () => {})).rejects.toThrow(
      'Feed-card render only works with Twitter/X links.',
    );
    expect(renderXPost).not.toHaveBeenCalled();
  });

  it('runs sticker: downloads the X clip uncapped and converts it to a square MP4', async () => {
    const job = {
      ...baseJob(),
      jobId: 'pipe-test-sticker',
      url: 'https://x.com/user/status/1234567890/photo/1',
      mode: 'sticker' as const,
    };
    resolveTwitterUrl.mockResolvedValue({ url: 'https://x.com/user/status/1234567890' });
    downloadVideo.mockResolvedValue('/tmp/gif.mp4');
    makeStickerVideo.mockResolvedValue('/tmp/sticker.mp4');

    const stages: string[] = [];
    const runPipeline = createPipeline({ config });
    const result = await runPipeline(job, async (stage) => {
      stages.push(stage);
    });

    expect(stages).toEqual(['Fetching', 'Rendering', 'Uploading']);
    expect(result).toEqual({ outputPath: '/tmp/sticker.mp4', kind: 'video' });
    expect(downloadVideo).toHaveBeenCalledWith(
      expect.not.objectContaining({ maxSizeMb: expect.anything() }),
    );
    expect(makeStickerVideo).toHaveBeenCalledWith('/tmp/gif.mp4', expect.any(String), job.jobId);
  });

  it('rejects sticker mode for non-Twitter URLs', async () => {
    const job = {
      ...baseJob(),
      url: 'https://www.tiktok.com/@u/video/1',
      mode: 'sticker' as const,
    };
    const runPipeline = createPipeline({ config });
    await expect(runPipeline(job, async () => {})).rejects.toThrow(
      'WhatsApp stickers only work with Twitter/X links.',
    );
    expect(makeStickerVideo).not.toHaveBeenCalled();
  });
});
