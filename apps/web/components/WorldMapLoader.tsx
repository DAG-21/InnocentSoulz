'use client';

import dynamic from 'next/dynamic';

// maplibre-gl needs the browser; the surrounding page stays server-rendered.
const WorldMap = dynamic(() => import('./WorldMap'), {
  ssr: false,
  loading: () => <p className="map-loading">Loading map…</p>,
});

export default function WorldMapLoader() {
  return <WorldMap />;
}
