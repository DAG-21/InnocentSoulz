'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ANIMAL_TYPES, CONDITIONS, type AnimalType, type Condition, type NeedType } from 'shared';
import { Turnstile } from './Turnstile';
import NearestResources from './NearestResources';
import { compressToJpeg } from '../lib/image';
import { canSubmit, type DeviceState } from '../lib/guard';
import { resolveTurnstileSiteKey } from '../lib/config';
import { NETWORK_ERROR_MESSAGE, messageForStatus } from '../lib/errors';
import { LOST_REPORT_TEXT } from '../lib/tracking';
import {
  ANIMAL_LABELS,
  MAX_DESCRIPTION,
  MAX_PHOTOS,
  animalTypeValue,
  buildRequestBody,
  urgentAllowed,
  validateReport,
  type PhotoKind,
  type ReportErrors,
} from '../lib/payload';

const FUNCTIONS_URL = process.env.NEXT_PUBLIC_FUNCTIONS_URL ?? '';
const NEED_LABELS: Record<NeedType, string> = {
  injured: 'Injured',
  sick: 'Sick',
  trapped: 'Trapped',
  abandoned: 'Abandoned',
  lost: 'Lost animal',
  other: 'Other',
};
const NEED_ORDER: NeedType[] = ['injured', 'sick', 'trapped', 'abandoned', 'lost', 'other'];
const CONDITION_LABELS: Record<Condition, string> = {
  conscious: 'It is conscious',
  can_move: 'It can move',
  aggressive_or_scared: 'Aggressive or scared',
};
const TRISTATE = [
  { value: '', label: 'Not sure' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];
const toTri = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

interface Photo {
  id: number;
  kind: PhotoKind;
  blob: Blob;
  url: string;
}
interface Location {
  lat: number;
  lng: number;
  accuracy?: number;
}

/** Big tap-friendly single choice, built on a native radio so keyboard and screen readers just work. */
function Choice({
  name,
  value,
  label,
  checked,
  onChange,
}: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className={`choice${checked ? ' is-checked' : ''}`}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}

/** A numbered card that groups related fields. The number is decoration only. */
function Section({ step, title, children }: { step: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rsec" aria-label={title}>
      <div className="rsec-head" aria-hidden="true">
        <span className="rsec-step">{step}</span>
        <span className="rsec-title">{title}</span>
      </div>
      {children}
    </section>
  );
}

function Blocker({ title, children, onRetry }: { title: string; children: React.ReactNode; onRetry: () => void }) {
  return (
    <div role="alert" className="blocker">
      <h2>{title}</h2>
      {children}
      <button type="button" className="btn" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function ReportForm({
  onDirtyChange,
  onSendingChange,
}: { onDirtyChange?: (dirty: boolean) => void; onSendingChange?: (sending: boolean) => void } = {}) {
  const turnstileSiteKey = resolveTurnstileSiteKey(process.env.NEXT_PUBLIC_TURNSTILE_SITEKEY, process.env.NODE_ENV);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  // Camera
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camera, setCamera] = useState<DeviceState>('idle');
  const [cameraAttempt, setCameraAttempt] = useState(0);

  // Location
  const [location, setLocation] = useState<Location | null>(null);
  const [gps, setGps] = useState<DeviceState>('starting');
  const [gpsAttempt, setGpsAttempt] = useState(0);

  // Form
  const [photos, setPhotos] = useState<Photo[]>([]);
  const photoId = useRef(0);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [animal, setAnimal] = useState<AnimalType | ''>('');
  const [otherAnimal, setOtherAnimal] = useState('');
  const [need, setNeed] = useState<NeedType>('injured');
  const [urgent, setUrgent] = useState(false);
  const [animalCount, setAnimalCount] = useState(1);
  const [condition, setCondition] = useState<Condition[]>([]);
  const [description, setDescription] = useState('');
  const [landmark, setLandmark] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [stillThere, setStillThere] = useState('');
  const [canStay, setCanStay] = useState('');
  const [errors, setErrors] = useState<ReportErrors>({});
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Sending
  const [token, setToken] = useState<string | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);
  const [done, setDone] = useState<{ token: string; need: NeedType; lat: number; lng: number } | null>(null);

  // A draft is dirty once anything was typed, chosen away from the defaults, or photographed.
  const dirty =
    !done &&
    !existing &&
    (photos.length > 0 ||
      animal !== '' ||
      need !== 'injured' ||
      urgent ||
      animalCount !== 1 ||
      condition.length > 0 ||
      [otherAnimal, description, landmark, reporterName, contactPhone, stillThere, canStay].some((v) => v.trim() !== ''));
  const onDirtyRef = useRef(onDirtyChange);
  onDirtyRef.current = onDirtyChange;
  useEffect(() => {
    onDirtyRef.current?.(dirty);
  }, [dirty]);

  // True only while the request is in flight (`sending` stays set after a success, when nothing is pending).
  const busy = sending && !done && !existing;
  const onSendingRef = useRef(onSendingChange);
  onSendingRef.current = onSendingChange;
  useEffect(() => {
    onSendingRef.current?.(busy);
  }, [busy]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  /** After a successful send nothing needs the camera or the photos any more: turn the camera off and free them. */
  const releaseMedia = () => {
    stopCamera();
    photosRef.current.forEach((p) => URL.revokeObjectURL(p.url));
    setPhotos([]);
  };

  useEffect(() => {
    // The camera stays off until the person taps "Add photos" (or "Try again").
    if (cameraAttempt === 0) return;
    let cancelled = false;
    setCamera('starting');
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCamera('unavailable');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        // 'ready' is set by the video's onLoadedData, once frames are actually available
        if (videoRef.current) videoRef.current.srcObject = stream;
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const name = e instanceof DOMException ? e.name : '';
        setCamera(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
      });
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [cameraAttempt, stopCamera]);

  useEffect(() => {
    if (!navigator.geolocation) {
      setGps('unavailable');
      return;
    }
    setGps('starting');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
        setGps('ready');
      },
      (err) => setGps(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 10_000 },
    );
  }, [gpsAttempt]);

  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  const capture = useCallback(
    async (kind: PhotoKind) => {
      const video = videoRef.current;
      if (!video || video.videoWidth === 0) {
        setCaptureError('The camera is not ready yet. Wait a moment and try again.');
        return;
      }
      setCaptureError(null);
      try {
        const blob = await compressToJpeg(video);
        setPhotos((prev) =>
          prev.length >= MAX_PHOTOS ? prev : [...prev, { id: ++photoId.current, kind, blob, url: URL.createObjectURL(blob) }],
        );
        setErrors((e) => ({ ...e, photos: undefined }));
      } catch {
        setCaptureError('Could not take the photo. Please try again.');
      }
    },
    [],
  );

  const removePhoto = (id: number) =>
    setPhotos((prev) => {
      prev.filter((p) => p.id === id).forEach((p) => URL.revokeObjectURL(p.url));
      return prev.filter((p) => p.id !== id);
    });

  const blocked = camera === 'denied' || camera === 'unavailable' || gps === 'denied' || gps === 'unavailable';

  const submit = async () => {
    if (sendingRef.current || !location || !token) return;
    if (!canSubmit({ camera, gps, hasLocation: true, hasToken: true, sending: sendingRef.current })) return;
    const draft = {
      lat: location.lat,
      lng: location.lng,
      animalType: animalTypeValue(animal, otherAnimal),
      need,
      description,
      contactPhone,
      urgent,
      animalCount,
      condition,
      landmark,
      reporterName,
      stillThere: toTri(stillThere),
      canStay: toTri(canStay),
      photos: photos.map(({ kind, blob }) => ({ kind, blob })),
      idempotencyKey,
    };
    const found = validateReport(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    try {
      let res: Response;
      try {
        res = await fetch(`${FUNCTIONS_URL}/create-blip`, { method: 'POST', body: buildRequestBody(draft, token) });
      } catch {
        // The request never reached the server, so the Turnstile token is still unused.
        setSendError(NETWORK_ERROR_MESSAGE);
        sendingRef.current = false;
        setSending(false);
        return;
      }
      if (!res.ok) {
        setSendError(messageForStatus(res.status));
        setToken(null);
        setResetCount((c) => c + 1);
        sendingRef.current = false;
        setSending(false);
        return;
      }
      const body = (await res.json()) as { trackingToken: string; merged: boolean };
      releaseMedia();
      if (body.merged) {
        setExisting(body.trackingToken);
        return;
      }
      setDone({ token: body.trackingToken, need, lat: location.lat, lng: location.lng });
    } catch {
      setSendError(messageForStatus(500));
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (done) {
    const trackHref = `/track/${done.token}`;
    return (
      <div className="report-body" role="status" data-testid="report-success">
        <h3>Thank you, your report was sent</h3>
        {done.need === 'lost' ? (
          <p data-testid="lost-copy">{LOST_REPORT_TEXT}</p>
        ) : (
          <p>Nearby helpers are being alerted.</p>
        )}
        <p>Keep your private link to follow progress. Anyone with the link can see the report.</p>
        <a className="btn btn-primary btn-block" href={trackHref} data-testid="tracking-link">
          Open tracking page
        </a>
        <p className="hint">
          <span className="sr">Tracking link: </span>
          <code className="track-url">{trackHref}</code>
        </p>
        <NearestResources lat={done.lat} lng={done.lng} need={done.need} />
      </div>
    );
  }

  if (existing) {
    return (
      <div role="status" className="notice report-body">
        <h3>This animal has already been reported nearby</h3>
        <p>
          Someone else reported the same kind of animal at this spot, so we added your report to theirs. You can follow
          its progress on the report page. Thank you for confirming.
        </p>
        <a className="btn btn-primary" href={`/track/${existing}`}>
          View the existing report
        </a>
      </div>
    );
  }

  const urgentOk = urgentAllowed(need);
  const errorSummary = Object.values(errors).filter(Boolean);
  const toggleCondition = (c: Condition) =>
    setCondition((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));

  return (
    <>
      {(camera === 'denied' || camera === 'unavailable') && (
        <div className="report-body">
          <Blocker title="Camera is blocked" onRetry={() => setCameraAttempt((n) => n + 1)}>
            <p>
              {camera === 'denied'
                ? 'We need the camera to take photos of the animal. Allow camera access for this site in your browser settings, then tap Try again.'
                : 'We could not start the camera. Check that this page is opened over HTTPS, that no other app is using the camera, and that camera access is allowed in your browser settings, then tap Try again.'}
            </p>
          </Blocker>
        </div>
      )}
      {(gps === 'denied' || gps === 'unavailable') && (
        <div className="report-body">
          <Blocker title="Location is blocked" onRetry={() => setGpsAttempt((n) => n + 1)}>
            <p>
              {gps === 'denied'
                ? 'We need your location so helpers can find the animal. Allow location access for this site in your browser settings, then tap Try again.'
                : 'We could not get your location. Move to a spot with a better signal and make sure location is turned on in your device and browser settings, then tap Try again.'}
            </p>
          </Blocker>
        </div>
      )}

      <form
        className="report-form"
        hidden={blocked}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="report-body">
          <Section step={1} title="The situation">
          <fieldset className="field">
            <legend>What is happening?</legend>
            <div className="choices choices-3">
              {NEED_ORDER.map((n) => (
                <Choice
                  key={n}
                  name="need"
                  value={n}
                  label={NEED_LABELS[n]}
                  checked={need === n}
                  onChange={() => {
                    setNeed(n);
                    if (!urgentAllowed(n)) setUrgent(false);
                  }}
                />
              ))}
            </div>
          </fieldset>

          <fieldset className="field" aria-describedby={errors.animalType ? 'animal-err' : undefined}>
            <legend>Which animal?</legend>
            <div className="choices choices-5">
              {ANIMAL_TYPES.map((a) => (
                <Choice
                  key={a}
                  name="animal"
                  value={a}
                  label={ANIMAL_LABELS[a]}
                  checked={animal === a}
                  onChange={() => {
                    setAnimal(a);
                    setErrors((e) => ({ ...e, animalType: undefined }));
                  }}
                />
              ))}
            </div>
            {animal === 'other' && (
              <div className="field-inline">
                <label htmlFor="otherAnimal">Which animal? (optional)</label>
                <input
                  id="otherAnimal"
                  maxLength={60}
                  autoComplete="off"
                  value={otherAnimal}
                  onChange={(e) => setOtherAnimal(e.target.value)}
                />
              </div>
            )}
            {errors.animalType && (
              <p id="animal-err" className="error">
                {errors.animalType}
              </p>
            )}
          </fieldset>

          <div className={`field urgent-card${urgent && urgentOk ? ' is-on' : ''}${urgentOk ? '' : ' is-disabled'}`}>
            <label className={`switch${urgentOk ? '' : ' is-disabled'}`}>
              <input
                type="checkbox"
                role="switch"
                checked={urgent && urgentOk}
                disabled={!urgentOk}
                onChange={(e) => setUrgent(e.target.checked)}
                aria-describedby="urgent-hint"
              />
              <span className="switch-track" aria-hidden="true" />
              <span>Urgent</span>
            </label>
            <p id="urgent-hint" className="hint">
              {urgentOk ? 'Bleeding or cannot move. Helpers are alerted as urgent.' : 'Lost animals are never urgent.'}
            </p>
          </div>

          <div className="field">
            <label htmlFor="description">Describe what you see</label>
            <textarea
              id="description"
              rows={3}
              maxLength={MAX_DESCRIPTION}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          </Section>

          <Section step={2} title="Where it is">
          <div className="field">
            <label htmlFor="landmark">Nearest landmark or directions</label>
            <input
              id="landmark"
              maxLength={200}
              autoComplete="off"
              placeholder="Opposite the bus stop, behind the temple"
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
            />
          </div>

          <section
            className={`location-status${location ? ' is-found' : ''}`}
            aria-label="Your location"
            data-testid="location-status"
          >
            <svg className="pin-preview" viewBox="0 0 48 48" aria-hidden="true">
              <rect width="48" height="48" rx="8" fill="#e6ecef" />
              <path d="M0 30 Q16 22 28 32 T48 26" fill="none" stroke="#cbd2d9" strokeWidth="3" />
              <path d="M24 38s-9-9.4-9-16a9 9 0 1 1 18 0c0 6.6-9 16-9 16z" fill="#b4441f" />
              <circle cx="24" cy="22" r="3.2" fill="#fff" />
            </svg>
            <div>
              <strong>Location</strong>
              {gps === 'starting' || !location ? (
                <p className="hint">Getting your location…</p>
              ) : (
                <p className="hint">
                  Found: {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
                  {location.accuracy !== undefined && <> (about {Math.round(location.accuracy)} m)</>}. It is sent with
                  your report.
                </p>
              )}
            </div>
          </section>
          </Section>

          <section aria-labelledby="photos-h" className="rsec photo-section">
            <div className="rsec-head">
              <span className="rsec-step" aria-hidden="true">
                3
              </span>
              <h3 id="photos-h" className="rsec-title">
                Photos
              </h3>
            </div>
            <p className="hint">
              At least one of the animal and one of the surroundings (up to {MAX_PHOTOS}). Taken with your camera.
            </p>
            {camera === 'idle' && (
              <button type="button" className="btn btn-primary" onClick={() => setCameraAttempt((n) => n + 1)}>
                Add photos
              </button>
            )}
            <video
              ref={videoRef}
              className="viewfinder"
              style={camera === 'idle' ? { display: 'none' } : undefined}
              autoPlay
              playsInline
              muted
              aria-label="Camera preview"
              onLoadedData={() => setCamera((c) => (c === 'starting' ? 'ready' : c))}
            />
            <div className="row photo-actions" style={camera === 'idle' ? { display: 'none' } : undefined}>
              <button
                type="button"
                className="btn"
                disabled={camera !== 'ready' || photos.length >= MAX_PHOTOS}
                onClick={() => void capture('animal')}
              >
                Take photo of the animal
              </button>
              <button
                type="button"
                className="btn"
                disabled={camera !== 'ready' || photos.length >= MAX_PHOTOS}
                onClick={() => void capture('surroundings')}
              >
                Take photo of the surroundings
              </button>
            </div>
            {captureError && <p className="error">{captureError}</p>}
            <ul className="photos" aria-label="Photos taken">
              {photos.map((p, i) => (
                <li key={p.id} data-testid="photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={`${p.kind === 'animal' ? 'Animal' : 'Surroundings'} photo ${i + 1}`} />
                  <span>{p.kind === 'animal' ? 'Animal' : 'Surroundings'}</span>
                  <button type="button" className="link" onClick={() => removePhoto(p.id)}>
                    Remove<span className="sr"> {p.kind} photo {i + 1}</span>
                  </button>
                </li>
              ))}
            </ul>
            {errors.photos && <p className="error">{errors.photos}</p>}
          </section>

          <Section step={4} title="Contact and extras">
          <div className="field">
            <label htmlFor="contactPhone">Phone number (optional)</label>
            <input
              id="contactPhone"
              name="contactPhone"
              type="tel"
              autoComplete="tel"
              aria-describedby="phone-hint"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
            />
            <p id="phone-hint" className="hint">
              Only InnocentSoulz staff and a helper who responds can see this
            </p>
          </div>

          <details className="more">
            <summary>More details (optional)</summary>
            <div className="more-body">
              <div className="field" role="group" aria-labelledby="count-l">
                <span id="count-l" className="label">
                  Number of animals
                </span>
                <div className="stepper">
                  <button
                    type="button"
                    className="btn"
                    aria-label="Fewer animals"
                    disabled={animalCount <= 1}
                    onClick={() => setAnimalCount((n) => Math.max(1, n - 1))}
                  >
                    &minus;
                  </button>
                  <output aria-live="polite" data-testid="animal-count">
                    {animalCount}
                  </output>
                  <button
                    type="button"
                    className="btn"
                    aria-label="More animals"
                    disabled={animalCount >= 99}
                    onClick={() => setAnimalCount((n) => Math.min(99, n + 1))}
                  >
                    +
                  </button>
                </div>
              </div>

              <fieldset className="field">
                <legend>Its condition</legend>
                {CONDITIONS.map((c) => (
                  <label key={c} className="check">
                    <input type="checkbox" checked={condition.includes(c)} onChange={() => toggleCondition(c)} />
                    <span>{CONDITION_LABELS[c]}</span>
                  </label>
                ))}
              </fieldset>

              <div className="field">
                <label htmlFor="reporterName">Your name</label>
                <input
                  id="reporterName"
                  maxLength={80}
                  autoComplete="name"
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="stillThere">Is the animal still there?</label>
                <select id="stillThere" value={stillThere} onChange={(e) => setStillThere(e.target.value)}>
                  {TRISTATE.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field">
                <label htmlFor="canStay">Can it stay there until help comes?</label>
                <select id="canStay" value={canStay} onChange={(e) => setCanStay(e.target.value)}>
                  {TRISTATE.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </details>
          </Section>

          <Turnstile siteKey={turnstileSiteKey} onToken={setToken} resetCount={resetCount} />
        </div>

        <div className="report-footer">
          {errorSummary.length > 0 && (
            <p role="alert" className="error">
              {errorSummary.join(' ')}
            </p>
          )}
          {sendError && (
            <div role="alert" className="error-box">
              <p>{sendError}</p>
              <button type="button" className="btn" disabled={sending || !token} onClick={() => void submit()}>
                Try again
              </button>
            </div>
          )}
          {!token && !sending && (camera === 'ready' || camera === 'idle') && gps === 'ready' && (
            <p className="hint" data-testid="send-reason">
              Complete the check above to send.
            </p>
          )}
          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={!canSubmit({ camera, gps, hasLocation: !!location, hasToken: !!token, sending })}
          >
            {sending ? 'Sending…' : 'Send report'}
          </button>
        </div>
      </form>
    </>
  );
}
