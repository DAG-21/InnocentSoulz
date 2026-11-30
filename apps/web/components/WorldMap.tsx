'use client';

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import {
  MUMBAI,
  directionsUrl,
  photoPublicUrl,
  resolveMapStyleUrl,
  telUrl,
  timeSince,
  toBlip,
  type LatLng,
  type MapBlip,
  type PublicBlipRow,
} from '../lib/map';
import { createBlipPoller } from '../lib/blipPoller';
import { fetchLiveHelpers, fetchResources, type LiveHelper, type MapResource } from '../lib/resources';
import { getSupabase } from '../lib/supabase';
import LocateButton from './LocateButton';
import MapLegend, { type LayerKey, type LayerVisibility } from './MapLegend';

// MapLibre 6 derives its worker URL from its own module URL and only accepts http(s) URLs. Under webpack that URL
// is file:// so the default is empty and the map fails with "Worker failed to load". Point it at the bundled asset.
if (typeof window !== 'undefined') {
  maplibregl.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());
}

// Live updates: blips every 10 s, live volunteers every 30 s (both also refetch when the tab becomes visible
// again). Resources change rarely and are fetched once on load.
const POLL_MS = 10_000;
const HELPERS_POLL_MS = 30_000;
const MIN_ZOOM = 1; // whole world
const START_ZOOM = 11;

const NEED_LABEL: Record<string, string> = {
  injured: 'Injured',
  sick: 'Sick',
  trapped: 'Trapped',
  abandoned: 'Abandoned',
  lost: 'Lost animal',
  other: 'Other',
};
const needLabel = (need: string) => NEED_LABEL[need] ?? need;

const RESOURCE_LABEL: Record<string, string> = {
  hospital: 'Animal hospital',
  clinic: 'Clinic',
  ngo: 'NGO',
  ambulance: 'Animal ambulance',
  other: 'Animal help',
};
const RESOURCE_GLYPH: Record<string, string> = { hospital: 'H', clinic: 'C', ngo: 'N', ambulance: 'A', other: '+' };

const CONDITION_LABEL: Record<string, string> = {
  conscious: 'Conscious',
  can_move: 'Can move',
  aggressive_or_scared: 'Aggressive or scared',
};

const blipLabel = (b: MapBlip) =>
  `${b.animalType}, ${b.need}${b.urgent ? ' (urgent)' : ''}, ${b.status}. Show details`;

type Selection = { kind: 'blip'; id: string } | { kind: 'resource'; id: string } | { kind: 'helper' };
type Stored = { marker: maplibregl.Marker; el: HTMLButtonElement };

const makeMarker = (map: maplibregl.Map, el: HTMLButtonElement, lng: number, lat: number): Stored => ({
  marker: new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map),
  el,
});

