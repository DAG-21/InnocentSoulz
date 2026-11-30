import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../../../../lib/admin/auth';
import PlaceForm from '../PlaceForm';

export const metadata: Metadata = { title: 'Add a place' };

export default async function NewPlacePage() {
  await requireAdmin();
  return (
    <>
      <p>
        <Link href="/admin/directory">&larr; Directory</Link>
      </p>
      <h1>Add a place</h1>
      <PlaceForm initial={{ type: '', name: '', phone: '', address: '', lat: null, lng: null }} />
    </>
  );
}
