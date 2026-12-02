'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ReportForm } from './ReportForm';

/** Keep in step with the closing animation in globals.css. */
const CLOSE_MS = 280;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Modal card over the map. All form state lives in <ReportForm/> below, which only unmounts when the modal closes,
 * so a map poll or re-render behind it never clears typed text or photos. Closing a dirty draft asks first.
 */
export function ReportModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const [confirming, setConfirming] = useState(false);
  // Closing slides the sheet back down first, then tells the parent to unmount it.
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const finishClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    closeTimer.current = setTimeout(() => onCloseRef.current(), still ? 0 : CLOSE_MS);
  }, []);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  // While a send is in flight the form must stay mounted: unmounting would lose the tracking link, and a report
  // lost that way gets resent as a duplicate. Close, Esc and Discard are all unavailable until it settles.
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  sendingRef.current = sending;

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  // Warn before a reload or tab close would throw the draft away. Removed on close, submit and discard.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  // The confirm is about a draft that no longer exists once a send starts or completes (success view is not dirty).
  useEffect(() => {
    if (sending || !dirty) setConfirming(false);
  }, [sending, dirty]);

  /** Close, or ask first when the draft has anything in it. */
  const requestClose = useCallback(() => {
    if (sendingRef.current) return;
    if (dirtyRef.current) setConfirming(true);
    else finishClose();
  }, [finishClose]);

  /** Focusable controls inside the dialog, minus the two trap sentinels and anything inert. */
  const focusables = () =>
    Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(
      (el) =>
        !el.hasAttribute('data-sentinel') && el.offsetParent !== null && !el.closest('[hidden]') && !el.closest('[inert]'),
    );
  const focusEdge = (edge: 'first' | 'last') => {
    const items = focusables();
    (edge === 'first' ? items[0] : items[items.length - 1])?.focus();
  };

  // Esc is handled on the document so it still works when focus was lost (for example after the confirm closes).
  const confirmingRef = useRef(false);
  confirmingRef.current = confirming;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmingRef.current) setConfirming(false);
      else requestClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [requestClose]);

  // Safety net: if focus ever lands outside the dialog (for example leaving the Turnstile iframe backwards),
  // wrap it back in. Elements before the dialog in the page mean we came from the start, so go to the end.
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const dialog = dialogRef.current;
      const target = e.target as Node | null;
      if (!dialog || !target || dialog.contains(target)) return;
      const before = !!(target.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING);
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute('data-sentinel') && el.offsetParent !== null && !el.closest('[hidden]') && !el.closest('[inert]'),
      );
      (before ? items[items.length - 1] : items[0])?.focus();
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  /** Wrap Tab at both ends of the dialog (the sentinels and focusin handler cover the Turnstile iframe). */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === items[0] || active === dialogRef.current)) {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (!e.shiftKey && active === items[items.length - 1]) {
      e.preventDefault();
      items[0].focus();
    }
  };

  const keepEditing = () => {
    setConfirming(false);
    // The confirm unmounts, so put focus back on a real control instead of letting it fall to the page.
    requestAnimationFrame(() => focusEdge('first'));
  };

  return (
    <div className={closing ? 'report-overlay is-closing' : 'report-overlay'}>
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
        <div
          tabIndex={0}
          data-sentinel=""
          aria-hidden="true"
          onFocus={(e) => focusEdge(e.relatedTarget === dialogRef.current || !e.relatedTarget ? 'first' : 'last')}
        />
        <div className="report-inner" inert={confirming}>
          <header className="report-head">
            <h2 id="report-title">New report</h2>
            <button type="button" className="btn report-close" onClick={requestClose} disabled={sending}>
              Close
            </button>
          </header>
          <ReportForm onDirtyChange={setDirty} onSendingChange={setSending} />
        </div>
        {confirming && (
          <div className="report-confirm" role="alertdialog" aria-modal="true" aria-labelledby="discard-title">
            <div className="report-confirm-card">
              <h3 id="discard-title">Discard this report?</h3>
              <p>Your text and photos will be lost.</p>
              <div className="row">
                <button ref={keepRef} type="button" className="btn btn-primary" onClick={keepEditing}>
                  Keep editing
                </button>
                <button type="button" className="btn" disabled={sending} onClick={finishClose}>
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
        <div tabIndex={0} data-sentinel="" aria-hidden="true" onFocus={() => focusEdge('first')} />
      </div>
    </div>
  );
}
