'use client';

import * as maplibregl from 'maplibre-gl';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  LOCATE_FAILED_MESSAGE,
  LOCATE_OPTIONS,
  accuracyDiameterPx,
  locateErrorMessage,
  locateZoom,
} from '../lib/locate';

type Phase = 'idle' | 'busy';

/**
 * Bottom-right "Show my location" button (stacked above "New report") and the "Your location" marker.
 * The position is used only to move the map and place the marker; it is never stored or sent anywhere.
 */
export default function LocateButton({
  mapRef,
  ready,
  onLocate,
}: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  onLocate: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('');
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cleanupRef.current?.();
      markerRef.current?.remove();
      markerRef.current = null;
    };
  }, []);

  // The map was rebuilt or removed: drop the stale marker.
  useEffect(() => {
    if (ready) return;
    cleanupRef.current?.();
    cleanupRef.current = null;
    markerRef.current?.remove();
    markerRef.current = null;
    busyRef.current = false;
    setPhase('idle');
  }, [ready]);

  const place = (map: maplibregl.Map, pos: GeolocationPosition) => {
    const { latitude: lat, longitude: lng, accuracy } = pos.coords;
    cleanupRef.current?.();
    markerRef.current?.remove();
    const el = document.createElement('div');
    el.className = 'you-marker';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Your location');
    el.setAttribute('data-testid', 'you-marker');
    const ring = document.createElement('span');
    ring.className = 'you-accuracy';
    ring.setAttribute('aria-hidden', 'true');
    const dot = document.createElement('span');
    dot.className = 'you-dot';
    dot.setAttribute('aria-hidden', 'true');
    el.append(ring, dot);
    const sizeRing = () => {
      const d = accuracyDiameterPx(accuracy, lat, map.getZoom());
      ring.style.width = ring.style.height = `${d}px`;
      ring.style.display = d > 24 ? 'block' : 'none'; // hide it when smaller than the dot
    };
    sizeRing();
    map.on('zoom', sizeRing);
    cleanupRef.current = () => map.off('zoom', sizeRing);
    markerRef.current = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
    map.flyTo({ center: [lng, lat], zoom: locateZoom(map.getZoom()) });
  };

  const locate = () => {
    if (busyRef.current) return;
    const map = mapRef.current;
    if (!map) return;
    onLocate();
    setMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setMessage(LOCATE_FAILED_MESSAGE);
      return;
    }
    busyRef.current = true;
    setPhase('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!aliveRef.current || mapRef.current !== map) return;
        busyRef.current = false;
        place(map, pos);
        setMessage('');
        setPhase('idle');
      },
      (err) => {
        if (!aliveRef.current || mapRef.current !== map) return;
        busyRef.current = false;
        setMessage(locateErrorMessage(err.code));
        setPhase('idle');
      },
      LOCATE_OPTIONS,
    );
  };

  return (
    <>
      <button
        type="button"
        className="locate-btn"
        aria-label="Show my location"
        aria-busy={phase === 'busy'}
        data-testid="locate-button"
        disabled={!ready}
        onClick={locate}
      >
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      </button>
      <p role="status" className="locate-note">
        {phase === 'busy' ? 'Finding your location…' : message}
      </p>
    </>
  );
}
