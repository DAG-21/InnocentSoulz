'use client';

import { useEffect, useRef, useState } from 'react';

interface TurnstileApi {
  render(
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

function loadScript(): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = SCRIPT_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'))));
    script.addEventListener('error', () => {
      script?.remove(); // a failed tag can never recover; the next attempt adds a fresh one
      reject(new Error('turnstile'));
    });
  });
}

/** Cloudflare Turnstile widget. Bump `resetCount` to request a fresh single-use token. */
export function Turnstile({
  siteKey,
  onToken,
  resetCount,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
  resetCount: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    loadScript()
      .then((api) => {
        if (cancelled || !host.current) return;
        widgetId.current = api.render(host.current, {
          sitekey: siteKey,
          callback: (t) => onTokenRef.current(t),
          'expired-callback': () => onTokenRef.current(null),
          'error-callback': () => {
            onTokenRef.current(null);
            setFailed(true);
          },
        });
      })
      .catch(() => {
        if (cancelled) return;
        onTokenRef.current(null);
        setFailed(true);
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, attempt]);

  useEffect(() => {
    if (resetCount > 0 && widgetId.current && window.turnstile) {
      onTokenRef.current(null);
      window.turnstile.reset(widgetId.current);
    }
  }, [resetCount]);

  return (
    <div role="group" aria-label="Human verification">
      <div ref={host} />
      {failed && (
        <div role="alert" className="error-box">
          <p>
            We could not load the human check, so reports cannot be sent yet. Check your connection, and if you use an
            ad blocker, allow challenges.cloudflare.com for this site.
          </p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
            Retry verification
          </button>
        </div>
      )}
    </div>
  );
}
