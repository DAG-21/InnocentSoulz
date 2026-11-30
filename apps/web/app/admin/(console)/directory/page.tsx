import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../../../lib/admin/auth';
import { formatCoords, noticeFor } from '../../../../lib/admin/format';
import { isApproximate, PLACE_TYPES, PLACE_TYPE_LABELS, placeTypeLabel } from '../../../../lib/admin/places';
import { deleteResource } from '../../actions';
import ImportForm from './ImportForm';

export const metadata: Metadata = { title: 'Directory' };

interface ResourceRow {
  id: string;
  type: string;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
}

export default async function AdminDirectoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase } = await requireAdmin();
  const params = await searchParams;
  const notice = noticeFor(params.notice);
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 100);
  const kind = typeof params.type === 'string' && (PLACE_TYPES as readonly string[]).includes(params.type) ? params.type : '';
  const { data, error } = await supabase.rpc('admin_list_resources', { p_limit: 1000 });
  const all = (data ?? []) as ResourceRow[];
  const needle = q.toLowerCase();
  const resources = all.filter(
    (r) =>
      (kind === '' || r.type === kind) &&
      (needle === '' || `${r.name} ${r.address ?? ''}`.toLowerCase().includes(needle)),
  );
  const approximateCount = all.filter((r) => isApproximate(r.address)).length;
  return (
    <>
      <h1>Directory</h1>
      {notice ? (
        <p role="status" className={`notice notice-${notice.tone}`}>
          {notice.text}
        </p>
      ) : null}
      <h2>Import from CSV</h2>
      <ImportForm />

      <h2>Existing resources</h2>
      <p className="row">
        <Link className="btn btn-primary" href="/admin/directory/new">
          Add a place
        </Link>
      </p>
      {approximateCount > 0 ? (
        <p className="hint">
          {approximateCount} {approximateCount === 1 ? 'place has' : 'places have'} an approximate pin. Open one and move
          the pin to fix it.
        </p>
      ) : null}
      <form method="get" className="row" role="search" aria-label="Filter places">
        <label className="sr-only" htmlFor="dir-q">
          Search name or address
        </label>
        <input id="dir-q" name="q" type="search" defaultValue={q} placeholder="Search name or address" />
        <label className="sr-only" htmlFor="dir-type">
          Kind of place
        </label>
        <select id="dir-type" name="type" defaultValue={kind}>
          <option value="">All kinds</option>
          {PLACE_TYPES.map((t) => (
            <option key={t} value={t}>
              {PLACE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        <button className="btn" type="submit">
          Filter
        </button>
      </form>
      {error ? (
        <p role="alert" className="notice notice-error">
          Could not load resources.
        </p>
      ) : null}
      {resources.length === 0 ? (
        <p className="empty">
          {all.length === 0 ? 'The directory is empty. Import a CSV above or add a place.' : 'No places match this filter.'}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">Directory resources (by name)</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Phone</th>
                <th scope="col">Address</th>
                <th scope="col">Location</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {resources.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  <td>{placeTypeLabel(r.type)}</td>
                  <td>{r.phone ?? ''}</td>
                  <td>{r.address ?? ''}</td>
                  <td>
                    {formatCoords(r.lat, r.lng)}
                    {isApproximate(r.address) ? <span className="badge"> approximate</span> : null}
                  </td>
                  <td>
                    <Link className="btn" href={`/admin/directory/${r.id}`} aria-label={`Edit ${r.name}`}>
                      Edit
                    </Link>
                    <form action={deleteResource}>
                      <input type="hidden" name="resourceId" value={r.id} />
                      <button className="btn btn-danger-outline" type="submit" aria-label={`Delete ${r.name}`}>
                        Delete
                      </button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
