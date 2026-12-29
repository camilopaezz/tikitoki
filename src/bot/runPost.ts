import { type Context, GrammyError } from 'grammy';
import { type OutputOptions, resolvePostUrl, sentMediaKey } from '../cache/postKey.js';
import type { SentMediaStore } from '../cache/sentMediaStore.js';
import { type LifecycleOptions, runJobLifecycle } from '../job/lifecycle.js';
import type { JobMode, JobResult, StageCallback } from '../job/types.js';
import { createLogger } from '../util/logger.js';
import { sendMedia, sendPhotos, sendSentFiles, sendVideo } from './send.js';

const logger = createLogger();

export interface RunPostOptions {
  ctx: Context;
  placeholderId: number;
  userId: number;
  url: string;
  mode: JobMode;
  onStage?: StageCallback;
  worker: LifecycleOptions['worker'];
  outputOptions: OutputOptions;
  sentMedia?: SentMediaStore;
  /** Always download and render, and leave the cache untouched. */
  bypassCache?: boolean;
}

/** Deliver a post, reusing media Telegram already has when we sent the same thing before. */
export async function runPost(opts: RunPostOptions): Promise<void> {
  const { ctx, placeholderId, userId, mode, onStage, worker } = opts;
  const store = opts.bypassCache ? undefined : opts.sentMedia;

  // Pass the resolved URL on so the worker does not follow the short link again.
  const url = store ? await resolvePostUrl(opts.url) : opts.url;
  const key = store && sentMediaKey(url, mode, opts.outputOptions);

  if (store && key && (await sendFromCache(ctx, placeholderId, store, key))) return;

  await runJobLifecycle({
    userId,
    url,
    mode,
    worker,
    onStage,
    deliver: async (result) => {
      const files = await sendResult(ctx, placeholderId, result);
      if (store && key && files && !result.incomplete) store.set(key, files);
    },
  });
}

function sendResult(ctx: Context, placeholderId: number, result: JobResult) {
  if (result.kind === 'album') return sendMedia(ctx, placeholderId, result.media ?? []);
  if (result.kind === 'image') {
    return sendPhotos(ctx, placeholderId, result.images ?? [result.outputPath]);
  }
  return sendVideo(ctx, placeholderId, result.outputPath);
}

/** Returns false when there is nothing usable and the post must be downloaded. */
async function sendFromCache(
  ctx: Context,
  placeholderId: number,
  store: SentMediaStore,
  key: string,
): Promise<boolean> {
  const files = store.get(key);
  if (!files) return false;
  try {
    await sendSentFiles(ctx, placeholderId, files);
    logger.info(`Reused ${files.length} sent file(s) for ${key}`);
    return true;
  } catch (err) {
    // 400 is how Telegram rejects a file id. Network errors, rate limits, and blocked
    // chats would fail a fresh upload too, so they go to the job error handler.
    if (!(err instanceof GrammyError) || err.error_code !== 400) throw err;
    logger.warn(`Telegram rejected cached media, downloading again: ${err.message}`);
    store.delete(key);
    return false;
  }
}
