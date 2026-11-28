import Link from 'next/link';
import WorldMapLoader from '../components/WorldMapLoader';

export const metadata = { title: { absolute: 'InnocentSoulz - report an animal in need' } };

export default function HomePage() {
  return (
    <>
      <h1>InnocentSoulz</h1>
      <p>
        See animals that need help near you, or report one in seconds. Take a photo, share your location and nearby
        rescuers, clinics and volunteers are alerted right away.
      </p>
      <Link className="btn btn-primary btn-block" href="/report">
        Report an animal
      </Link>
      <h2>Animals that need help</h2>
      <div className="map-breakout">
        <WorldMapLoader />
      </div>
    </>
  );
}
