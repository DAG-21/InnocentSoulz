'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_MODAL_EVENT } from './LocateButton';
import { ReportModal } from './ReportModal';

/** Bottom-right "New report" button plus its modal. `?report=1` opens the modal on load. */
export default function NewReportButton() {
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setReady(true);
    if (new URLSearchParams(window.location.search).get('report') === '1') setOpen(true);
  }, []);

  // The map's locate button unmounts while the modal covers the map.
  useEffect(() => {
    document.body.toggleAttribute('data-report-open', open);
    window.dispatchEvent(new CustomEvent(REPORT_MODAL_EVENT, { detail: { open } }));
    return () => document.body.removeAttribute('data-report-open');
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    if (new URLSearchParams(window.location.search).has('report')) window.history.replaceState(null, '', '/');
    // Wait for the dialog to unmount, then hand focus back to the button.
    requestAnimationFrame(() => buttonRef.current?.focus());
  }, []);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="btn btn-primary new-report-btn"
        data-ready={ready ? 'true' : 'false'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        New report
      </button>
      {open && <ReportModal onClose={close} />}
    </>
  );
}
