import type { Metadata } from 'next';
import Link from 'next/link';
import { requireAdmin } from '../../../lib/admin/auth';

export const metadata: Metadata = { title: 'Overview' };

export default async function AdminOverviewPage() {
  const { supabase } = await requireAdmin();
  const count = async (table: string, filter?: (q: any) => any) => {
    const q = supabase.from(table).select('id', { count: 'exact', head: true });
    const { count: n } = await (filter ? filter(q) : q);
    return n ?? 0;
  };
  const [open, responding, stale, alerts, helpers, resources] = await Promise.all([
    count('blips', (q) => q.eq('status', 'open')),
    count('blips', (q) => q.eq('status', 'responding')),
    count('blips', (q) => q.eq('flagged_stale', true).neq('status', 'attended')),
    count('admin_alerts', (q) => q.eq('resolved', false)),
    count('helpers'),
    count('resources'),
  ]);
  const cards = [
    ['Open blips', open, '/admin/blips?filter=active'],
    ['Responding', responding, '/admin/blips?filter=active'],
    ['Flagged stale', stale, '/admin/blips?filter=stale'],
    ['Unresolved alerts', alerts, '/admin/alerts'],
    ['Helpers', helpers, '/admin/helpers'],
    ['Directory resources', resources, '/admin/directory'],
    ['Analytics (medians, rates)', '→', '/admin/analytics'],
  ] as const;
  return (
    <>
      <h1>Admin overview</h1>
      <ul className="stat-grid">
        {cards.map(([label, n, href]) => (
          <li key={label} className="stat">
            <Link href={href}>
              <span className="stat-n">{n}</span>
              <span className="stat-label">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
