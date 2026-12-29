import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { createLogger } from '../util/logger.js';

const logger = createLogger();
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 5000;

const sentFileSchema = z.object({
  /** What Telegram stored, which can differ from what we sent (silent MP4s become animations). */
  type: z.enum(['photo', 'video', 'animation']),
  fileId: z.string().min(1),
});

const storeSchema = z.array(
  z.tuple([z.string(), z.object({ sentAt: z.number(), files: z.array(sentFileSchema).min(1) })]),
);

export type SentFile = z.infer<typeof sentFileSchema>;
type Entry = z.infer<typeof storeSchema>[number][1];

export interface SentMediaStoreOptions {
  path: string;
  ttlDays: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * Telegram file ids of media we already sent, kept in a small JSON file.
 * Disk problems only cost us cache hits; they never fail a job.
 */
export class SentMediaStore {
  /** Oldest send first. */
  private readonly entries: Map<string, Entry>;
  private readonly path: string;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(opts: SentMediaStoreOptions) {
    this.path = opts.path;
    this.ttlMs = opts.ttlDays * DAY_MS;
    this.maxEntries = opts.maxEntries ?? MAX_ENTRIES;
    this.now = opts.now ?? Date.now;
    this.entries = this.load();
  }

  /** Files in the order they were sent, or undefined when missing or expired. */
  get(key: string): SentFile[] | undefined {
    const entry = this.entries.get(key);
    return entry && !this.isExpired(entry) ? entry.files : undefined;
  }

  set(key: string, files: SentFile[]): void {
    this.entries.delete(key);
    this.entries.set(key, { sentAt: this.now(), files });
    this.save();
  }

  delete(key: string): void {
    if (this.entries.delete(key)) this.save();
  }

  private isExpired(entry: Entry): boolean {
    return this.now() - entry.sentAt >= this.ttlMs;
  }

  private load(): Map<string, Entry> {
    try {
      return new Map(storeSchema.parse(JSON.parse(readFileSync(this.path, 'utf8'))));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn(`Ignoring unreadable sent-media cache: ${(err as Error).message}`);
      }
      return new Map();
    }
  }

  private save(): void {
    for (const [key, entry] of this.entries) {
      if (this.entries.size > this.maxEntries || this.isExpired(entry)) this.entries.delete(key);
    }
    try {
      mkdirSync(dirname(this.path), { recursive: true });
      // Rename so a crash mid-write cannot leave a truncated file.
      const tmpPath = `${this.path}.tmp`;
      writeFileSync(tmpPath, JSON.stringify([...this.entries]));
      renameSync(tmpPath, this.path);
    } catch (err) {
      logger.warn(`Failed to save sent-media cache: ${(err as Error).message}`);
    }
  }
}
