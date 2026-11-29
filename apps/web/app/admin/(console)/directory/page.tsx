import type { Metadata } from 'next';
import { requireAdmin } from '../../../../lib/admin/auth';
import { formatCoords, noticeFor } from '../../../../lib/admin/format';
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
  const notice = noticeFor((await searchParams).notice);
  const { data, error } = await supabase.rpc('admin_list_resources', { p_limit: 500 });
  const resources = (data ?? []) as ResourceRow[];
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
      {error ? (
        <p role="alert" className="notice notice-error">
          Could not load resources.
        </p>
      ) : null}
      {resources.length === 0 ? (
        <p className="empty">The directory is empty. Import a CSV above.</p>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">Directory resources (first 500, by name)</caption>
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
                  <td>{r.type}</td>
                  <td>{r.phone ?? ''}</td>
                  <td>{r.address ?? ''}</td>
                  <td>{formatCoords(r.lat, r.lng)}</td>
                  <td>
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
