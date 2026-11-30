'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { NEED_TYPES, type NeedType } from 'shared';
import { Turnstile } from './Turnstile';
import { compressToJpeg } from '../lib/image';
import { canSubmit, type DeviceState } from '../lib/guard';
import { resolveTurnstileSiteKey } from '../lib/config';
import { NETWORK_ERROR_MESSAGE, messageForStatus } from '../lib/errors';
import {
  MAX_DESCRIPTION,
  MAX_PHOTOS,
  buildRequestBody,
  validateReport,
  type PhotoKind,
  type ReportErrors,
} from '../lib/payload';

const FUNCTIONS_URL = process.env.NEXT_PUBLIC_FUNCTIONS_URL ?? '';
const ANIMAL_SUGGESTIONS = ['Dog', 'Cat', 'Cow', 'Bird', 'Monkey', 'Goat', 'Horse', 'Donkey', 'Pig', 'Squirrel'];
const NEED_LABELS: Record<NeedType, string> = {
  injured: 'Injured',
  sick: 'Sick',
  trapped: 'Trapped',
  abandoned: 'Abandoned',
  lost: 'Lost animal',
  other: 'Something else',
};

interface Photo {
  id: number;
  kind: PhotoKind;
  blob: Blob;
  url: string;
}
interface Location {
  lat: number;
  lng: number;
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

export function ReportForm() {
  const turnstileSiteKey = resolveTurnstileSiteKey(process.env.NEXT_PUBLIC_TURNSTILE_SITEKEY, process.env.NODE_ENV);
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  // Camera
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camera, setCamera] = useState<DeviceState>('starting');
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
  const [animalType, setAnimalType] = useState('');
  const [need, setNeed] = useState<NeedType>('injured');
  const [description, setDescription] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [errors, setErrors] = useState<ReportErrors>({});
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Sending
  const [token, setToken] = useState<string | null>(null);
  const [resetCount, setResetCount] = useState(0);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);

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
        setLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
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
      ...location,
      animalType,
      need,
      description,
      contactPhone,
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
      router.push(`/track/${body.trackingToken}`);
    } catch {
      setSendError(messageForStatus(500));
      sendingRef.current = false;
      setSending(false);
    }
  };

  if (existing) {
    return (
      <div role="status" className="notice">
        <h2>This animal has already been reported nearby</h2>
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

  return (
    <>
      {(camera === 'denied' || camera === 'unavailable') && (
        <Blocker title="Camera is blocked" onRetry={() => setCameraAttempt((n) => n + 1)}>
          <p>
            {camera === 'denied'
              ? 'We need the camera to take photos of the animal. Allow camera access for this site in your browser settings, then tap Try again.'
              : 'We could not start the camera. Check that this page is opened over HTTPS, that no other app is using the camera, and that camera access is allowed in your browser settings, then tap Try again.'}
          </p>
        </Blocker>
      )}
      {(gps === 'denied' || gps === 'unavailable') && (
        <Blocker title="Location is blocked" onRetry={() => setGpsAttempt((n) => n + 1)}>
          <p>
            {gps === 'denied'
              ? 'We need your location so helpers can find the animal. Allow location access for this site in your browser settings, then tap Try again.'
              : 'We could not get your location. Move to a spot with a better signal and make sure location is turned on in your device and browser settings, then tap Try again.'}
          </p>
        </Blocker>
      )}

      <form
        hidden={blocked}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <section aria-labelledby="photos-h">
          <h2 id="photos-h">Photos</h2>
          <p className="hint">
            Take at least one photo of the animal and one of the surroundings (up to {MAX_PHOTOS}). Photos come
            straight from your camera.
          </p>
          <video
            ref={videoRef}
            className="viewfinder"
            autoPlay
            playsInline
            muted
            aria-label="Camera preview"
            onLoadedData={() => setCamera((c) => (c === 'starting' ? 'ready' : c))}
          />
          <div className="row">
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
          {errors.photos && (
            <p className="error" role="alert">
              {errors.photos}
            </p>
          )}
        </section>

        <section aria-labelledby="details-h">
          <h2 id="details-h">Details</h2>
          <div className="field">
            <label htmlFor="animalType">Animal type</label>
            <input
              id="animalType"
              name="animalType"
              list="animal-suggestions"
              autoComplete="off"
              required
              aria-invalid={!!errors.animalType}
              aria-describedby={errors.animalType ? 'animalType-err' : undefined}
              value={animalType}
              onChange={(e) => setAnimalType(e.target.value)}
            />
            <datalist id="animal-suggestions">
              {ANIMAL_SUGGESTIONS.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
            {errors.animalType && (
              <p id="animalType-err" className="error" role="alert">
                {errors.animalType}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="need">What does it need?</label>
            <select id="need" value={need} onChange={(e) => setNeed(e.target.value as NeedType)}>
              {NEED_TYPES.map((n) => (
                <option key={n} value={n}>
                  {NEED_LABELS[n]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="description">Description</label>
            <textarea
              id="description"
              rows={4}
              maxLength={MAX_DESCRIPTION}
              aria-describedby="description-count"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <p id="description-count" className="hint">
              {description.length}/{MAX_DESCRIPTION}
            </p>
          </div>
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
              Never shown publicly. Only seen by InnocentSoulz staff, so they can follow up on your report.
            </p>
          </div>
        </section>

        <p className="hint">
          {gps === 'starting' ? 'Getting your location…' : 'Location found. It will be sent with your report.'}
        </p>
        <Turnstile siteKey={turnstileSiteKey} onToken={setToken} resetCount={resetCount} />

        {sendError && (
          <div role="alert" className="error-box">
            <p>{sendError}</p>
            <button type="button" className="btn" disabled={sending || !token} onClick={() => void submit()}>
              Try again
            </button>
          </div>
        )}
        {!blocked && (
          <button type="submit" className="btn btn-primary btn-block" disabled={!canSubmit({ camera, gps, hasLocation: !!location, hasToken: !!token, sending })}>
            {sending ? 'Sending…' : 'Send report'}
          </button>
        )}
      </form>
    </>
  );
}
