import type { Metadata } from 'next';
import Link from 'next/link';
import { WINDOWS, formatMinutes, formatRate, parseWindow } from '../../../../lib/admin/analytics';
import { requireAdmin } from '../../../../lib/admin/auth';
import { BarChart } from './BarChart';

export const metadata: Metadata = { title: 'Analytics' };

interface DayRow {
  day: string;
  blips: number;
}
interface ResponseRow {
  blips: number;
  responded: number;
  attended: number;
  attended_timed: number;
  median_first_response_minutes: number | null;
  median_attended_minutes: number | null;
}
interface RateRow {
  total: number;
  attended: number;
  rate: number;
}
interface HelperAreaRow {
  type: string;
  area_lat: number | null;
  area_lng: number | null;
  helpers: number;
}

const sum = (rows: DayRow[]) => rows.reduce((s, r) => s + r.blips, 0);
const area = (lat: number | null, lng: number | null) =>
  lat == null || lng == null ? 'No base location' : `${lat.toFixed(1)}, ${lng.toFixed(1)}`;

function DayChart({ title, rows, yLabel }: { title: string; rows: DayRow[]; yLabel: string }) {
  const nonZero = rows.filter((r) => r.blips > 0);
  return (
    <>
      <BarChart title={title} points={rows.map((r) => ({ label: r.day, value: r.blips }))} yLabel={yLabel} xLabel="Day (UTC)" />
      <details>
        <summary>Show as a table</summary>
        <div className="table-wrap">
          <table className="admin-table">
            <caption className="sr-only">{title} (days with none are omitted)</caption>
            <thead>
              <tr>
                <th scope="col">Day (UTC)</th>
                <th scope="col">{yLabel}</th>
              </tr>
            </thead>
            <tbody>
              {nonZero.map((r) => (
                <tr key={r.day}>
                  <th scope="row">{r.day}</th>
                  <td>{r.blips}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

const failed = (r: { error: unknown }) =>
  r.error ? (
    <p role="alert" className="notice notice-error">
      Could not load this section.
    </p>
  ) : null;

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase } = await requireAdmin();
  const days = parseWindow((await searchParams).window);
  const [perDay, response, rate, noHelper, helpers] = await Promise.all([
    supabase.rpc('analytics_blips_per_day', { p_days: days }),
    supabase.rpc('analytics_response_time', { p_days: days }),
    supabase.rpc('analytics_attended_rate', { p_days: days }),
    supabase.rpc('analytics_no_helper_blips', { p_days: days }),
    supabase.rpc('analytics_helpers_by_type_area'),
  ]);

  const perDayRows = (perDay.data ?? []) as DayRow[];
  const resp = ((response.data ?? []) as ResponseRow[])[0];
  const rateRow = ((rate.data ?? []) as RateRow[])[0];
  const noHelperRows = (noHelper.data ?? []) as DayRow[];
  const helperRows = (helpers.data ?? []) as HelperAreaRow[];
  const noHelperTotal = sum(noHelperRows);

  return (
    <>
      <h1>Analytics</h1>
      <p className="hint">
        Days are UTC. Window: the last {days} days, including today. Areas are 0.1 degree grid cells (about 11 km); no exact
        locations or contact details are shown.
      </p>
      <nav aria-label="Window" className="window-picker">
        <ul className="admin-nav">
          {WINDOWS.map((w) => (
            <li key={w}>
              <Link href={`/admin/analytics?window=${w}`} aria-current={w === days ? 'page' : undefined}>
                {w} days
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <section aria-labelledby="a-per-day">
        <h2 id="a-per-day">Blips per day</h2>
        {failed(perDay)}
        {perDay.error ? null : sum(perDayRows) === 0 ? (
          <p className="empty">No blips were reported in the last {days} days.</p>
        ) : (
          <>
            <p className="hint">
              {sum(perDayRows)} blips in the last {days} days.
            </p>
            <DayChart title="Blips per day" rows={perDayRows} yLabel="Blips" />
          </>
        )}
      </section>

      <section aria-labelledby="a-response">
        <h2 id="a-response">Response time (medians)</h2>
        {failed(response)}
        <p className="hint">
          Blips created in the window. Attended means status attended; the attended median only uses attended blips with a
          recorded attended time, and negative durations (data errors) are left out.
        </p>
        {response.error ? null : !resp || resp.blips === 0 ? (
          <p className="empty">No blips in the last {days} days, so there is no response time yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="admin-table">
              <caption className="sr-only">Median time from a blip being created</caption>
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  <th scope="col">Median</th>
                  <th scope="col">Blips counted</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Creation to first response</th>
                  <td>{formatMinutes(resp.median_first_response_minutes)}</td>
                  <td>{resp.responded}</td>
                </tr>
                <tr>
                  <th scope="row">Creation to attended</th>
                  <td>{formatMinutes(resp.median_attended_minutes)}</td>
                  <td>{resp.attended_timed}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="a-rate">
        <h2 id="a-rate">Attended rate</h2>
        {failed(rate)}
        {rate.error ? null : !rateRow || rateRow.total === 0 ? (
          <p className="empty">No blips in the last {days} days, so there is no attended rate yet.</p>
        ) : (
          <>
            <p>
              <strong className="stat-n">{formatRate(rateRow.rate)}</strong> {rateRow.attended} of {rateRow.total} blips attended
            </p>
            <div
              className="meter"
              role="meter"
              aria-label="Attended rate"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(rateRow.rate * 100)}
            >
              <div className="meter-fill" style={{ width: `${Math.round(rateRow.rate * 100)}%` }} />
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="a-nohelper">
        <h2 id="a-nohelper">Blips with no helper in range</h2>
        {failed(noHelper)}
        {noHelper.error ? null : noHelperTotal === 0 ? (
          <p className="empty">No blip raised a no-helper alert in the last {days} days.</p>
        ) : (
          <>
            <p className="hint">
              {noHelperTotal} blips raised a no-helper alert in the last {days} days.
            </p>
            <DayChart title="Blips with no helper in range per day" rows={noHelperRows} yLabel="Blips" />
          </>
        )}
      </section>

      <section aria-labelledby="a-helpers">
        <h2 id="a-helpers">Helpers by type and area</h2>
        {failed(helpers)}
        {helpers.error ? null : helperRows.length === 0 ? (
          <p className="empty">No helpers have signed up yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="admin-table">
              <caption className="sr-only">Helpers by type and coarse area (all time)</caption>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Area (lat, lng, 0.1 degree cell)</th>
                  <th scope="col">Helpers</th>
                </tr>
              </thead>
              <tbody>
                {helperRows.map((r) => (
                  <tr key={`${r.type}|${r.area_lat}|${r.area_lng}`}>
                    <th scope="row">{r.type}</th>
                    <td>{area(r.area_lat, r.area_lng)}</td>
                    <td>{r.helpers}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
