import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../../../lib/admin/auth';
import { formatWhen, noticeFor } from '../../../../lib/admin/format';
import { resolveAlert } from '../../actions';

export const metadata: Metadata = { title: 'Alerts' };

interface AlertRow {
  id: string;
  blip_id: string | null;
  kind: string;
  created_at: string;
  blips: { animal_type: string; need: string; status: string } | null;
}

const KIND_LABELS: Record<string, string> = {
  no_helper_in_range: 'No helper in range',
  no_helper_reached: 'Helpers matched but none reached',
};

export default async function AdminAlertsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase } = await requireAdmin();
  const notice = noticeFor((await searchParams).notice);
  const { data, error } = await supabase
    .from('admin_alerts')
    .select('id, blip_id, kind, created_at, blips(animal_type, need, status)')
    .eq('resolved', false)
    .order('created_at', { ascending: true })
    .limit(200);
  const alerts = (data ?? []) as unknown as AlertRow[];
  return (
    <>
      <h1>Alerts</h1>
      {notice ? (
        <p role="status" className={`notice notice-${notice.tone}`}>
          {notice.text}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="notice notice-error">
          Could not load alerts.
        </p>
      ) : null}
      {alerts.length === 0 ? (
        <p className="empty">No unresolved alerts.</p>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">Unresolved admin alerts, oldest first</caption>
            <thead>
              <tr>
                <th scope="col">Alert</th>
                <th scope="col">Blip</th>
                <th scope="col">Raised</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{KIND_LABELS[a.kind] ?? a.kind}</th>
                  <td>
                    {a.blips ? (
                      <Link href="/admin/blips?filter=all">
                        {a.blips.animal_type}, {a.blips.need} ({a.blips.status})
                      </Link>
                    ) : (
                      'None'
                    )}
                  </td>
                  <td>{formatWhen(a.created_at)}</td>
                  <td>
                    <form action={resolveAlert}>
                      <input type="hidden" name="alertId" value={a.id} />
                      <button className="btn" type="submit" aria-label={`Resolve alert ${KIND_LABELS[a.kind] ?? a.kind} raised ${formatWhen(a.created_at)}`}>
                        Resolve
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
