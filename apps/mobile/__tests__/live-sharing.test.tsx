import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { AppState, Linking } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { fake } from './fakeClient';
import { isLiveSharing, startLiveSharing, stopLiveSharing, STOP_WAIT_FOR_INFLIGHT_MS } from '../lib/location';
import { signOutWithPushCleanup, resetPushState } from '../lib/push';

jest.mock('../lib/supabase', () => ({ supabase: require('./fakeClient').fake.client }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const L = Location as jest.Mocked<typeof Location>;
const N = Notifications as jest.Mocked<typeof Notifications>;
const BLIP = '11111111-1111-4111-8111-111111111111';
const LOST = '22222222-2222-4222-8222-222222222222';

let appStateHandler: ((s: string) => void) | undefined;
let removeSpy: jest.Mock;
let rpcSpy: jest.SpyInstance | undefined;

const shareCalls = () => fake.state.rpcCalls.filter((c) => c.name === 'share_live_location');

beforeEach(async () => {
  await stopLiveSharing(fake.client);
  jest.clearAllMocks();
  fake.reset();
  resetPushState();
  fake.seedHelper();
  L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
  L.hasServicesEnabledAsync.mockResolvedValue(true);
  L.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 1.5, longitude: 2.5 } } as any);
  N.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
  N.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[abc]', type: 'expo' } as any);
  N.getLastNotificationResponse.mockReturnValue(null);
  appStateHandler = undefined;
  removeSpy = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: (s: string) => void) => {
    appStateHandler = h;
    return { remove: removeSpy };
  }) as any);
  (AppState as any).currentState = 'active';
});

afterEach(async () => {
  rpcSpy?.mockRestore();
  rpcSpy = undefined;
  jest.useRealTimers();
  await stopLiveSharing(fake.client);
});

