import WorldMapLoader from './WorldMapLoader';
import NewReportButton from './NewReportButton';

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
        <p className="noscript-report">Reporting needs JavaScript, a camera and location access.</p>
      </noscript>
      <div id="new-report-slot" className="new-report-slot">
        <NewReportButton />
      </div>
    </div>
  );
}
