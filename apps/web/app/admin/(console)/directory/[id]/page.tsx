import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireAdmin } from '../../../../../lib/admin/auth';
import { deleteResource } from '../../../actions';
import PlaceForm from '../PlaceForm';

export const metadata: Metadata = { title: 'Edit place' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ResourceRow {
  id: string;
  type: string;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

export default async function EditPlacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const { supabase } = await requireAdmin();
  const { data } = await supabase.rpc('admin_list_resources', { p_limit: 1000 });
  const place = ((data ?? []) as ResourceRow[]).find((r) => r.id === id);
  if (!place) notFound();
  return (
    <>
      <p>
        <Link href="/admin/directory">&larr; Directory</Link>
      </p>
      <h1>Edit place</h1>
      <PlaceForm
        initial={{
          id: place.id,
          type: place.type,
          name: place.name,
          phone: place.phone ?? '',
          address: place.address ?? '',
          lat: place.lat,
          lng: place.lng,
        }}
      />
      <h2>Delete this place</h2>
      <form action={deleteResource}>
        <input type="hidden" name="resourceId" value={place.id} />
        <button className="btn btn-danger-outline" type="submit" aria-label={`Delete ${place.name}`}>
          Delete
        </button>
      </form>
    </>
  );
}
