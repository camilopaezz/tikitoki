import { stat } from 'node:fs/promises';
import type { Config } from '../config/index.js';
import { withAbortSignal } from '../process/run.js';
import { createLogger } from '../util/logger.js';
import { errorText } from '../util/retry.js';
import { type LifecycleOptions, runJobLifecycle } from './lifecycle.js';
import type { JobMode, JobResult } from './types.js';

const logger = createLogger();

/** User jobs have no overall timeout, but a hung check must not block the report. */
export const CHECK_TIMEOUT_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Five failures at this length still fit in one 4096-character Telegram message. */
const MAX_ERROR_CHARS = 400;

export interface SelfCheckTarget {
  name: string;
  mode: JobMode;
  /** Variable that sets `url`, named in alerts so a dead link is easy to replace. */
  urlVar: string;
  /** Absent when no link is configured; the check is then reported as skipped. */
  url?: string;
}

export type SelfCheckResult = { name: string } & (
  | { status: 'ok' | 'skipped' }
  | { status: 'failed'; url: string; urlVar: string; step: string; error: string }
);

export interface SelfCheckOptions {
  targets: SelfCheckTarget[];
  hourUtc: number;
  worker: LifecycleOptions['worker'];
  /** Runs a check in the job slot pool, so it never adds to the bot's peak load. */
  runInSlot: (check: () => Promise<SelfCheckResult>) => Promise<SelfCheckResult>;
  /** Must not wait for delivery: the run counts as active until this returns. */
  alert: (message: string) => void;
}

export function selfCheckTargets(config: Config): SelfCheckTarget[] {
  return [
    {
      name: 'TikTok video',
      mode: 'passthrough',
      urlVar: 'SELF_CHECK_TIKTOK_VIDEO_URL',
      url: config.selfCheckTiktokVideoUrl,
    },
    {
      name: 'TikTok slideshow',
      mode: 'passthrough',
      urlVar: 'SELF_CHECK_TIKTOK_SLIDESHOW_URL',
      url: config.selfCheckTiktokSlideshowUrl,
    },
    {
      name: 'Instagram reel',
      mode: 'passthrough',
      urlVar: 'SELF_CHECK_INSTAGRAM_REEL_URL',
      url: config.selfCheckInstagramReelUrl,
    },
    {
      name: 'X video',
      mode: 'passthrough',
      urlVar: 'SELF_CHECK_X_VIDEO_URL',
      url: config.selfCheckXVideoUrl,
    },
    {
      name: 'X post render',
      mode: 'xrender',
      urlVar: 'SELF_CHECK_X_RENDER_URL',
      url: config.selfCheckXRenderUrl,
    },
  ];
}

/** The first `hourUtc`:00 UTC strictly after `after`, in epoch milliseconds. */
export function nextDailyRun(after: number, hourUtc: number): number {
  const next = new Date(after).setUTCHours(hourUtc, 0, 0, 0);
  return next > after ? next : next + DAY_MS;
}

export function formatSelfCheckReport(results: SelfCheckResult[]): string {
  const failed = results.filter((r) => r.status === 'failed');
  const passed = results.filter((r) => r.status === 'ok').map((r) => r.name);
  const skipped = results.filter((r) => r.status === 'skipped').map((r) => r.name);

  const parts =
    failed.length > 0
      ? [`OPERATOR ALERT: self-check failed for ${failed.map((r) => r.name).join(', ')}.`]
      : ['Self-check finished with no failures.'];
  for (const r of failed) {
    parts.push(
      `${r.name}\nStep: ${r.step}\nError: ${r.error}\nLink (${r.urlVar}): ${redact(r.url)}`,
    );
  }
  if (failed.length > 0) {
    parts.push(
      'Open the link first. If the post is gone, set that variable to another post. If it still opens, the bot, its cookies or the platform is the problem.',
    );
  }
  if (passed.length > 0) parts.push(`Passed: ${passed.join(', ')}`);
  if (skipped.length > 0) parts.push(`Skipped, no link configured: ${skipped.join(', ')}`);
  return parts.join('\n\n');
}

