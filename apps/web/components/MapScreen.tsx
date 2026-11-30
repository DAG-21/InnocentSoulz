import WorldMapLoader from './WorldMapLoader';

/** Full-viewport home: the map, a minimal brand header, and a reserved slot for the "New report" button. */
export default function MapScreen() {
  return (
    <div className="map-screen">
      <WorldMapLoader />
      <header className="brand">
        <span className="brand-mark" aria-hidden="true" />
        <h1>InnocentSoulz</h1>
      </header>
      <noscript>
        <a className="btn btn-primary noscript-report" href="/report">
          Report an animal
        </a>
      </noscript>
      {/* Task 4: the "New report" button mounts here (bottom right). Keep this container empty until then. */}
      <div id="new-report-slot" className="new-report-slot" />
    </div>
  );
}
