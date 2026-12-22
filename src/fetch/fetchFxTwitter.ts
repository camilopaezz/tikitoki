import { createLogger } from '../util/logger.js';
import {
  mapTwitterChrome,
  type SyndicationMediaDetail,
  type SyndicationTweet,
} from './mapTwitterChrome.js';
import type { XPostChrome } from './twitterChromeTypes.js';

const logger = createLogger();

const DEFAULT_TIMEOUT_MS = 15_000;

export class FxTwitterError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = 'FxTwitterError';
  }
}

/** Subset of the api.fxtwitter.com status payload we read. */
export interface FxMedia {
  type?: string;
  url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  duration?: number;
  variants?: Array<{ url?: string; bitrate?: number; content_type?: string }>;
}

export interface FxTweet {
  id?: string;
  text?: string;
  author?: {
    name?: string;
    screen_name?: string;
    avatar_url?: string;
    verification?: { verified?: boolean } | null;
  };
  media?: { all?: FxMedia[] } | null;
  quote?: FxTweet | null;
}

const FX_TO_SYNDICATION_TYPE: Record<string, string> = {
  photo: 'photo',
  video: 'video',
  gif: 'animated_gif',
};

function toMediaDetail(m: FxMedia): SyndicationMediaDetail {
  const isPhoto = m.type === 'photo';
  return {
    type: FX_TO_SYNDICATION_TYPE[m.type ?? ''] ?? m.type,
    media_url_https: isPhoto ? m.url : m.thumbnail_url,
    original_info: { width: m.width, height: m.height },
    video_info: isPhoto
      ? undefined
      : {
          duration_millis: m.duration !== undefined ? Math.round(m.duration * 1000) : undefined,
          variants: m.variants?.length
            ? m.variants
            : m.url
              ? [{ url: m.url, content_type: 'video/mp4' }]
              : undefined,
        },
  };
}

/** Reshape an fxtwitter tweet into the syndication shape mapTwitterChrome reads. */
export function fxToSyndication(fx: FxTweet): SyndicationTweet {
  return {
    id_str: fx.id,
    text: fx.text,
    user: {
      name: fx.author?.name,
      screen_name: fx.author?.screen_name,
      profile_image_url_https: fx.author?.avatar_url,
      verified: Boolean(fx.author?.verification?.verified),
    },
    mediaDetails: (fx.media?.all ?? []).map(toMediaDetail),
    quoted_tweet: fx.quote ? fxToSyndication(fx.quote) : undefined,
  };
}

export interface FetchFxTwitterOptions {
  statusId: string;
  sourceUrl: string;
  jobId?: string;
  /** Override for tests. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Fetch chrome metadata from the public FxTwitter API (api.fxtwitter.com).
 */
export async function fetchFxTwitter(opts: FetchFxTwitterOptions): Promise<XPostChrome> {
  const log = opts.jobId ? createLogger({ jobId: opts.jobId }) : logger;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `https://api.fxtwitter.com/status/${encodeURIComponent(opts.statusId)}`;

  log.debug(`Fetching FxTwitter for status ${opts.statusId}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let body: { code?: number; message?: string; tweet?: FxTweet | null };
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        'user-agent': 'tikitoki (+https://github.com/camilopaezz/tikitoki)',
        accept: 'application/json',
      },
    });
    const text = await res.text();
    try {
      body = JSON.parse(text);
    } catch {
      throw new FxTwitterError(`FxTwitter returned non-JSON (HTTP ${res.status})`, res.status);
    }
    if (!res.ok || !body?.tweet) {
      throw new FxTwitterError(
        `FxTwitter request failed: ${res.status} ${body?.message ?? res.statusText}`,
        res.status,
      );
    }
  } catch (err) {
    if (err instanceof FxTwitterError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw new FxTwitterError(`FxTwitter request timed out after ${timeoutMs}ms`);
    }
    throw new FxTwitterError(`FxTwitter request error: ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }

  return mapTwitterChrome(fxToSyndication(body.tweet), {
    sourceUrl: opts.sourceUrl,
    fallbackStatusId: opts.statusId,
  });
}
