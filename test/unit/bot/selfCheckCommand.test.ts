import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from 'grammy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBot } from '../../../src/bot/index.js';
import { USAGE_MESSAGE } from '../../../src/bot/intake.js';
import { loadConfig } from '../../../src/config/index.js';
import type { Job } from '../../../src/job/types.js';
import { perJobDir } from '../../../src/util/tmp.js';

const OPERATOR = 7;

function selfCheckUpdate(chatId: number) {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat: { id: chatId, type: 'private' as const, first_name: 'U' },
      from: { id: chatId, is_bot: false, first_name: 'U' },
      text: '/selfcheck',
      entities: [{ type: 'bot_command' as const, offset: 0, length: 10 }],
    },
  };
}

function setup(worker: (job: Job) => Promise<{ outputPath: string }>) {
  const { bot } = createBot({ config: loadConfig(), worker });
  bot.botInfo = { id: 1, is_bot: true, first_name: 'T', username: 'test_bot' } as never;
  const sent: { chat_id: number; text: string }[] = [];
  bot.api.config.use(async (_prev, _method, payload) => {
    sent.push(payload as never);
    return { ok: true, result: {} } as never;
  });
  const command = (chatId: number) => bot.handleUpdate(selfCheckUpdate(chatId));
  return { command, sent };
}

describe('/selfcheck', () => {
  beforeEach(() => {
    vi.stubEnv('BOT_TOKEN', '123456:fake-token');
    vi.stubEnv('OPERATOR_CHAT_ID', String(OPERATOR));
    vi.stubEnv('SELF_CHECK_TIKTOK_VIDEO_URL', 'https://vt.tiktok.com/abc/');
    // What Compose passes for a variable set to nothing.
    vi.stubEnv('SELF_CHECK_X_VIDEO_URL', '');
    for (const method of ['info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reports success to the operator, including links that are not set', async () => {
    const { command, sent } = setup(async (job) => {
      const outputPath = join(perJobDir(job.jobId), 'out.mp4');
      writeFileSync(outputPath, 'video');
      return { outputPath };
    });

    await command(OPERATOR);
    await vi.waitFor(() => expect(sent).toHaveLength(2));

    expect(sent[0].text).toContain('Self-check started');
    expect(sent[1].chat_id).toBe(OPERATOR);
    expect(sent[1].text).toContain('Passed: TikTok video');
    expect(sent[1].text).toMatch(/Skipped.*X video/);
  });

  it('sends only the alert when a check fails', async () => {
    const { command, sent } = setup(async () => {
      throw new Error('blocked');
    });

    await command(OPERATOR);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain('OPERATOR ALERT: self-check failed for TikTok video.');
  });

  it('still sends a waiting alert when polling cannot be stopped cleanly', async () => {
    const { bot, stop } = createBot({
      config: loadConfig(),
      worker: async () => {
        throw new Error('blocked');
      },
    });
    bot.botInfo = { id: 1, is_bot: true, first_name: 'T', username: 'test_bot' } as never;
    vi.spyOn(bot, 'stop').mockRejectedValue(new HttpError('getUpdates failed', new Error('down')));
    const alerts: string[] = [];
    bot.api.config.use(async (_prev, _method, payload) => {
      const { text } = payload as never as { text: string };
      if (text.startsWith('OPERATOR ALERT')) {
        alerts.push(text);
        if (alerts.length === 1) throw new HttpError('sendMessage failed', new Error('down'));
      }
      return { ok: true, result: {} } as never;
    });
    await bot.handleUpdate(selfCheckUpdate(OPERATOR));
    await vi.waitFor(() => expect(alerts).toHaveLength(1));

    await stop();

    expect(alerts).toHaveLength(2);
  });

  it('does not run for anyone else', async () => {
    const worker = vi.fn();
    const { command, sent } = setup(worker);

    await command(42);

    expect(sent.map((m) => m.text)).toEqual([USAGE_MESSAGE]);
    expect(worker).not.toHaveBeenCalled();
  });
});
