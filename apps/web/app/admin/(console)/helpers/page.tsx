import type { Metadata } from 'next';
import { requireAdmin } from '../../../../lib/admin/auth';
import { formatCoords, formatWhen } from '../../../../lib/admin/format';

export const metadata: Metadata = { title: 'Helpers' };

interface HelperRow {
  id: string;
  type: string;
  name: string;
  phone: string;
  services: string[];
  created_at: string;
  lat: number | null;
  lng: number | null;
}

export default async function AdminHelpersPage() {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.rpc('admin_list_helpers', { p_limit: 500 });
  const helpers = (data ?? []) as HelperRow[];
  return (
    <>
      <h1>Helpers</h1>
      <p className="hint">Read-only list of everyone who signed up in the helper app (newest first, up to 500).</p>
      {error ? (
        <p role="alert" className="notice notice-error">
          Could not load helpers.
        </p>
      ) : null}
      {helpers.length === 0 ? (
        <p className="empty">No helpers have signed up yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">Helpers</caption>
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Type</th>
                <th scope="col">Phone</th>
                <th scope="col">Services</th>
                <th scope="col">Signed up</th>
                <th scope="col">Base area (lat, lng)</th>
              </tr>
            </thead>
            <tbody>
              {helpers.map((h) => (
                <tr key={h.id}>
                  <th scope="row">{h.name}</th>
                  <td>{h.type}</td>
                  <td>{h.phone}</td>
                  <td>{h.services.join(', ')}</td>
                  <td>{formatWhen(h.created_at)}</td>
                  <td>{formatCoords(h.lat, h.lng)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
