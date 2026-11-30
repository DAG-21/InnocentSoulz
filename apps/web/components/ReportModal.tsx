'use client';

import { useEffect, useRef } from 'react';
import { ReportForm } from './ReportForm';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, iframe, [tabindex]:not([tabindex="-1"])';

/**
 * Modal card over the map. All form state lives in <ReportForm/> below, which only unmounts when the modal closes,
 * so a map poll or re-render behind it never clears typed text or photos.
 */
export function ReportModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  /** Focusable controls inside the dialog, minus the two trap sentinels. */
  const focusables = () =>
    Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
      (el) => !el.hasAttribute('data-sentinel') && el.offsetParent !== null && !el.closest('[hidden]'),
    );
  const focusEdge = (edge: 'first' | 'last') => {
    const items = focusables();
    (edge === 'first' ? items[0] : items[items.length - 1])?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCloseRef.current();
    }
  };

  return (
    <div className="report-overlay">
      <div
        ref={dialogRef}
        className="report-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {/* Sentinels wrap focus: tabbing past either end (including out of the Turnstile iframe) lands here. */}
        <div tabIndex={0} data-sentinel="" aria-hidden="true" onFocus={(e) => focusEdge(e.relatedTarget === dialogRef.current || !e.relatedTarget ? 'first' : 'last')} />
        <header className="report-head">
          <h2 id="report-title">New report</h2>
          <button type="button" className="btn report-close" onClick={onClose}>
            Close
          </button>
        </header>
        <ReportForm />
        <div tabIndex={0} data-sentinel="" aria-hidden="true" onFocus={() => focusEdge('first')} />
      </div>
    </div>
  );
}
