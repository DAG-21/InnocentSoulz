import Link from 'next/link';
import { requireAdmin } from '../../../lib/admin/auth';
import { signOut } from '../actions';

const LINKS = [
  ['/admin', 'Overview'],
  ['/admin/blips', 'Blips'],
  ['/admin/alerts', 'Alerts'],
  ['/admin/helpers', 'Helpers'],
  ['/admin/directory', 'Directory'],
  ['/admin/analytics', 'Analytics'],
  ['/admin/settings', 'Settings'],
] as const;

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireAdmin();
  return (
    <>
      <header className="admin-bar">
        <nav aria-label="Admin">
          <ul className="admin-nav">
            {LINKS.map(([href, label]) => (
              <li key={href}>
                <Link href={href}>{label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <form action={signOut} className="admin-signout">
          <span className="hint">{user.email}</span>
          <button className="btn" type="submit">
            Sign out
          </button>
        </form>
      </header>
      {children}
    </>
  );
}
