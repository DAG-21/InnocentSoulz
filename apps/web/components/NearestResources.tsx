'use client';

import { useEffect, useState } from 'react';
import { directionsUrl, formatDistanceKm, telUrl } from '../lib/map';
import { getSupabase } from '../lib/supabase';
import { noResourcesText, type HelpersReached } from '../lib/tracking';

interface Resource {
  id: string;
  type: string;
  name: string;
  phone: string | null;
  address: string | null;
  lat: number;
  lng: number;
  distance_m: number;
}

type State = { kind: 'loading' } | { kind: 'error' } | { kind: 'done'; items: Resource[] };

const TYPE_LABELS: Record<string, string> = {
  clinic: 'Clinic',
  ngo: 'NGO',
  ambulance: 'Ambulance',
  doctor: 'Doctor',
  volunteer: 'Volunteer',
};

export default function NearestResources({
  lat,
  lng,
  helpersReached,
  need,
}: {
  lat: number;
  lng: number;
  helpersReached?: HelpersReached;
  need?: string;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void (async () => {
      const { data, error } = await getSupabase().rpc('nearest_resources', { p_lat: lat, p_lng: lng, p_max: 5 });
      if (cancelled) return;
      setState(error ? { kind: 'error' } : { kind: 'done', items: (data ?? []) as Resource[] });
    })();
    return () => {
      cancelled = true;
    };
  }, [lat, lng]);

  return (
    <section aria-labelledby="nearest-heading" data-testid="nearest-resources">
      <h2 id="nearest-heading">Nearest help</h2>
      <div aria-live="polite">
        {state.kind === 'loading' && <p className="hint">Looking for clinics, NGOs and ambulances near the animal…</p>}
        {state.kind === 'error' && <p role="alert">We could not load nearby help right now. Please try again later.</p>}
        {state.kind === 'done' && state.items.length === 0 && (
          <p>{noResourcesText(helpersReached, need)}</p>
        )}
      </div>
      {state.kind === 'done' && state.items.length > 0 && (
        <ul className="resources">
          {state.items.map((r) => (
            <li key={r.id}>
              <strong>{r.name}</strong>
              <span className="hint">
                {' '}
                {TYPE_LABELS[r.type] ?? r.type} · {formatDistanceKm(r.distance_m)} away
              </span>
              {r.address && <div className="hint">{r.address}</div>}
              <div className="row">
                {r.phone && (
                  <a className="btn" href={telUrl(r.phone)}>
                    Call {r.name}
                  </a>
                )}
                <a className="btn" href={directionsUrl(r.lat, r.lng)} target="_blank" rel="noopener noreferrer">
                  Directions to {r.name}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
