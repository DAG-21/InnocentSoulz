'use client';

import dynamic from 'next/dynamic';
import { useActionState, useMemo, useState } from 'react';
import { formatCoordsInput, isApproximate, parseCoords, PLACE_TYPES, PLACE_TYPE_LABELS } from '../../../../lib/admin/places';
import { savePlace, type PlaceState } from '../../actions';

const PinPicker = dynamic(() => import('./PinPicker'), {
  ssr: false,
  loading: () => <p className="hint">Loading map…</p>,
});

export interface PlaceFormValues {
  id?: string;
  type: string;
  name: string;
  phone: string;
  address: string;
  lat: number | null;
  lng: number | null;
}

export default function PlaceForm({ initial }: { initial: PlaceFormValues }) {
  const [state, action, pending] = useActionState<PlaceState, FormData>(savePlace, {});
  const [type, setType] = useState(initial.type);
  const [name, setName] = useState(initial.name);
  const [phone, setPhone] = useState(initial.phone);
  const [address, setAddress] = useState(initial.address);
  const [coords, setCoords] = useState(
    initial.lat != null && initial.lng != null ? formatCoordsInput(initial.lat, initial.lng) : '',
  );
  const pin = useMemo(() => parseCoords(coords), [coords]);
  const errors = state.errors ?? {};
  const approximate = isApproximate(initial.address);

  return (
    <form action={action} noValidate>
      {initial.id ? <input type="hidden" name="placeId" value={initial.id} /> : null}
      {state.message ? (
        <p role="alert" className="notice notice-error">
          {state.message}
        </p>
      ) : null}

      <div className="field">
        <label htmlFor="place-name">Name</label>
        <input
          id="place-name"
          name="name"
          value={name}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
          aria-describedby={errors.name ? 'place-name-err' : undefined}
        />
        {errors.name ? (
          <p id="place-name-err" className="error">
            {errors.name}
          </p>
        ) : null}
      </div>

      <div className="field">
        <label htmlFor="place-type">Kind of place</label>
        <select id="place-type" name="type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Choose…</option>
          {PLACE_TYPES.map((t) => (
            <option key={t} value={t}>
              {PLACE_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
        {errors.type ? <p className="error">{errors.type}</p> : null}
      </div>

      <div className="field">
        <label htmlFor="place-phone">Phone (optional)</label>
        <input
          id="place-phone"
          name="phone"
          type="tel"
          value={phone}
          maxLength={30}
          onChange={(e) => setPhone(e.target.value)}
        />
        {errors.phone ? <p className="error">{errors.phone}</p> : null}
      </div>

      <div className="field">
        <label htmlFor="place-address">Address (optional)</label>
        <input
          id="place-address"
          name="address"
          value={address}
          maxLength={500}
          onChange={(e) => setAddress(e.target.value)}
        />
        {approximate ? (
          <p className="hint">
            This pin was only matched to a neighbourhood. Moving the pin removes the &ldquo;approximate&rdquo; note.
          </p>
        ) : null}
        {errors.address ? <p className="error">{errors.address}</p> : null}
      </div>

      <div className="field">
        <label htmlFor="place-coords">Coordinates</label>
        <input
          id="place-coords"
          name="coords"
          inputMode="decimal"
          autoComplete="off"
          placeholder="19.0760, 72.8777"
          value={coords}
          onChange={(e) => setCoords(e.target.value)}
          aria-describedby="place-coords-hint"
        />
        <p id="place-coords-hint" className="hint">
          Click the map or drag the pin, or paste the location from Google Maps (right-click a spot and tap the numbers
          to copy them).
        </p>
        {errors.coords ? <p className="error">{errors.coords}</p> : null}
        <PinPicker value={pin} onChange={(p) => setCoords(formatCoordsInput(p.lat, p.lng))} />
      </div>

      <button className="btn btn-primary" type="submit" disabled={pending}>
        {pending ? 'Saving…' : initial.id ? 'Save changes' : 'Add place'}
      </button>
    </form>
  );
}
