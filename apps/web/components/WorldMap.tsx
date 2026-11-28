'use client';

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import {
  MUMBAI,
  photoPublicUrl,
  resolveMapStyleUrl,
  timeSince,
  toBlip,
  type LatLng,
  type MapBlip,
  type PublicBlipRow,
} from '../lib/map';
import { createBlipPoller } from '../lib/blipPoller';
import { getSupabase } from '../lib/supabase';

// Live updates: poll public_blips every 10 s and refetch when the tab becomes visible again.
const POLL_MS = 10_000;
const MIN_ZOOM = 1; // whole world
const START_ZOOM = 11;

const label = (b: MapBlip) => `${b.animalType}, ${b.need}, ${b.status}. Show details`;

export default function WorldMap({ center }: { center?: LatLng }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef(new Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement }>());
  const [blips, setBlips] = useState<MapBlip[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Create the map once. DOM markers keep blips visible even if the tile style fails to load (offline).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const start = center ?? MUMBAI;
    const map = new maplibregl.Map({
      container,
      style: resolveMapStyleUrl(process.env.NEXT_PUBLIC_MAP_STYLE_URL),
      center: [start.lng, start.lat],
      zoom: START_ZOOM,
      minZoom: MIN_ZOOM,
      maxZoom: 18,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('error', () => {}); // tile/style failures are cosmetic (markers are DOM); only data failures are announced
    const publish = () => {
      const c = map.getCenter();
      container.dataset.lng = c.lng.toFixed(4);
      container.dataset.lat = c.lat.toFixed(4);
      container.dataset.zoom = map.getZoom().toFixed(2);
    };
    publish();
    map.on('move', publish);

    let userMoved = false;
    map.on('movestart', (e) => {
      if ((e as { originalEvent?: unknown }).originalEvent) userMoved = true;
    });
    if (!center && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!userMoved) map.jumpTo({ center: [pos.coords.longitude, pos.coords.latitude] });
        },
        () => {}, // denied or unavailable: stay on Mumbai
        { timeout: 8000, maximumAge: 300_000 },
      );
    }
    const markers = markersRef.current;
    return () => {
      markers.forEach(({ marker }) => marker.remove());
      markers.clear();
      map.remove();
      mapRef.current = null;
    };
  }, [center]);

  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    const poller = createBlipPoller<MapBlip[]>({
      fetchBlips: async () => {
        const { data, error } = await getSupabase()
          .from('public_blips')
          .select('id, lat, lng, animal_type, need, description, status, created_at, photo_paths, report_count')
          .order('created_at', { ascending: false })
          .limit(1000);
        if (error || !data) throw error ?? new Error('no data');
        return (data as PublicBlipRow[]).map(toBlip);
      },
      onData: (list) => {
        setBlips(list);
        setRefreshFailed(false);
      },
      onError: () => setRefreshFailed(true), // keep the last good data
      intervalMs: POLL_MS,
      doc: document,
    });
    poller.start();
    return () => poller.stop();
  }, []);

  // Reconcile markers with the latest data (add new, update changed, remove attended).
  // Runs after the map effect (same commit), so mapRef is set.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const markers = markersRef.current;
    const ids = new Set(blips.map((b) => b.id));
    for (const [id, m] of markers) {
      if (!ids.has(id)) {
        m.marker.remove();
        markers.delete(id);
      }
    }
    for (const b of blips) {
      const existing = markers.get(b.id);
      if (existing) {
        existing.el.setAttribute('aria-label', label(b));
        existing.el.dataset.status = b.status;
        continue;
      }
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'blip-marker';
      el.setAttribute('data-testid', 'blip-marker');
      el.dataset.blipId = b.id;
      el.dataset.status = b.status;
      el.setAttribute('aria-label', label(b));
      el.addEventListener('click', () => setSelectedId(b.id));
      const marker = new maplibregl.Marker({ element: el }).setLngLat([b.lng, b.lat]).addTo(map);
      markers.set(b.id, { marker, el });
    }
  }, [blips, center]);

  const selected = blips.find((b) => b.id === selectedId) ?? null;
  useEffect(() => {
    if (selectedId) headingRef.current?.focus();
  }, [selectedId]);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

  return (
    <div className="world-map">
      <div
        ref={containerRef}
        className="map-canvas"
        role="region"
        aria-label="Map of animals that need help"
        data-testid="world-map"
      />
      <p className="hint map-attribution">
        Map data © OpenStreetMap contributors, tiles by{' '}
        <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">
          OpenFreeMap
        </a>
        .
      </p>
      <p role="status" className="hint map-attribution">
        {refreshFailed ? 'Could not refresh animals nearby. Retrying…' : ''}
      </p>
      {selected && (
        <section className="blip-details" aria-label="Selected report" data-testid="blip-details">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 ref={headingRef} tabIndex={-1} style={{ margin: 0 }}>
              {selected.animalType}: {selected.need}
            </h2>
            <button type="button" className="btn" onClick={() => setSelectedId(null)}>
              Close details
            </button>
          </div>
          <p role="status">Status: {selected.status}</p>
          <p>{selected.description || 'No description.'}</p>
          <p className="hint">
            Reported {timeSince(selected.createdAt)} · {selected.reportCount}{' '}
            {selected.reportCount === 1 ? 'report' : 'reports'}
          </p>
          {selected.photoPaths.length > 0 && (
            <ul className="photos">
              {selected.photoPaths.map((path, i) => (
                <li key={path}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoPublicUrl(supabaseUrl, path)}
                    alt={`Photo ${i + 1} of ${selected.photoPaths.length} of the reported ${selected.animalType}`}
                    loading="lazy"
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
