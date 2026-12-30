import { GrammyError, HttpError } from 'grammy';
import { createLogger } from '../util/logger.js';
import { errorText } from '../util/retry.js';

const logger = createLogger();

/** Waits between attempts. A dead pooled connection can use up one attempt each. */
const RETRY_DELAYS_MS = [1_000, 5_000, 15_000, 40_000];
/** grammY itself would wait 500s for an answer. */
const ATTEMPT_TIMEOUT_MS = 10_000;
/** No attempt starts later than this, even if Telegram asks for a longer wait. */
const MAX_TOTAL_MS = 2 * 60 * 1000;
/** How long shutdown waits for alerts that are still being sent. */
const FLUSH_TIMEOUT_MS = 3_000;

export interface OperatorAlertsOptions {
  send: (message: string, signal: AbortSignal) => Promise<unknown>;
  /** Kept out of the logs: network errors quote the request URL, which contains it. */
  botToken: string;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof GrammyError) return err.error_code === 429 || err.error_code >= 500;
  return err instanceof HttpError;
}

function describe(err: unknown, botToken: string): string {
  let text = errorText(err);
  if (err instanceof HttpError) {
    const code = (err.error as NodeJS.ErrnoException | undefined)?.code;
    text += ` Cause: ${code ? `${code}, ` : ''}${errorText(err.error)}`;
  }
  return text.replaceAll(botToken, '[token]');
}

/** Sends operator alerts in the background, so callers never wait for a retry. */
export function createOperatorAlerts({ send, botToken }: OperatorAlertsOptions) {
  const stopping = new AbortController();
  const pending = new Set<Promise<void>>();

  /** Resolves early when the bot stops. */
  function wait(ms: number): Promise<void> {
    if (stopping.signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        stopping.signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      stopping.signal.addEventListener('abort', done);
    });
  }

  async function deliver(message: string): Promise<void> {
    const deadline = Date.now() + MAX_TOTAL_MS;
    for (let attempt = 0; ; attempt++) {
      const startedAfterStop = stopping.signal.aborted;
      try {
        await send(message, AbortSignal.timeout(ATTEMPT_TIMEOUT_MS));
        return;
      } catch (err) {
        const reason = describe(err, botToken);
        const retryAfter = err instanceof GrammyError ? (err.parameters.retry_after ?? 0) : 0;
        const delay = Math.max(RETRY_DELAYS_MS[attempt] ?? 0, retryAfter * 1000);
        if (
          !isRetryable(err) ||
          attempt >= RETRY_DELAYS_MS.length ||
          (startedAfterStop && attempt > 0) ||
          Date.now() + delay > deadline
        ) {
          logger.error(`Failed to alert operator after ${attempt + 1} attempt(s): ${reason}`);
          return;
        }
        const when = stopping.signal.aborted ? 'now' : `in ${delay / 1000}s`;
        logger.warn(`Operator alert not sent, retrying ${when}: ${reason}`);
        // Stopping cuts the wait short, which leaves one last attempt.
        await wait(delay);
      }
    }
  }

  return {
    alert: (message: string): void => {
      const delivery = deliver(message).finally(() => pending.delete(delivery));
      pending.add(delivery);
    },
    /** Stop waiting between attempts. Alerts sent from now on get one immediate retry. */
    stop: () => stopping.abort(),
    /** Give alerts that are still being sent a moment to finish. */
    flush: async (): Promise<void> => {
      if (pending.size === 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          logger.error(`Shutting down with ${pending.size} operator alert(s) not confirmed`);
          resolve();
        }, FLUSH_TIMEOUT_MS);
      });
      await Promise.race([Promise.all(pending), timeout]);
      clearTimeout(timer);
    },
  };
}
