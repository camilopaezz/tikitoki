import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_TIMEOUT_MS,
  createSelfCheck,
  nextDailyRun,
  type SelfCheckOptions,
  type SelfCheckTarget,
} from '../../../src/job/selfCheck.js';
import type { Job, JobResult, Stage } from '../../../src/job/types.js';
import { perJobDir } from '../../../src/util/tmp.js';

type OnStage = (stage: Stage) => Promise<void>;

const TIKTOK: SelfCheckTarget = {
  name: 'TikTok video',
  mode: 'passthrough',
  url: 'https://vt.tiktok.com/abc/',
};
const X_RENDER: SelfCheckTarget = {
  name: 'X post render',
  mode: 'xrender',
  url: 'https://x.com/i/status/1',
};

function writeOutput(job: Job, content = 'video'): JobResult {
  const outputPath = join(perJobDir(job.jobId), 'out.mp4');
  writeFileSync(outputPath, content);
  return { outputPath };
}

function setup(overrides: Partial<SelfCheckOptions> = {}) {
  const worker = vi.fn(async (job: Job, onStage: OnStage) => {
    await onStage('Fetching');
    return writeOutput(job);
  });
  const alert = vi.fn(async (_message: string) => {});
  const selfCheck = createSelfCheck({
    targets: [TIKTOK, X_RENDER],
    hourUtc: 12,
    worker,
    runInSlot: (check) => check(),
    alert,
    ...overrides,
  });
  return { selfCheck, worker, alert };
}

beforeEach(() => {
  for (const method of ['info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('nextDailyRun', () => {
  it.each([
    ['later today', '2026-03-01T08:30:00Z', '2026-03-01T12:00:00Z'],
    ['tomorrow once the hour has passed', '2026-03-01T12:00:01Z', '2026-03-02T12:00:00Z'],
    ['tomorrow when it is exactly the hour', '2026-03-01T12:00:00Z', '2026-03-02T12:00:00Z'],
    ['across a year end', '2026-12-31T13:00:00Z', '2027-01-01T12:00:00Z'],
  ])('picks %s', (_name, after, expected) => {
    expect(nextDailyRun(Date.parse(after), 12)).toBe(Date.parse(expected));
  });
});

describe('self-check run', () => {
  it('runs each link in its mode and stays quiet when all pass', async () => {
    const { selfCheck, worker, alert } = setup();

    const results = await selfCheck.run();

    expect(results?.map((r) => r.status)).toEqual(['ok', 'ok']);
    expect(worker.mock.calls.map(([job]) => [job.url, job.mode])).toEqual([
      [TIKTOK.url, 'passthrough'],
      [X_RENDER.url, 'xrender'],
    ]);
    expect(alert).not.toHaveBeenCalled();
  });

  it('sends one alert with platform, step and error, and still checks the rest', async () => {
    const worker = vi.fn(async (job: Job, onStage: OnStage) => {
      await onStage('Fetching');
      if (job.mode !== 'xrender') return writeOutput(job);
      await onStage('Rendering');
      throw new Error('Chromium crashed');
    });
    const { selfCheck, alert } = setup({ worker, targets: [X_RENDER, TIKTOK] });

    await selfCheck.run();

    expect(worker).toHaveBeenCalledTimes(2);
    expect(alert).toHaveBeenCalledTimes(1);
    const message = alert.mock.calls[0][0];
    expect(message).toContain('OPERATOR ALERT: self-check failed for X post render.');
    expect(message).toContain('Step: Rendering\nError: Chromium crashed');
    expect(message).toContain('Passed: TikTok video');
  });

  it('fails a check whose output file is empty', async () => {
    const { selfCheck, alert } = setup({
      targets: [TIKTOK],
      worker: async (job) => writeOutput(job, ''),
    });

    await selfCheck.run();

    expect(alert.mock.calls[0][0]).toContain('Step: Checking output');
  });

  it('keeps the end of a long error, where yt-dlp puts the cause', async () => {
    const { selfCheck, alert } = setup({
      targets: [TIKTOK],
      worker: async () => {
        throw new Error(`${'WARNING: noise\n'.repeat(500)}ERROR: post is gone`);
      },
    });

    await selfCheck.run();

    expect(alert.mock.calls[0][0]).toContain('ERROR: post is gone');
    expect(alert.mock.calls[0][0].length).toBeLessThan(800);
  });

  it('skips platforms without a link and names them in the alert', async () => {
    const worker = vi.fn().mockRejectedValue(new Error('boom'));
    const { selfCheck, alert } = setup({
      worker,
      targets: [TIKTOK, { ...X_RENDER, url: undefined }],
    });

    await selfCheck.run();

    expect(worker).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[0][0]).toContain('Skipped, no link configured: X post render');
  });

  it('reports a hung download as a timeout and moves on', async () => {
    vi.useFakeTimers();
    const worker = vi.fn(async (_job: Job, onStage: OnStage) => {
      await onStage('Fetching');
      return new Promise<JobResult>(() => {});
    });
    const { selfCheck, alert } = setup({ worker });

    const run = selfCheck.run();
    await vi.advanceTimersByTimeAsync(2 * CHECK_TIMEOUT_MS);
    await run;

    expect(worker).toHaveBeenCalledTimes(2);
    expect(alert.mock.calls[0][0]).toContain('Step: Fetching\nError: Timed out after 300s');
  });

  it('does not start a second run while one is active', async () => {
    let finish = () => {};
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const worker = vi.fn(async (job: Job) => {
      await gate;
      return writeOutput(job);
    });
    const { selfCheck } = setup({ worker, targets: [TIKTOK] });

    const first = selfCheck.run();
    expect(selfCheck.isRunning()).toBe(true);
    expect(await selfCheck.run()).toBeUndefined();
    finish();
    await first;

    expect(worker).toHaveBeenCalledTimes(1);
    expect(selfCheck.isRunning()).toBe(false);
  });
});

describe('self-check schedule', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-03-01T11:00:00Z') });
  });

  const hours = (n: number) => vi.advanceTimersByTimeAsync(n * 60 * 60 * 1000);
  const failingWorker = () => vi.fn().mockRejectedValue(new Error('blocked'));

  it('runs once a day at the configured hour, not on startup', async () => {
    const { selfCheck, alert } = setup({ worker: failingWorker() });
    selfCheck.start();

    await hours(0.9);
    expect(alert).not.toHaveBeenCalled();
    await hours(0.2);
    expect(alert).toHaveBeenCalledTimes(1);
    await hours(24);
    expect(alert).toHaveBeenCalledTimes(2);
    selfCheck.stop();
  });

  it('stops scheduling after stop', async () => {
    const { selfCheck, alert } = setup({ worker: failingWorker() });
    selfCheck.start();
    selfCheck.stop();

    await hours(48);

    expect(alert).not.toHaveBeenCalled();
  });

  it('skips the remaining checks when stopped mid-run', async () => {
    const worker = failingWorker();
    const { selfCheck } = setup({ worker });

    const run = selfCheck.run();
    selfCheck.stop();
    await run;

    expect(worker).toHaveBeenCalledTimes(1);
  });
});
