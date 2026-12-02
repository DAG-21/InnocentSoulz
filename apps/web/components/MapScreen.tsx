import WorldMapLoader from './WorldMapLoader';
import NewReportButton from './NewReportButton';

/** Full-viewport home: the map, and a reserved slot for the "New report" button. */
export default function MapScreen() {
  return (
    <div className="map-screen">
      <WorldMapLoader />
      <h1 className="sr-only">InnocentSoulz</h1>
      <noscript>
        <p className="noscript-report">Reporting needs JavaScript, a camera and location access.</p>
      </noscript>
      <div id="new-report-slot" className="new-report-slot">
        <NewReportButton />
      </div>
    </div>
  );
}
