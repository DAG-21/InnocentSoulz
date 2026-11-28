export type DeviceState = 'starting' | 'ready' | 'denied' | 'unavailable';

export interface SubmitState {
  camera: DeviceState;
  gps: DeviceState;
  hasLocation: boolean;
  hasToken: boolean;
  sending: boolean;
}

/** Single source of truth for whether a report may be sent right now (UI and submit() both use it). */
export function canSubmit(s: SubmitState): boolean {
  return s.camera === 'ready' && s.gps === 'ready' && s.hasLocation && s.hasToken && !s.sending;
}