describe('live sharing library', () => {
  it('sends the position immediately and reports ok', async () => {
    expect(await startLiveSharing(fake.client)).toEqual({ ok: true });
    expect(fake.state.live.get('user-seed')).toEqual({ lat: 1.5, lng: 2.5 });
    expect(isLiveSharing()).toBe(true);
  });

  it('a denied permission sends nothing and stays off', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    expect(await startLiveSharing(fake.client)).toEqual({ ok: false, reason: 'permission_denied' });
    expect(shareCalls()).toHaveLength(0);
    expect(isLiveSharing()).toBe(false);
  });

  it('a non-helper account is refused', async () => {
    fake.state.rpcErrors.share_live_location = 'only helpers can share a live location';
    expect(await startLiveSharing(fake.client)).toEqual({ ok: false, reason: 'not_helper' });
    expect(isLiveSharing()).toBe(false);
  });

  it('a timer tick every 60 s sends a fresh position', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    expect(shareCalls()).toHaveLength(1);
    L.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 3, longitude: 4 } } as any);
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(shareCalls()).toHaveLength(2);
    expect(fake.state.live.get('user-seed')).toEqual({ lat: 3, lng: 4 });
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(shareCalls()).toHaveLength(3);
  });

  it('backgrounding pauses ticks; foregrounding resumes only if still enabled', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    await act(async () => appStateHandler!('background'));
    await act(() => jest.advanceTimersByTimeAsync(180_000));
    expect(shareCalls()).toHaveLength(1);

    await act(async () => appStateHandler!('active'));
    await act(() => jest.advanceTimersByTimeAsync(0));
    expect(shareCalls()).toHaveLength(2); // immediate send on resume
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    expect(shareCalls()).toHaveLength(3);

    await stopLiveSharing(fake.client);
    expect(removeSpy).toHaveBeenCalled();
    await act(async () => appStateHandler?.('active'));
    await act(() => jest.advanceTimersByTimeAsync(120_000));
    expect(shareCalls()).toHaveLength(3); // stopped: nothing resumes
  });

  it('a position that resolves after stop is not published', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    let resolvePos!: (v: any) => void;
    L.getCurrentPositionAsync.mockReturnValue(new Promise((r) => (resolvePos = r)));
    await act(() => jest.advanceTimersByTimeAsync(60_000)); // tick now waiting on the position
    await stopLiveSharing(fake.client);
    await act(async () => resolvePos({ coords: { latitude: 9, longitude: 9 } }));
    expect(shareCalls()).toHaveLength(1);
    expect(fake.state.live.has('user-seed')).toBe(false);
  });

  it('stopping during the first send leaves no timer, nothing published, and reports cancelled', async () => {
    jest.useFakeTimers();
    let resolvePos!: (v: any) => void;
    L.getCurrentPositionAsync.mockReturnValue(new Promise((r) => (resolvePos = r)));
    const started = startLiveSharing(fake.client);
    await act(() => jest.advanceTimersByTimeAsync(0));
    await stopLiveSharing(fake.client);
    await act(async () => resolvePos({ coords: { latitude: 9, longitude: 9 } }));
    expect(await started).toEqual({ ok: false, reason: 'cancelled' });
    expect(isLiveSharing()).toBe(false);
    await act(() => jest.advanceTimersByTimeAsync(180_000)); // no timer was installed
    expect(shareCalls()).toHaveLength(0);
    expect(fake.state.live.has('user-seed')).toBe(false);
  });

  /** Holds share_live_location RPCs until released; everything else passes straight through. */
  const holdShares = () => {
    const orig = fake.client.rpc.bind(fake.client);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    rpcSpy = jest.spyOn(fake.client, 'rpc').mockImplementation(((name: string, args: any) =>
      name === 'share_live_location' ? gate.then(() => orig(name, args)) : orig(name, args)) as any);
    return release;
  };
  const rpcNames = () => fake.state.rpcCalls.map((c) => c.name);

  it('stop waits for a publish already in flight, so it cannot land after the delete', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    const release = holdShares();
    await act(() => jest.advanceTimersByTimeAsync(60_000)); // tick: position read, publish now on the wire
    const stopping = stopLiveSharing(fake.client);
    await act(() => jest.advanceTimersByTimeAsync(500));
    expect(rpcNames()).not.toContain('stop_sharing_location'); // still waiting for the publish
    await act(async () => release());
    await act(async () => {
      await stopping;
    });
    const names = rpcNames();
    expect(names.lastIndexOf('share_live_location')).toBeLessThan(names.indexOf('stop_sharing_location'));
    expect(fake.state.live.has('user-seed')).toBe(false);
  });

  it('stop gives up waiting for a stuck publish after a short cap and still stops', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    holdShares(); // never released
    await act(() => jest.advanceTimersByTimeAsync(60_000));
    const stopping = stopLiveSharing(fake.client);
    await act(() => jest.advanceTimersByTimeAsync(STOP_WAIT_FOR_INFLIGHT_MS + 100));
    await act(async () => {
      await stopping;
    });
    expect(rpcNames()).toContain('stop_sharing_location');
  });

  it('an unannounced SIGNED_OUT halts local sharing', async () => {
    jest.useFakeTimers();
    await renderRouter('./app', { initialUrl: '/profile' });
    await screen.findByDisplayValue('Paws Clinic');
    await startLiveSharing(fake.client);
    await act(async () => {
      fake.state.session = null;
      fake.state.listeners.forEach((l) => l('SIGNED_OUT', null));
    });
    expect(isLiveSharing()).toBe(false);
    await act(() => jest.advanceTimersByTimeAsync(120_000));
    expect(shareCalls()).toHaveLength(1);
  });

  it('stopLiveSharing clears the timer and removes the row', async () => {
    jest.useFakeTimers();
    await startLiveSharing(fake.client);
    await stopLiveSharing(fake.client);
    expect(fake.state.live.has('user-seed')).toBe(false);
    expect(isLiveSharing()).toBe(false);
    await act(() => jest.advanceTimersByTimeAsync(120_000));
    expect(shareCalls()).toHaveLength(1);
  });

  it('sign-out stops sharing before the session is cleared', async () => {
    await startLiveSharing(fake.client);
    await signOutWithPushCleanup(fake.client);
    // The fake refuses RPCs without a session, so the row can only be gone if stop ran first.
    expect(fake.state.rpcCalls.map((c) => c.name)).toContain('stop_sharing_location');
    expect(fake.state.live.has('user-seed')).toBe(false);
    expect(fake.state.session).toBeNull();
    expect(isLiveSharing()).toBe(false);
  });
});

