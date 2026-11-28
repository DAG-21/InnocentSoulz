import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlipPoller, type PollerDoc } from './blipPoller';

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeDoc() {
  const listeners = new Set<() => void>();
  const doc: PollerDoc & { fire(): void } = {
    hidden: false,
    addEventListener: (_t, l) => void listeners.add(l),
    removeEventListener: (_t, l) => void listeners.delete(l),
    fire: () => listeners.forEach((l) => l()),
  };
  return { doc, listeners };
}

describe('createBlipPoller', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('never overlaps requests; a refresh during a request runs once more afterwards, in order', async () => {
    const { doc } = fakeDoc();
    const calls: ReturnType<typeof deferred<string>>[] = [];
    const seen: string[] = [];
    const poller = createBlipPoller<string>({
      fetchBlips: () => {
        const d = deferred<string>();
        calls.push(d);
        return d.promise;
      },
      onData: (d) => seen.push(d),
      onError: () => {},
      intervalMs: 10_000,
      doc,
    });
    void poller.refresh();
    void poller.refresh();
    void poller.refresh();
    expect(calls).toHaveLength(1);
    vi.useRealTimers();
    calls[0].resolve('old');
    await tick();
    expect(seen).toEqual(['old']);
    expect(calls).toHaveLength(2); // exactly one follow-up, not two
    calls[1].resolve('new');
    await tick();
    expect(seen).toEqual(['old', 'new']);
  });

  it('ignores results that arrive after stop()', async () => {
    const { doc } = fakeDoc();
    const d = deferred<string>();
    const seen: string[] = [];
    const poller = createBlipPoller<string>({
      fetchBlips: () => d.promise,
      onData: (x) => seen.push(x),
      onError: () => {},
      intervalMs: 10_000,
      doc,
    });
    const p = poller.refresh();
    poller.stop();
    vi.useRealTimers();
    d.resolve('late');
    await p;
    expect(seen).toEqual([]);
  });

  it('reports errors, keeps polling, and signals recovery through onData', async () => {
    const { doc } = fakeDoc();
    const errors: unknown[] = [];
    const seen: string[] = [];
    let n = 0;
    const poller = createBlipPoller<string>({
      fetchBlips: async () => {
        if (n++ === 0) throw new Error('down');
        return 'ok';
      },
      onData: (x) => seen.push(x),
      onError: (e) => errors.push(e),
      intervalMs: 10_000,
      doc,
    });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).toEqual(['ok']);
    poller.stop();
  });

  it('polls on the interval, skips ticks while hidden, and refetches when the tab becomes visible', async () => {
    const { doc } = fakeDoc();
    const fetchBlips = vi.fn(async () => 'x');
    const poller = createBlipPoller<string>({ fetchBlips, onData: () => {}, onError: () => {}, intervalMs: 10_000, doc });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBlips).toHaveBeenCalledTimes(1); // initial load
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchBlips).toHaveBeenCalledTimes(2);
    doc.hidden = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchBlips).toHaveBeenCalledTimes(2); // hidden: skipped
    doc.fire(); // visibilitychange while hidden: no fetch
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBlips).toHaveBeenCalledTimes(2);
    doc.hidden = false;
    doc.fire();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchBlips).toHaveBeenCalledTimes(3);
    poller.stop();
  });

  it('stop() clears the interval and removes the listener', async () => {
    const { doc, listeners } = fakeDoc();
    const fetchBlips = vi.fn(async () => 'x');
    const poller = createBlipPoller<string>({ fetchBlips, onData: () => {}, onError: () => {}, intervalMs: 10_000, doc });
    poller.start();
    expect(listeners.size).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    poller.stop();
    expect(listeners.size).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchBlips).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
