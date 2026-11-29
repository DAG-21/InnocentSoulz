import type { Metadata } from 'next';
import { requireAdmin } from '../../../../lib/admin/auth';
import { DEFAULT_ALERT_RADIUS_M, DEFAULT_DUPLICATE_RADIUS_M } from 'shared';
import SettingsForm from './SettingsForm';

export const metadata: Metadata = { title: 'Settings' };

export default async function AdminSettingsPage() {
  const { supabase } = await requireAdmin();
  const { data } = await supabase.from('settings').select('key, value').in('key', ['alert_radius_m', 'duplicate_radius_m']);
  const read = (key: string, fallback: number) => {
    const v = Number(data?.find((r) => r.key === key)?.value);
    return Number.isFinite(v) ? v : fallback;
  };
  return (
    <>
      <h1>Settings</h1>
      <SettingsForm
        alertRadius={read('alert_radius_m', DEFAULT_ALERT_RADIUS_M)}
        duplicateRadius={read('duplicate_radius_m', DEFAULT_DUPLICATE_RADIUS_M)}
      />
    </>
  );
}
