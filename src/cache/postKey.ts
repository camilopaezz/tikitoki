import type { Config } from '../config/index.js';
import { parseTwitterStatusId } from '../fetch/parseTwitterStatusId.js';
import { resolveTikTokUrl } from '../fetch/resolveUrl.js';
import type { JobMode } from '../job/types.js';
import { isInstagramUrl, isTikTokUrl, isTwitterUrl } from '../util/postHost.js';

/** Bump when a code change alters the media we produce, so old sends are not reused. */
const OUTPUT_REVISION = 1;

/**
 * Reduce a post URL to one stable form: only the post id (and X media index) survive,
 * so tracking parameters, usernames, and host variants all map to the same post.
 * Returns undefined when no post id is recognized; those links are never cached.
 */
export function normalizePostUrl(url: string): string | undefined {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return undefined;
  }

  if (isTwitterUrl(url)) {
    const id = parseTwitterStatusId(url);
    if (!id) return undefined;
    // yt-dlp picks a specific attachment from /video/N and /photo/N.
    const index = path.match(/\/status(?:es)?\/\d+\/(?:video|photo)\/(\d+)/i)?.[1];
    return `https://x.com/i/status/${id}${index ? `/video/${index}` : ''}`;
  }

  if (isInstagramUrl(url)) {
    // Shortcodes are case-sensitive. /share/ tokens and /reels/audio/ are not posts.
    const match = path.match(/^\/(?:(?!share\/)[^/]+\/)?(p|reels?(?!\/audio\/))\/([\w-]+)/);
    if (!match) return undefined;
    return `https://www.instagram.com/${match[1] === 'p' ? 'p' : 'reel'}/${match[2]}/`;
  }

  if (isTikTokUrl(url)) {
    const post = path.match(/^\/@[^/]*\/(video|photo)\/(\d+)/);
    if (post) return `https://www.tiktok.com/@/${post[1]}/${post[2]}`;
    const share = path.match(/^\/t\/(\w+)/);
    if (share) return `https://www.tiktok.com/t/${share[1]}`;
  }

  return undefined;
}

/** Follow TikTok short links, which differ on every share of the same post. */
export async function resolvePostUrl(url: string): Promise<string> {
  return isTikTokUrl(url) ? (await resolveTikTokUrl(url)).url : url;
}

export type OutputOptions = Pick<
  Config,
  'targetSizeMb' | 'crossfadeSeconds' | 'silentSlideSeconds'
>;

/** Identifies one deliverable: which post, what the user asked for, and how it is rendered. */
export function sentMediaKey(
  url: string,
  mode: JobMode,
  options: OutputOptions,
): string | undefined {
  const post = normalizePostUrl(url);
  if (!post) return undefined;
  return [
    post,
    mode,
    `r${OUTPUT_REVISION}`,
    `size=${options.targetSizeMb}`,
    `fade=${options.crossfadeSeconds}`,
    `silent=${options.silentSlideSeconds}`,
  ].join('|');
}
