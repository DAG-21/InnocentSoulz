'use client';

import { useEffect, useId, useRef, useState } from 'react';

export type LayerKey = 'blips' | 'resources' | 'helpers';
export type LayerVisibility = Record<LayerKey, boolean>;

const LAYERS: { key: LayerKey; label: string; swatch: string }[] = [
  { key: 'blips', label: 'Animals needing help', swatch: 'blip' },
  { key: 'resources', label: 'Hospitals, clinics, NGOs and ambulances', swatch: 'resource' },
  { key: 'helpers', label: 'Volunteers sharing location', swatch: 'helper' },
];

export default function MapLegend({
  visible,
  counts,
  onToggle,
}: {
  visible: LayerVisibility;
  counts: Record<LayerKey, number>;
  onToggle: (key: LayerKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="legend" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="map-chip"
        aria-label="Legend"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="legend-icon" aria-hidden="true" />
        <span className="legend-text">Legend</span>
      </button>
      <div id={panelId} className="legend-panel" hidden={!open} role="group" aria-label="Map layers">
        <ul>
          {LAYERS.map(({ key, label, swatch }) => (
            <li key={key}>
              <label className="legend-row">
                <input type="checkbox" checked={visible[key]} onChange={() => onToggle(key)} />
                <span className={`swatch swatch-${swatch}`} aria-hidden="true" />
                <span className="legend-label">{label}</span>
                <span className="legend-count" aria-label={`${counts[key]} shown`}>
                  {counts[key]}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="legend-key">
          <span className="swatch swatch-urgent" aria-hidden="true" /> Urgent
          <span className="swatch swatch-lost" aria-hidden="true" /> Lost animal
        </p>
        <p className="legend-credit">
          Map data © OpenStreetMap contributors, tiles by{' '}
          <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">
            OpenFreeMap
          </a>
          .
        </p>
      </div>
    </div>
  );
}
