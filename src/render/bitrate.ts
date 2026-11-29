export interface BitrateBudget {
  duration: number;
  videoBitrate: number;
  audioBitrate: number;
  needsDownscale: boolean;
  /**
   * True when the max video bitrate bound (short clips). Size target has headroom,
   * so single-pass VBV is safe. False when the size budget binds (long clips) —
   * prefer 2-pass so average bitrate stays honest under Telegram's cap.
   */
  hitMaxBitrate: boolean;
}

// Size-pressure floor only: if target_size/duration is below this bpp at full
// res, downscale so the *size* budget still looks OK. Not applied to short
// clips (they hit MAX_VIDEO_BITRATE instead and stay full res).
const QUALITY_FLOOR_BITS_PER_PIXEL_PER_FRAME = 0.08;
const FPS = 30;
// Size budget alone fills ~45 MB for short clips (e.g. 10s → ~36 Mbps).
// Cap so we don't ship fat files that re-compress worse on WhatsApp/forwards.
export const MAX_VIDEO_BITRATE = 4_000_000; // 4 Mbps — solid 720p phone quality

/**
 * Video cap for renders people forward to WhatsApp. WhatsApp sends a video
 * untouched only while its total bitrate stays low (1.34 Mbps cards arrived
 * bit-exact, 10–87 s; ~2 Mbps and up were re-encoded on the phone, smearing
 * text and, without HD, halving resolution). 1.1 Mbps video + 128 kbps audio
 * is ~1.25 Mbps with container overhead. Pair it with two-pass encoding: 1-pass
 * ABR overshot ~20% on short clips.
 */
export const WHATSAPP_PASSTHROUGH_VIDEO_BITRATE = 1_100_000;

export function computeBitrateBudget(
  targetSizeMb: number,
  duration: number,
  width: number,
  height: number,
  maxVideoBitrate: number = MAX_VIDEO_BITRATE,
): BitrateBudget {
  const targetSizeBytes = targetSizeMb * 1024 * 1024;
  const audioBitrate = 128_000; // 128 kbps AAC
  const totalBitrate = Math.floor((targetSizeBytes * 8) / duration);
  const sizeBudgetVideo = Math.max(1, totalBitrate - audioBitrate);

  const pixelsPerFrame = width * height;
  const floorBitrate = pixelsPerFrame * FPS * QUALITY_FLOOR_BITS_PER_PIXEL_PER_FRAME;
  // Downscale only when size pressure is real — not when MAX_VIDEO_BITRATE binds.
  const needsDownscale = sizeBudgetVideo < floorBitrate;
  const hitMaxBitrate = sizeBudgetVideo > maxVideoBitrate;
  const videoBitrate = Math.min(sizeBudgetVideo, maxVideoBitrate);

  return {
    duration,
    videoBitrate,
    audioBitrate,
    needsDownscale,
    hitMaxBitrate,
  };
}