export default function WorldMap({ center }: { center?: LatLng }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const blipMarkers = useRef(new Map<string, Stored>());
  const resourceMarkers = useRef(new Map<string, Stored>());
  const helperMarkers = useRef(new Map<string, Stored>());
  const [mapReady, setMapReady] = useState(false);
  const [blips, setBlips] = useState<MapBlip[]>([]);
  const [resources, setResources] = useState<MapResource[]>([]);
  const [helpers, setHelpers] = useState<LiveHelper[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [visible, setVisible] = useState<LayerVisibility>({ blips: true, resources: true, helpers: true });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const userMovedRef = useRef(false); // a pan, zoom or locate click: the one-time auto-centre must not override it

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
      attributionControl: false,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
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

    userMovedRef.current = false;
    map.on('movestart', (e) => {
      if ((e as { originalEvent?: unknown }).originalEvent) userMovedRef.current = true;
    });
    if (!center && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!userMovedRef.current) map.jumpTo({ center: [pos.coords.longitude, pos.coords.latitude] });
        },
        () => {}, // denied or unavailable: stay on Mumbai
        { timeout: 8000, maximumAge: 300_000 },
      );
    }
    const stores = [blipMarkers.current, resourceMarkers.current, helperMarkers.current];
    setMapReady(true);
    return () => {
      stores.forEach((s) => {
        s.forEach(({ marker }) => marker.remove());
        s.clear();
      });
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [center]);

  const [refreshFailed, setRefreshFailed] = useState(false);

  useEffect(() => {
    const poller = createBlipPoller<MapBlip[]>({
      fetchBlips: async () => {
        const { data, error } = await getSupabase()
          .from('public_blips')
          .select(
            'id, lat, lng, animal_type, need, description, status, created_at, photo_paths, report_count, urgent, animal_count, condition, landmark',
          )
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

  // Live volunteers: every 30 s. A failure keeps the last good positions (they expire server-side anyway).
  useEffect(() => {
    const poller = createBlipPoller<LiveHelper[]>({
      fetchBlips: () => fetchLiveHelpers(getSupabase()),
      onData: setHelpers,
      onError: () => {},
      intervalMs: HELPERS_POLL_MS,
      doc: document,
    });
    poller.start();
    return () => poller.stop();
  }, []);

  // Resources: once.
  useEffect(() => {
    let cancelled = false;
    fetchResources(getSupabase())
      .then((list) => {
        if (!cancelled) setResources(list);
      })
      .catch(() => {}); // the map and blips still work without the directory
    return () => {
      cancelled = true;
    };
  }, []);

  const select = (s: Selection, el: HTMLElement) => {
    returnFocusRef.current = el;
    setSelection(s);
  };

  // Reconcile blip markers with the latest data (add new, update changed, remove attended).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const markers = blipMarkers.current;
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
        existing.el.setAttribute('aria-label', blipLabel(b));
        existing.el.dataset.status = b.status;
        existing.el.dataset.urgent = String(b.urgent);
        continue;
      }
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'marker blip-marker';
      el.setAttribute('data-testid', 'blip-marker');
      el.dataset.blipId = b.id;
      el.dataset.status = b.status;
      el.dataset.need = b.need;
      el.dataset.urgent = String(b.urgent);
      el.setAttribute('aria-label', blipLabel(b));
      el.addEventListener('click', () => select({ kind: 'blip', id: b.id }, el));
      markers.set(b.id, makeMarker(map, el, b.lng, b.lat));
    }
  }, [blips, mapReady]);

  // Resources are static for the session, so this only runs when the list or the map changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const markers = resourceMarkers.current;
    markers.forEach(({ marker }) => marker.remove());
    markers.clear();
    for (const r of resources) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'marker resource-marker';
      el.setAttribute('data-testid', 'resource-marker');
      el.dataset.type = r.type;
      el.setAttribute('aria-label', `${r.name}, ${RESOURCE_LABEL[r.type] ?? RESOURCE_LABEL.other}. Show details`);
      el.textContent = RESOURCE_GLYPH[r.type] ?? '+';
      el.addEventListener('click', () => select({ kind: 'resource', id: r.id }, el));
      markers.set(r.id, makeMarker(map, el, r.lng, r.lat));
    }
  }, [resources, mapReady]);

  // Volunteers carry no id; key by position so unchanged ones keep their element (and keyboard focus) across polls.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const markers = helperMarkers.current;
    const seen = new Map<string, number>();
    const keys = new Set<string>();
    for (const h of helpers) {
      const base = `${h.type}|${h.lat.toFixed(5)}|${h.lng.toFixed(5)}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      const key = `${base}|${n}`;
      keys.add(key);
      if (markers.has(key)) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'marker helper-marker';
      el.setAttribute('data-testid', 'helper-marker');
      el.setAttribute('aria-label', 'Volunteer, sharing location now. Show details');
      el.addEventListener('click', () => select({ kind: 'helper' }, el));
      markers.set(key, makeMarker(map, el, h.lng, h.lat));
    }
    for (const [key, m] of markers) {
      if (!keys.has(key)) {
        m.marker.remove();
        markers.delete(key);
      }
    }
  }, [helpers, mapReady]);

  const selectedBlip = selection?.kind === 'blip' ? (blips.find((b) => b.id === selection.id) ?? null) : null;
  const selectedResource =
    selection?.kind === 'resource' ? (resources.find((r) => r.id === selection.id) ?? null) : null;
  const selectedHelper = selection?.kind === 'helper';
  const shown = !!(selectedBlip || selectedResource || selectedHelper) && visible[
    selection?.kind === 'blip' ? 'blips' : selection?.kind === 'resource' ? 'resources' : 'helpers'
  ];

  useEffect(() => {
    if (shown) headingRef.current?.focus();
  }, [shown, selection]);

  const closeCard = () => {
    setSelection(null);
    const el = returnFocusRef.current;
    if (el?.isConnected) el.focus();
  };

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeCard();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shown]);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const toggle = (key: LayerKey) => setVisible((v) => ({ ...v, [key]: !v[key] }));
  const worldClass = [
    'world-map',
    !visible.blips && 'hide-blips',
    !visible.resources && 'hide-resources',
    !visible.helpers && 'hide-helpers',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={worldClass}>
      <div
        ref={containerRef}
        className="map-canvas"
        role="region"
        aria-label="Map of animals that need help"
        data-testid="world-map"
      />
      <LocateButton mapRef={mapRef} ready={mapReady} onLocate={() => (userMovedRef.current = true)} />
      <MapLegend visible={visible} counts={{ blips: blips.length, resources: resources.length, helpers: helpers.length }} onToggle={toggle} />
      <p role="status" className="map-note">
        {refreshFailed ? 'Could not refresh animals nearby. Retrying…' : ''}
      </p>
      {shown && selectedBlip && (
        <section className="map-card" aria-label="Selected report" data-testid="blip-details">
          <div className="card-head">
            <h2 ref={headingRef} tabIndex={-1}>
              {selectedBlip.animalType}: {needLabel(selectedBlip.need)}
            </h2>
            <button type="button" className="card-close" onClick={closeCard} aria-label="Close details">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="card-badges">
            {selectedBlip.urgent && <span className="badge badge-urgent">Urgent</span>}
            {selectedBlip.need === 'lost' && <span className="badge badge-lost">Lost animal</span>}
            <span role="status" className="badge">
              Status: {selectedBlip.status}
            </span>
          </p>
          {selectedBlip.landmark && <p className="card-line">Near {selectedBlip.landmark}</p>}
          <p className="card-line">{selectedBlip.description || 'No description.'}</p>
          {(selectedBlip.animalCount > 1 || selectedBlip.condition.length > 0) && (
            <p className="card-line hint">
              {selectedBlip.animalCount > 1 && `${selectedBlip.animalCount} animals`}
              {selectedBlip.animalCount > 1 && selectedBlip.condition.length > 0 && ' · '}
              {selectedBlip.condition.map((c) => CONDITION_LABEL[c] ?? c).join(', ')}
            </p>
          )}
          <p className="hint">
            Reported {timeSince(selectedBlip.createdAt)} · {selectedBlip.reportCount}{' '}
            {selectedBlip.reportCount === 1 ? 'report' : 'reports'}
          </p>
          {selectedBlip.photoPaths.length > 0 && (
            <ul className="photos">
              {selectedBlip.photoPaths.map((path, i) => (
                <li key={path}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photoPublicUrl(supabaseUrl, path)}
                    alt={`Photo ${i + 1} of ${selectedBlip.photoPaths.length} of the reported ${selectedBlip.animalType}`}
                    loading="lazy"
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {shown && selectedResource && (
        <section className="map-card" aria-label="Selected place" data-testid="resource-details">
          <div className="card-head">
            <h2 ref={headingRef} tabIndex={-1}>
              {selectedResource.name}
            </h2>
            <button type="button" className="card-close" onClick={closeCard} aria-label="Close details">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="card-badges">
            <span className="badge">{RESOURCE_LABEL[selectedResource.type] ?? RESOURCE_LABEL.other}</span>
          </p>
          {selectedResource.address && <p className="card-line">{selectedResource.address}</p>}
          <div className="row">
            {selectedResource.phone && (
              <a className="btn btn-primary" href={telUrl(selectedResource.phone)}>
                Call {selectedResource.name}
              </a>
            )}
            <a
              className="btn"
              href={directionsUrl(selectedResource.lat, selectedResource.lng)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Directions to {selectedResource.name}
            </a>
          </div>
        </section>
      )}
      {shown && selectedHelper && (
        <section className="map-card" aria-label="Selected volunteer" data-testid="helper-details">
          <div className="card-head">
            <h2 ref={headingRef} tabIndex={-1}>
              Volunteer, sharing location now
            </h2>
            <button type="button" className="card-close" onClick={closeCard} aria-label="Close details">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className="hint">Shown only while they share their live location with the app.</p>
        </section>
      )}
    </div>
  );
}