describe('profile switch', () => {
  const openProfile = async () => {
    await renderRouter('./app', { initialUrl: '/profile' });
    await screen.findByDisplayValue('Paws Clinic');
  };
  const sw = () => screen.getByRole('switch', { name: /share my live location/i });

  it('is off by default and does not share', async () => {
    await openProfile();
    expect(sw().props.value).toBe(false);
    expect(shareCalls()).toHaveLength(0);
  });

  it('turning it on starts sharing, turning it off stops it', async () => {
    await openProfile();
    await fireEvent(sw(), 'valueChange', true);
    await waitFor(() => expect(fake.state.live.has('user-seed')).toBe(true));
    await fireEvent(sw(), 'valueChange', false);
    await waitFor(() => expect(fake.state.live.has('user-seed')).toBe(false));
  });

  it('toggling off during the first send ends with the switch off', async () => {
    let resolvePos!: (v: any) => void;
    L.getCurrentPositionAsync.mockReturnValue(new Promise((r) => (resolvePos = r)));
    await openProfile();
    await fireEvent(sw(), 'valueChange', true);
    await fireEvent(sw(), 'valueChange', false);
    await act(async () => resolvePos({ coords: { latitude: 9, longitude: 9 } }));
    await waitFor(() => expect(sw().props.value).toBe(false));
    expect(isLiveSharing()).toBe(false);
    expect(fake.state.live.size).toBe(0);
  });

  it('rapid on, off, on ends with the switch on and sharing live (the stale first start is ignored)', async () => {
    let resolveFirst!: (v: any) => void;
    L.getCurrentPositionAsync.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    await openProfile();
    await fireEvent(sw(), 'valueChange', true); // start 1 waits on its position
    await fireEvent(sw(), 'valueChange', false);
    await fireEvent(sw(), 'valueChange', true); // start 2 resolves at once
    await waitFor(() => expect(sw().props.value).toBe(true));
    await act(async () => resolveFirst({ coords: { latitude: 9, longitude: 9 } })); // start 1 finishes late: cancelled
    expect(sw().props.value).toBe(true);
    expect(isLiveSharing()).toBe(true);
    expect(fake.state.live.get('user-seed')).toEqual({ lat: 1.5, lng: 2.5 });
  });

  it('a denied permission leaves it off with an explanation', async () => {
    L.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    await openProfile();
    await fireEvent(sw(), 'valueChange', true);
    expect(await screen.findByText(/location permission is needed/i)).toBeOnTheScreen();
    expect(sw().props.value).toBe(false);
    expect(fake.state.live.size).toBe(0);
  });

  it('sign out from the profile stops sharing', async () => {
    await openProfile();
    await fireEvent(sw(), 'valueChange', true);
    await waitFor(() => expect(fake.state.live.has('user-seed')).toBe(true));
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen).toHavePathname('/signup'));
    expect(fake.state.live.size).toBe(0);
  });
});

describe('blip detail', () => {
  const seed = (over: Record<string, any> = {}, contact: Record<string, any> = {}) => {
    const id = over.id ?? BLIP;
    fake.state.blips.push({
      id,
      lat: 12.5,
      lng: 77.5,
      animal_type: 'dog',
      need: 'injured',
      description: 'Limping',
      status: 'open',
      created_at: new Date().toISOString(),
      photo_paths: [],
      report_count: 1,
      urgent: true,
      animal_count: 3,
      condition: ['can_move'],
      landmark: 'Near the blue gate',
      ...over,
    });
    fake.state.contacts[id] = { contact_phone: '+91 99999 11111', reporter_name: 'Asha', ...contact };
  };

  it('shows urgent, count, condition, landmark but no contact before claiming', async () => {
    seed();
    await renderRouter('./app', { initialUrl: `/blip/${BLIP}` });
    await screen.findByText(/Near the blue gate/);
    expect(screen.getByText(/Urgent/)).toBeOnTheScreen();
    expect(screen.getByText(/3 animals/)).toBeOnTheScreen();
    expect(screen.getByText(/can move/i)).toBeOnTheScreen();
    expect(screen.queryByText(/\+91 99999 11111/)).toBeNull();
    expect(screen.queryByText(/Asha/)).toBeNull();
    expect(JSON.stringify(screen.toJSON())).not.toContain(String.fromCharCode(0xfffd));
  });

  it('hides the call link when the phone has no digits', async () => {
    seed();
    fake.state.contacts[BLIP] = { contact_phone: 'n/a', reporter_name: 'Asha' };
    await renderRouter('./app', { initialUrl: `/blip/${BLIP}` });
    await screen.findByText(/Near the blue gate/);
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    await screen.findByText(/Asha/);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows the reporter name and a tap-to-call phone only after claiming', async () => {
    seed();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderRouter('./app', { initialUrl: `/blip/${BLIP}` });
    await screen.findByText(/Near the blue gate/);
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    await screen.findByText(/Asha/);
    await fireEvent.press(screen.getByRole('link', { name: /call \+91 99999 11111/i }));
    expect(open).toHaveBeenCalledWith('tel:+919999911111');
  });

  it('after claiming shows Still there and Can stay answers, unknown when the reporter gave none', async () => {
    seed({}, { still_there: true, can_stay: false });
    await renderRouter('./app', { initialUrl: `/blip/${BLIP}` });
    await screen.findByText(/Near the blue gate/);
    expect(screen.queryByText(/Still there/)).toBeNull(); // contact-gated: nothing before the claim
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    expect(await screen.findByText('Still there: yes')).toBeOnTheScreen();
    expect(screen.getByText('Can stay until help comes: no')).toBeOnTheScreen();
  });

  it('shows unknown for unanswered Still there and Can stay', async () => {
    seed();
    await renderRouter('./app', { initialUrl: `/blip/${BLIP}` });
    await screen.findByText(/Near the blue gate/);
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    expect(await screen.findByText('Still there: unknown')).toBeOnTheScreen();
    expect(screen.getByText('Can stay until help comes: unknown')).toBeOnTheScreen();
  });

  it('a lost blip opens gracefully as Lost animal', async () => {
    seed({ id: LOST, need: 'lost', animal_type: 'cat' });
    await renderRouter('./app', { initialUrl: `/blip/${LOST}` });
    expect(await screen.findByText(/Lost animal/)).toBeOnTheScreen();
  });
});
