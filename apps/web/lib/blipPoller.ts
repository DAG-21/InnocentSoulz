export interface PollerDoc {
  hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface BlipPollerOptions<T> {
  fetchBlips: () => Promise<T>;
  onData: (data: T) => void;
  onError: (error: unknown) => void;
  intervalMs: number;
  doc: PollerDoc;
}

/**
 * Polls on an interval and when the tab becomes visible. Requests never overlap (a refresh requested while one is in
 * flight triggers exactly one follow-up afterwards), so responses are always applied in request order. Interval ticks
 * are skipped while the tab is hidden. Results arriving after stop() are dropped.
 */
export function createBlipPoller<T>(o: BlipPollerOptions<T>) {
  let inFlight = false;
  let rerun = false;
  let generation = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function refresh(): Promise<void> {
    if (inFlight) {
      rerun = true;
      return;
    }
    inFlight = true;
    const mine = generation;
    try {
      const data = await o.fetchBlips();
      if (mine === generation) o.onData(data);
    } catch (e) {
      if (mine === generation) o.onError(e);
    } finally {
      inFlight = false;
    }
    if (rerun && mine === generation) {
      rerun = false;
      await refresh();
    }
  }

  const onVisibility = () => {
    if (!o.doc.hidden) void refresh();
  };

  return {
    refresh,
    start() {
      void refresh();
      timer = setInterval(() => {
        if (!o.doc.hidden) void refresh();
      }, o.intervalMs);
      o.doc.addEventListener('visibilitychange', onVisibility);
    },
    stop() {
      generation++;
      rerun = false;
      if (timer) clearInterval(timer);
      timer = undefined;
      o.doc.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