/** Drop URL queries, which can hold signed tokens, and local paths such as cookie files. */
function redact(text: string): string {
  return text
    .replace(/file:\/\/\S+/g, '[path]')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/g, '$1')
    .replace(/(?<![\w/:.@-])\/[^\s'",:;)]+/g, '[path]');
}

/**
 * Keep the actual error from process output, without the raw cookie file lines
 * yt-dlp quotes in warnings and in its "invalid Netscape format" error. A
 * cut-off first line may be the rest of such a warning.
 */
function dropWarnings(output: string): string {
  const text = output.replace(/(invalid Netscape format cookies file).*/g, '$1');
  const error = text.indexOf('ERROR: ');
  if (error !== -1) return text.slice(error);
  return text
    .replace(/^(Process exited with code -?\d+: )\.\.\..*/, '$1')
    .replace(/WARNING: .*/g, '');
}

function describeError(err: unknown): string {
  const message = redact(dropWarnings(errorText(err))).trim();
  return message.length > MAX_ERROR_CHARS ? `…${message.slice(-MAX_ERROR_CHARS)}` : message;
}

async function assertOutput(result: JobResult): Promise<void> {
  const { size } = await stat(result.outputPath);
  if (size === 0) throw new Error('The output file is empty.');
}

/**
 * Run one link through the job lifecycle and pipeline that user jobs use.
 * Calling the worker directly skips Telegram delivery and anything layered on
 * it, such as reuse of already sent media, so every check really downloads.
 *
 * A timeout kills the running process and then waits for the job to clean up,
 * so the caller's slot stays taken until nothing is left running.
 */
async function checkTarget(
  { name, mode, urlVar }: SelfCheckTarget,
  url: string,
  worker: SelfCheckOptions['worker'],
  stopping: AbortSignal,
): Promise<SelfCheckResult> {
  let step = 'Starting';
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), CHECK_TIMEOUT_MS);
  try {
    await withAbortSignal(AbortSignal.any([stopping, timeout.signal]), () =>
      runJobLifecycle({
        userId: 0,
        url,
        mode,
        worker,
        onStage: (stage) => {
          step = stage;
        },
        deliver: async (result) => {
          step = 'Checking output';
          await assertOutput(result);
        },
      }),
    );
    return { name, status: 'ok' };
  } catch (err) {
    const error = timeout.signal.aborted
      ? `Timed out after ${CHECK_TIMEOUT_MS / 1000}s`
      : describeError(err);
    return { name, status: 'failed', url, urlVar, step, error };
  } finally {
    clearTimeout(timer);
  }
}

export function createSelfCheck(opts: SelfCheckOptions) {
  let running = false;
  const stopping = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Check every target in turn and alert if any failed.
   * Resolves to undefined when a run is already active or the bot is stopping.
   */
  async function run(): Promise<SelfCheckResult[] | undefined> {
    if (running || stopping.signal.aborted) return undefined;
    running = true;
    try {
      const results: SelfCheckResult[] = [];
      for (const target of opts.targets) {
        const { name, url } = target;
        if (!url) {
          results.push({ name, status: 'skipped' });
          continue;
        }
        const result = await opts.runInSlot(async () =>
          // The slot may only come free after shutdown began.
          stopping.signal.aborted
            ? { name, status: 'skipped' }
            : checkTarget(target, url, opts.worker, stopping.signal),
        );
        if (stopping.signal.aborted) return undefined;
        results.push(result);
      }

      const report = formatSelfCheckReport(results);
      if (results.some((r) => r.status === 'failed')) {
        logger.error(report);
        opts.alert(report);
      } else {
        logger.info(report);
      }
      return results;
    } finally {
      running = false;
    }
  }

  function scheduleAfter(after: number) {
    const target = nextDailyRun(after, opts.hourUtc);
    timer = setTimeout(() => {
      // Timers can fire slightly early; never schedule the same slot twice.
      scheduleAfter(Math.max(Date.now(), target));
      run().catch((err: unknown) => logger.error(`Self-check crashed: ${describeError(err)}`));
    }, target - Date.now());
  }

  return {
    run,
    isRunning: () => running,
    start: () => {
      if (timer === undefined && !stopping.signal.aborted) scheduleAfter(Date.now());
    },
    /** Cancel the schedule, kill the active check and skip the remaining ones. */
    stop: () => {
      stopping.abort();
      clearTimeout(timer);
    },
  };
}
