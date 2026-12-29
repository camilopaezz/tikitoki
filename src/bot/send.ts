import { createReadStream } from 'node:fs';
import type { Context } from 'grammy';
import { InputFile } from 'grammy';
import type { Message } from 'grammy/types';
import type { SentFile } from '../cache/sentMediaStore.js';
import type { DownloadedMedia } from '../job/types.js';
import { createLogger } from '../util/logger.js';
import { withTelegramRetry } from './telegramRetry.js';

const TELEGRAM_ALBUM_LIMIT = 10;
const logger = createLogger();

export async function editPlaceholder(
  ctx: Context,
  messageId: number,
  text: string,
  chatId = ctx.chat?.id ?? 0,
) {
  try {
    await withTelegramRetry(() => ctx.api.editMessageText(chatId, messageId, text));
  } catch (err) {
    // A failed notification must not fail a completed delivery or stop polling.
    logger.warn(`Failed to update placeholder: ${(err as Error).message}`);
  }
}

interface OutgoingMedia {
  type: SentFile['type'];
  /** Called per attempt: an upload stream cannot be reused after a failed send. */
  media: () => InputFile | string;
}

function toUpload({ type, path }: DownloadedMedia): OutgoingMedia {
  return { type, media: () => new InputFile(createReadStream(path)) };
}

/** Read the reusable file from a sent message. Undefined for media we can't resend by id. */
function sentFile(message: Message | undefined): SentFile | undefined {
  // Animations also carry a `document`, and sizes are listed smallest first.
  if (message?.animation) {
    // Telegram has no way to put an animation back into an album.
    if (message.media_group_id) return undefined;
    return { type: 'animation', fileId: message.animation.file_id };
  }
  if (message?.video) return { type: 'video', fileId: message.video.file_id };
  const photo = message?.photo?.at(-1);
  return photo && { type: 'photo', fileId: photo.file_id };
}

function sendOne(ctx: Context, item: OutgoingMedia): Promise<Message> {
  const media = item.media();
  if (item.type === 'video') return ctx.replyWithVideo(media);
  if (item.type === 'animation') return ctx.replyWithAnimation(media);
  return ctx.replyWithPhoto(media);
}

function sendGroup(ctx: Context, items: OutgoingMedia[]): Promise<Message[]> {
  return ctx.replyWithMediaGroup(
    items.map((item) => {
      if (item.type === 'animation') throw new Error('Albums cannot contain animations');
      return { type: item.type, media: item.media() };
    }),
  );
}

/** Send items in order, split into albums. Sent messages are added to `sent` as they land. */
async function sendInAlbums(ctx: Context, items: OutgoingMedia[], sent: Message[]) {
  for (let i = 0; i < items.length; i += TELEGRAM_ALBUM_LIMIT) {
    const chunk = items.slice(i, i + TELEGRAM_ALBUM_LIMIT);
    const messages = await withTelegramRetry(async () =>
      chunk.length === 1 ? [await sendOne(ctx, chunk[0])] : await sendGroup(ctx, chunk),
    );
    sent.push(...(messages ?? []));
  }
}

export async function sendVideo(ctx: Context, placeholderMessageId: number, videoPath: string) {
  return sendMedia(ctx, placeholderMessageId, [{ type: 'video', path: videoPath }]);
}

export async function sendPhoto(ctx: Context, placeholderMessageId: number, photoPath: string) {
  return sendPhotos(ctx, placeholderMessageId, [photoPath]);
}

export async function sendPhotos(ctx: Context, placeholderMessageId: number, photoPaths: string[]) {
  return sendMedia(
    ctx,
    placeholderMessageId,
    photoPaths.map((path) => ({ type: 'photo', path })),
  );
}

/**
 * Upload media and mark the placeholder done. Returns the Telegram files in order,
 * or undefined when any of them can't be resent by id.
 */
export async function sendMedia(
  ctx: Context,
  placeholderMessageId: number,
  items: DownloadedMedia[],
): Promise<SentFile[] | undefined> {
  if (items.length === 0) throw new Error('Cannot send an empty media list');
  const sent: Message[] = [];
  await sendInAlbums(ctx, items.map(toUpload), sent);
  await editPlaceholder(ctx, placeholderMessageId, 'Done!');

  const files = sent.map(sentFile).filter((file) => file !== undefined);
  return files.length === items.length ? files : undefined;
}

/**
 * Resend media Telegram already has. If it fails partway, the albums that did go out
 * are removed so a fresh download does not leave duplicates.
 */
export async function sendSentFiles(
  ctx: Context,
  placeholderMessageId: number,
  files: SentFile[],
): Promise<void> {
  const sent: Message[] = [];
  try {
    await sendInAlbums(
      ctx,
      files.map(({ type, fileId }) => ({ type, media: () => fileId })),
      sent,
    );
  } catch (err) {
    await deleteMessages(ctx, sent);
    throw err;
  }
  await editPlaceholder(ctx, placeholderMessageId, 'Done!');
}

async function deleteMessages(ctx: Context, messages: Message[]) {
  if (messages.length === 0) return;
  try {
    await ctx.api.deleteMessages(
      messages[0].chat.id,
      messages.map((message) => message.message_id),
    );
  } catch (err) {
    logger.warn(`Failed to remove partial album: ${(err as Error).message}`);
  }
}
