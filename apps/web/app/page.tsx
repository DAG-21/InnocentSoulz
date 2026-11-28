// Placeholder: Task 7 replaces this with the map home page.
import Link from 'next/link';

export default function HomePage() {
  return (
    <>
      <h1>InnocentSoulz</h1>
      <p>Spotted an animal that needs help?</p>
      <Link className="btn btn-primary" href="/report">
        Report an animal
      </Link>
    </>
  );
}
