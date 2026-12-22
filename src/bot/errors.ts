import { HttpError } from 'grammy';
import { AuthFailureError } from '../fetch/authFailure.js';
import { OversizedVideoError } from '../fetch/downloadVideo.js';
import { MixedCarouselError } from '../fetch/dumpInstagramCarousel.js';
import { TwitterSyndicationError } from '../fetch/fetchTwitterSyndication.js';
import { TwitterChromeMapError } from '../fetch/mapTwitterChrome.js';
import { NoVideoError } from '../fetch/noVideo.js';
import { CooldownError } from '../job/cooldown.js';
import { HourlyCapError } from '../job/hourlyCap.js';
import { XRenderNotReadyError } from '../job/xrenderErrors.js';
import { ProcessTimeoutError } from '../process/run.js';

export { XRenderNotReadyError };

export function userFacingMessage(err: unknown): string {
  if (err instanceof HttpError) return "Couldn't reach Telegram. Please send the link again.";
  if (err instanceof CooldownError) return err.message;
  if (err instanceof HourlyCapError) return err.message;
  if (err instanceof XRenderNotReadyError) return err.message;
  if (err instanceof TwitterChromeMapError) return err.message;
  if (err instanceof TwitterSyndicationError) {
    return "Couldn't load that post's card metadata. Try again later.";
  }
  if (err instanceof MixedCarouselError) {
    return 'Slideshow rendering only supports photo-only posts. Use Download media for this post.';
  }
  if (err instanceof NoVideoError) {
    return "That post doesn't have a downloadable video.";
  }
  if (err instanceof OversizedVideoError) {
    return `That video is too large to send (${(err.sizeBytes / 1024 / 1024).toFixed(1)} MB).`;
  }
  if (err instanceof ProcessTimeoutError) {
    return 'Rendering that post took too long. Try again.';
  }
  if (err instanceof AuthFailureError) {
    return "Couldn't fetch that post right now. Please try again later.";
  }
  return 'Something went wrong while processing your post.';
}

function isSyndicationBlocked(err: unknown): boolean {
  return err instanceof TwitterSyndicationError && err.statusCode === 403;
}

export function isOperatorAlert(err: unknown): boolean {
  return err instanceof AuthFailureError || isSyndicationBlocked(err);
}

export function operatorAlertMessage(err: unknown): string {
  if (err instanceof AuthFailureError) {
    const platform = err.platform ?? 'tiktok';
    const cookieFile =
      platform === 'instagram'
        ? 'Instagram cookies'
        : platform === 'twitter'
          ? 'Twitter/X cookies'
          : 'TikTok cookies';
    return `OPERATOR ALERT: ${platform} auth failure. ${cookieFile} may need to be re-exported. Re-export cookies and restart the bot.`;
  }
  if (isSyndicationBlocked(err)) {
    return `OPERATOR ALERT: X post metadata unavailable. FxTwitter failed and syndication returned 403. ${(err as Error).message}`;
  }
  return 'OPERATOR ALERT: Auth failure. Cookies may need to be re-exported. Re-export cookies and restart the bot.';
}
