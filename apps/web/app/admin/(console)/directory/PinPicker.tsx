'use client';

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef } from 'react';
import { MUMBAI, resolveMapStyleUrl } from '../../../../lib/map';

// Same worker setup as the public map (MapLibre 6 needs an explicit http(s) worker URL under webpack).
if (typeof window !== 'undefined') {
  maplibregl.setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());
}

export interface Pin {
  lat: number;
  lng: number;
}

/** A small map with one draggable pin. Click the map or drag the pin to set the location. */
export default function PinPicker({ value, onChange }: { value: Pin | null; onChange: (pin: Pin) => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initial = useRef(value);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const start = initial.current ?? { lat: MUMBAI.lat, lng: MUMBAI.lng };
    const map = new maplibregl.Map({
      container,
      style: resolveMapStyleUrl(process.env.NEXT_PUBLIC_MAP_STYLE_URL),
      center: [start.lng, start.lat],
      zoom: initial.current ? 16 : 11,
      attributionControl: false,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('error', () => {});

    const marker = new maplibregl.Marker({ draggable: true, color: '#b4441f' });
    markerRef.current = marker;
    if (initial.current) marker.setLngLat([start.lng, start.lat]).addTo(map);
    marker.on('dragend', () => {
      const p = marker.getLngLat();
      onChangeRef.current({ lat: p.lat, lng: p.lng });
    });
    map.on('click', (e) => {
      marker.setLngLat(e.lngLat).addTo(map);
      onChangeRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    });
    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  // The coordinates box moved the pin: follow it.
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker || !value) return;
    const cur = marker.getLngLat();
    const placed = marker.getElement().isConnected;
    if (placed && Math.abs(cur.lat - value.lat) < 1e-7 && Math.abs(cur.lng - value.lng) < 1e-7) return;
    marker.setLngLat([value.lng, value.lat]).addTo(map);
    map.easeTo({ center: [value.lng, value.lat], zoom: Math.max(map.getZoom(), 15) });
  }, [value]);

  return (
    <div
      ref={containerRef}
      className="pin-picker"
      role="application"
      aria-label="Pin map. Click the map or drag the pin to set the location, or type the numbers in the box above."
      data-testid="pin-picker"
    />
  );
}
