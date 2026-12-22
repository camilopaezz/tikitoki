import { HttpError } from 'grammy';
import { describe, expect, it } from 'vitest';
import {
  isOperatorAlert,
  operatorAlertMessage,
  userFacingMessage,
  XRenderNotReadyError,
} from '../../../src/bot/errors.js';
import { AuthFailureError } from '../../../src/fetch/authFailure.js';
import { OversizedVideoError } from '../../../src/fetch/downloadVideo.js';
import { MixedCarouselError } from '../../../src/fetch/dumpInstagramCarousel.js';
import { TwitterSyndicationError } from '../../../src/fetch/fetchTwitterSyndication.js';
import { TwitterChromeMapError } from '../../../src/fetch/mapTwitterChrome.js';
import { NoVideoError } from '../../../src/fetch/noVideo.js';
import { CooldownError } from '../../../src/job/cooldown.js';
import { HourlyCapError } from '../../../src/job/hourlyCap.js';
import { ProcessTimeoutError } from '../../../src/process/run.js';

describe('userFacingMessage', () => {
  it('explains Telegram transport failures without exposing nested request details', () => {
    expect(userFacingMessage(new HttpError('Network request failed', new Error('ETIMEDOUT')))).toBe(
      "Couldn't reach Telegram. Please send the link again.",
    );
  });
  it('maps cooldown errors', () => {
    expect(userFacingMessage(new CooldownError(10))).toContain('wait');
  });

  it('maps hourly cap errors', () => {
    expect(userFacingMessage(new HourlyCapError())).toContain('busy');
  });

  it('maps auth failures', () => {
    expect(userFacingMessage(new AuthFailureError())).toContain('try again');
  });

  it('maps xrender-not-ready errors', () => {
    expect(userFacingMessage(new XRenderNotReadyError())).toMatch(/xrender/i);
  });

  it('maps twitter chrome map errors', () => {
    expect(
      userFacingMessage(new TwitterChromeMapError('That post does not have a video to render.')),
    ).toMatch(/video/i);
  });

  it('maps syndication failures', () => {
    expect(userFacingMessage(new TwitterSyndicationError('boom', 500))).toMatch(/metadata/i);
  });

  it('maps oversized video errors', () => {
    expect(
      userFacingMessage(new OversizedVideoError(60 * 1024 * 1024, 50 * 1024 * 1024)),
    ).toContain('too large');
  });

  it('falls back for unknown errors', () => {
    expect(userFacingMessage(new Error('boom'))).toContain('Something went wrong');
  });

  it('maps mixed carousel errors to the photo-only carousel or reel prompt', () => {
    expect(userFacingMessage(new MixedCarouselError())).toBe(
      'Slideshow rendering only supports photo-only posts. Use Download media for this post.',
    );
  });

  it('maps no-video errors to a clear user message', () => {
    expect(userFacingMessage(new NoVideoError())).toBe(
      "That post doesn't have a downloadable video.",
    );
  });

  it('maps process timeouts without leaking the command', () => {
    const msg = userFacingMessage(
      new ProcessTimeoutError('chromium --headless=new', ['--headless=new'], 20_000),
    );
    expect(msg).toMatch(/too long/i);
    expect(msg).not.toMatch(/chromium/i);
  });

  it('does not leak platform names into the auth failure message', () => {
    expect(userFacingMessage(new AuthFailureError())).not.toMatch(/tiktok|instagram/i);
  });
});

describe('isOperatorAlert', () => {
  it('returns true for auth failures', () => {
    expect(isOperatorAlert(new AuthFailureError())).toBe(true);
  });

  it('alerts only when syndication is blocked with 403', () => {
    expect(isOperatorAlert(new TwitterSyndicationError('blocked', 403))).toBe(true);
    expect(isOperatorAlert(new TwitterSyndicationError('boom', 500))).toBe(false);
    expect(operatorAlertMessage(new TwitterSyndicationError('blocked', 403))).toMatch(/403/);
  });

  it('returns false for mixed carousel errors', () => {
    expect(isOperatorAlert(new MixedCarouselError())).toBe(false);
  });

  it('returns false for other errors', () => {
    expect(isOperatorAlert(new Error('boom'))).toBe(false);
  });
});

describe('operatorAlertMessage', () => {
  it('mentions re-exporting cookies for auth failures', () => {
    expect(operatorAlertMessage(new AuthFailureError())).toMatch(/re-export cookies/i);
  });

  it('defaults to TikTok when no platform is specified', () => {
    expect(operatorAlertMessage(new AuthFailureError())).toMatch(/tiktok/i);
  });

  it('mentions Instagram for Instagram auth failures', () => {
    expect(operatorAlertMessage(new AuthFailureError(undefined, 'instagram'))).toMatch(
      /instagram/i,
    );
  });

  it('mentions TikTok for TikTok auth failures', () => {
    expect(operatorAlertMessage(new AuthFailureError(undefined, 'tiktok'))).toMatch(/tiktok/i);
  });

  it('mentions Twitter for Twitter auth failures', () => {
    expect(operatorAlertMessage(new AuthFailureError(undefined, 'twitter'))).toMatch(/twitter/i);
  });
});
