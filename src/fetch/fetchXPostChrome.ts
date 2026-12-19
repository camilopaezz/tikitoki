import { createLogger } from '../util/logger.js';
import { FxTwitterError, fetchFxTwitter } from './fetchFxTwitter.js';
import { fetchTwitterSyndication, TwitterSyndicationError } from './fetchTwitterSyndication.js';
import type { XPostChrome } from './twitterChromeTypes.js';

export interface FetchXPostChromeOptions {
  statusId: string;
  sourceUrl: string;
  jobId?: string;
}

/**
 * Load post chrome from FxTwitter, falling back to Twitter syndication when
 * FxTwitter itself fails. Mapping errors (e.g. no video) are not retried.
 */
export async function fetchXPostChrome(opts: FetchXPostChromeOptions): Promise<XPostChrome> {
  try {
    return await fetchFxTwitter(opts);
  } catch (fxErr) {
    if (!(fxErr instanceof FxTwitterError)) throw fxErr;
    createLogger({ jobId: opts.jobId }).warn(
      `FxTwitter failed, falling back to syndication: ${fxErr.message}`,
    );
    try {
      return await fetchTwitterSyndication(opts);
    } catch (synErr) {
      if (!(synErr instanceof TwitterSyndicationError)) throw synErr;
      throw new TwitterSyndicationError(`${fxErr.message}; ${synErr.message}`, synErr.statusCode);
    }
  }
}
