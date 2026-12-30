import { Api, GrammyError, HttpError } from 'grammy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOperatorAlerts } from '../../../src/bot/operatorAlerts.js';

const TOKEN = '123456:fake-secret';

const networkError = () =>
  new HttpError("Network request for 'sendMessage' failed!", new Error('read ECONNRESET'));

function apiError(error_code: number, retry_after?: number) {
  return new GrammyError(
    'Call failed!',
    { ok: false, error_code, description: 'nope', parameters: { retry_after } },
    'sendMessage',
    {},
  );
}

function setup(send = vi.fn<(message: string, signal: AbortSignal) => Promise<unknown>>()) {
  return { send, ...createOperatorAlerts({ send, botToken: TOKEN }) };
}

describe('operator alerts', () => {
  let logs: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    logs = [];
    for (const method of ['warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((line: string) => void logs.push(line));
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['a network error', networkError()],
    ['a server error', apiError(502)],
  ])('retries after %s until the alert is sent', async (_name, err) => {
    const { send, alert } = setup();
    send.mockRejectedValueOnce(err).mockResolvedValue({});

    alert('hello');
    await vi.runAllTimersAsync();

    expect(send.mock.calls.map(([message]) => message)).toEqual(['hello', 'hello']);
    expect(logs).toHaveLength(1);
  });

  it('waits as long as Telegram asks after a 429', async () => {
    const { send, alert } = setup();
    send.mockRejectedValueOnce(apiError(429, 30)).mockResolvedValue({});

    alert('hello');
    await vi.advanceTimersByTimeAsync(29_999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['400', apiError(400)],
    ['403', apiError(403)],
    ['429 with a wait past the limit', apiError(429, 600)],
  ])('does not retry %s', async (_name, err) => {
    const { send, alert } = setup();
    send.mockRejectedValue(err);

    alert('hello');
    await vi.runAllTimersAsync();

    expect(send).toHaveBeenCalledTimes(1);
    expect(logs.join()).toContain('Failed to alert operator after 1 attempt(s)');
  });

  it('gives up within two minutes', async () => {
    const { send, alert } = setup();
    send.mockRejectedValue(networkError());

    alert('hello');
    await vi.advanceTimersByTimeAsync(120_000);

    expect(send).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
    expect(logs.at(-1)).toContain('Failed to alert operator after 5 attempt(s)');
  });

  it('makes one last attempt when the bot stops during a wait', async () => {
    const { send, alert, stop, flush } = setup();
    send.mockRejectedValue(networkError());
    alert('hello');
    await vi.advanceTimersByTimeAsync(0);

    stop();
    await flush();

    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries an alert raised after the bot stopped once, without waiting', async () => {
    const { send, alert, stop, flush } = setup();
    send.mockRejectedValue(networkError());

    stop();
    alert('hello');
    await flush();

    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not let a hanging request delay shutdown for long', async () => {
    const { send, alert, stop, flush } = setup();
    send.mockReturnValue(new Promise(() => {}));
    alert('hello');

    stop();
    const flushed = vi.fn();
    void flush().then(flushed);
    await vi.advanceTimersByTimeAsync(3_000);

    expect(flushed).toHaveBeenCalled();
  });

  it('logs the cause of a network error without the bot token', async () => {
    vi.useRealTimers();
    // Nothing listens on port 1, so this is grammY's real error with the URL in it.
    const api = new Api(TOKEN, { apiRoot: 'http://127.0.0.1:1' });
    const errors: unknown[] = [];
    const { alert, stop, flush } = createOperatorAlerts({
      botToken: TOKEN,
      send: (message) =>
        api.sendMessage(7, message).catch((err: HttpError) => {
          errors.push(err.error);
          throw err;
        }),
    });

    stop();
    alert('hello');
    await flush();

    expect(String(errors[0])).toContain(TOKEN);
    expect(logs.join()).toContain('ECONNREFUSED');
    expect(logs.join()).not.toContain('fake-secret');
  });
});
