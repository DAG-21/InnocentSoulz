import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../../../lib/admin/auth';
import { formatCoords, formatWhen, noticeFor } from '../../../../lib/admin/format';
import { conditionLabels, needLabel, yesNoUnknown } from '../../../../lib/admin/labels';
import { photoPublicUrl } from '../../../../lib/map';
import { removeBlip } from '../../actions';

export const metadata: Metadata = { title: 'Blips' };

interface AdminBlip {
  id: string;
  lat: number;
  lng: number;
  animal_type: string;
  need: string;
  description: string | null;
  contact_phone: string | null;
  status: string;
  created_at: string;
  report_count: number;
  flagged_stale: boolean;
  attended_at: string | null;
  attended_note: string | null;
  photo_paths: string[];
  response_count: number;
  urgent: boolean;
  animal_count: number;
  condition: string[];
  landmark: string | null;
  reporter_name: string | null;
  still_there: boolean | null;
  can_stay: boolean | null;
}

const FILTERS = [
  ['active', 'All active'],
  ['stale', 'Flagged stale'],
  ['attended', 'Attended'],
] as const;

export default async function AdminBlipsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase } = await requireAdmin();
  const sp = await searchParams;
  const filter = FILTERS.find(([key]) => key === sp.filter)?.[0] ?? 'active';
  const { data, error } = await supabase.rpc('admin_list_blips', { p_filter: filter, p_limit: 200 });
  const blips = (data ?? []) as AdminBlip[];
  const notice = noticeFor(sp.notice);
  const confirming = typeof sp.confirm === 'string' ? blips.find((b) => b.id === sp.confirm) : undefined;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';

  return (
    <>
      <h1>Blips</h1>
      {notice ? (
        <p role="status" className={`notice notice-${notice.tone}`}>
          {notice.text}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="notice notice-error">
          Could not load blips.
        </p>
      ) : null}
      <nav aria-label="Filter blips">
        <ul className="admin-nav">
          {FILTERS.map(([key, label]) => (
            <li key={key}>
              <Link href={`/admin/blips?filter=${key}`} aria-current={key === filter ? 'page' : undefined}>
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {confirming ? (
        <section id="confirm" role="alertdialog" aria-labelledby="confirm-title" className="confirm-panel">
          <h2 id="confirm-title">Remove this report permanently?</h2>
          <p>
            {confirming.animal_type} ({needLabel(confirming.need)}), reported {formatWhen(confirming.created_at)}, with{' '}
            {confirming.photo_paths.length} photo(s). This deletes the report, its responses and its photo files. It cannot be
            undone.
          </p>
          <form action={removeBlip} className="row">
            <input type="hidden" name="blipId" value={confirming.id} />
            <button className="btn btn-danger" type="submit">
              Yes, remove permanently
            </button>
            <Link className="btn" href={`/admin/blips?filter=${filter}`}>
              Cancel
            </Link>
          </form>
        </section>
      ) : null}

      {blips.length === 0 ? (
        <p className="empty">No blips match this filter.</p>
      ) : (
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">Blips, newest first (up to 200)</caption>
            <thead>
              <tr>
                <th scope="col">Animal</th>
                <th scope="col">Status</th>
                <th scope="col">Reported</th>
                <th scope="col">Reports</th>
                <th scope="col">Responses</th>
                <th scope="col">Photos</th>
                <th scope="col">Reporter</th>
                <th scope="col">Location</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {blips.map((b) => (
                <tr key={b.id}>
                  <th scope="row">
                    {b.animal_type}, {needLabel(b.need)}
                    {b.urgent ? <span className="tag"> urgent</span> : null}
                    <div className="hint">
                      {b.animal_count} animal{b.animal_count === 1 ? '' : 's'}
                      {b.condition.length ? `, ${conditionLabels(b.condition).join(', ')}` : ''}
                    </div>
                    {b.landmark ? <div className="hint">Landmark: {b.landmark}</div> : null}
                    <div className="hint">Still there: {yesNoUnknown(b.still_there)}</div>
                    <div className="hint">Can stay until help comes: {yesNoUnknown(b.can_stay)}</div>
                    {b.description ? <div className="hint">{b.description}</div> : null}
                  </th>
                  <td>
                    {b.status}
                    {b.flagged_stale ? <span className="tag"> stale</span> : null}
                    {b.attended_note ? <div className="hint">{b.attended_note}</div> : null}
                  </td>
                  <td>{formatWhen(b.created_at)}</td>
                  <td>{b.report_count}</td>
                  <td>{b.response_count}</td>
                  <td>
                    <div className="thumbs">
                      {b.photo_paths.map((p) => (
                        <a key={p} href={photoPublicUrl(supabaseUrl, p)} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={photoPublicUrl(supabaseUrl, p)} alt={`Photo of the ${b.animal_type}`} loading="lazy" width={64} height={64} />
                        </a>
                      ))}
                    </div>
                  </td>
                  <td>
                    {b.reporter_name ?? ''}
                    {b.contact_phone ? <div>{b.contact_phone}</div> : null}
                  </td>
                  <td>{formatCoords(b.lat, b.lng)}</td>
                  <td>
                    <Link
                      className="btn btn-danger-outline"
                      href={`/admin/blips?filter=${filter}&confirm=${b.id}#confirm`}
                      aria-label={`Remove ${b.animal_type} report from ${formatWhen(b.created_at)}`}
                    >
                      Remove
                    </Link>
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
