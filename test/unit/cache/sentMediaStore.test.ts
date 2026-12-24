import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type SentFile, SentMediaStore } from '../../../src/cache/sentMediaStore.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const files: SentFile[] = [
  { type: 'photo', fileId: 'a' },
  { type: 'video', fileId: 'b' },
];

describe('SentMediaStore', () => {
  let dir: string;
  let path: string;
  let now: number;
  const open = (maxEntries?: number) =>
    new SentMediaStore({ path, ttlDays: 1, maxEntries, now: () => now });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sent-media-'));
    path = join(dir, 'nested', 'store.json');
    now = 1_000_000;
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('survives a restart with files in order', () => {
    open().set('k', files);
    expect(open().get('k')).toEqual(files);
  });

  it('persists deletions', () => {
    const store = open();
    store.set('k', files);
    store.delete('k');
    expect(open().get('k')).toBeUndefined();
  });

  it('expires entries', () => {
    const store = open();
    store.set('k', files);
    now += DAY_MS - 1;
    expect(store.get('k')).toEqual(files);
    now += 1;
    expect(store.get('k')).toBeUndefined();
    expect(open().get('k')).toBeUndefined();
  });

  it('drops the oldest sends past the size limit', () => {
    const store = open(2);
    store.set('a', files);
    store.set('b', files);
    store.set('a', files);
    store.set('c', files);
    expect(store.get('b')).toBeUndefined();
    expect(store.get('a')).toEqual(files);
    expect(store.get('c')).toEqual(files);
  });

  it.each(['{"truncated', '{}', '[["k",{"sentAt":1,"files":[]}]]'])(
    'starts empty when the file contains %s',
    (content) => {
      path = join(dir, 'store.json');
      writeFileSync(path, content);
      const store = open();
      expect(store.get('k')).toBeUndefined();
      store.set('k', files);
      expect(open().get('k')).toEqual(files);
    },
  );

  it('keeps working in memory when the disk is not writable', () => {
    writeFileSync(join(dir, 'file'), '');
    path = join(dir, 'file', 'store.json');
    const store = open();
    expect(() => store.set('k', files)).not.toThrow();
    expect(store.get('k')).toEqual(files);
  });
});
