import { fireEvent, renderRouter, screen, waitFor, act } from 'expo-router/testing-library';
import { Linking } from 'react-native';
import * as Notifications from 'expo-notifications';
import { fake } from './fakeClient';
import { resetPushState, registerForPush } from '../lib/push';

jest.mock('../lib/supabase', () => ({ supabase: require('./fakeClient').fake.client }));

const N = Notifications as jest.Mocked<typeof Notifications>;

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const blip = (id: string, over: Record<string, any> = {}) => ({
  id,
  lat: 12.5,
  lng: 77.5,
  animal_type: 'dog',
  need: 'injured',
  description: 'Limping near the market',
  status: 'open',
  created_at: new Date(Date.now() - 5 * 60000).toISOString(),
  photo_paths: [],
  report_count: 2,
  distance_m: 1200,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  fake.reset();
  resetPushState();
  fake.seedHelper();
  N.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
  N.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[abc]', type: 'expo' } as any);
  N.getLastNotificationResponse.mockReturnValue(null);
});

const openInbox = () => renderRouter('./app', { initialUrl: '/inbox' });
const openBlip = (id: string) => renderRouter('./app', { initialUrl: `/blip/${id}` });

describe('registerForPush', () => {
  it('registerForPush stores the token once, even if called twice', async () => {
    await registerForPush('user-seed', fake.client);
    await registerForPush('user-seed', fake.client);
    expect(fake.state.tokens.size).toBe(1);
    expect(fake.state.tokens.get('ExponentPushToken[abc]')).toBe('user-seed');
    expect(fake.state.rpcCalls.filter((c) => c.name === 'register_push_token')).toHaveLength(1);
  });

  it('is called by the app once the helper has a profile', async () => {
    await openInbox();
    await waitFor(() => expect(fake.state.tokens.get('ExponentPushToken[abc]')).toBe('user-seed'));
  });

  it('permission denied shows the persistent banner and does not crash', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
    await openInbox();
    await screen.findByTestId('push-denied-banner');
    expect(screen.getByText(/will NOT be alerted/)).toBeOnTheScreen();
    expect(fake.state.tokens.size).toBe(0);
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled(); // cannot ask again: do not try
    await fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));
    expect(openSettings).toHaveBeenCalled();
    // The inbox itself still works.
    expect(screen.getByTestId('inbox-empty')).toBeOnTheScreen();
  });

  it('asks for permission when it can, and a failure to fetch the token does not crash', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'undetermined', canAskAgain: true } as any);
    N.requestPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    await openInbox();
    await screen.findByTestId('push-denied-banner');
    expect(N.requestPermissionsAsync).toHaveBeenCalledTimes(1);

    await act(async () => resetPushState());
    N.getPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
    N.getExpoPushTokenAsync.mockRejectedValue(new Error('no network'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    await act(async () => {
      await expect(registerForPush('user-seed', fake.client)).resolves.toBeUndefined();
    });
    expect(await screen.findByTestId('push-error-banner')).toBeOnTheScreen();
  });
});

describe('inbox', () => {
  it('inbox lists only what the RPC returns and shows empty/error states', async () => {
    fake.state.blips = [blip(A), blip(B, { animal_type: 'cat', need: 'sick', status: 'responding', report_count: 1 })];
    await openInbox();
    expect(await screen.findByText('Dog · Injured')).toBeOnTheScreen();
    expect(screen.getByText('Cat · Sick')).toBeOnTheScreen();
    expect(screen.getAllByText(/1.2 km away · 5 min ago/)).toHaveLength(2);
    expect(screen.getByText('Open · 2 reports')).toBeOnTheScreen();
    expect(screen.getByText('Responding · 1 report')).toBeOnTheScreen();
    expect(fake.state.rpcCalls.some((c) => c.name === 'blips_in_my_area')).toBe(true);
  });

  it('shows an empty state', async () => {
    await openInbox();
    expect(await screen.findByText('No animals need help nearby')).toBeOnTheScreen();
  });

  it('shows an error state with a retry', async () => {
    fake.state.rpcErrors.blips_in_my_area = 'boom';
    await openInbox();
    expect(await screen.findByText('boom')).toBeOnTheScreen();
    expect(screen.queryByText('No animals need help nearby')).toBeNull();
    delete fake.state.rpcErrors.blips_in_my_area;
    fake.state.blips = [blip(A)];
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Dog · Injured')).toBeOnTheScreen();
    expect(screen.queryByText('boom')).toBeNull();
  });

  it('refetches when a notification arrives', async () => {
    await openInbox();
    await screen.findByTestId('inbox-empty');
    fake.state.blips = [blip(A)];
    const received = N.addNotificationReceivedListener.mock.calls.at(-1)![0] as () => void;
    await act(async () => received());
    expect(await screen.findByText('Dog · Injured')).toBeOnTheScreen();
  });
});

describe('blip detail actions', () => {
  beforeEach(() => {
    fake.state.blips = [blip(A)];
  });

  it("I'm on it calls claim_blip and shows responding", async () => {
    await openBlip(A);
    expect(await screen.findByText('Status: Open')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    expect(await screen.findByText('Status: Responding')).toBeOnTheScreen();
    expect(fake.state.rpcCalls.filter((c) => c.name === 'claim_blip')).toEqual([
      { name: 'claim_blip', args: { p_blip_id: A } },
    ]);
  });

  it('Attended calls mark_attended and removes the blip from the inbox', async () => {
    await openInbox();
    await screen.findByText('Dog · Injured');
    await fireEvent.press(screen.getByRole('button', { name: /^Dog, Injured/ }));
    await screen.findByText('Status: Open');
    await fireEvent.changeText(screen.getByLabelText('Note (optional)'), '  Taken to the clinic ');
    await fireEvent.press(screen.getByRole('button', { name: 'Attended' }));

    await waitFor(() => expect(screen).toHavePathname('/inbox'));
    expect(fake.state.rpcCalls.find((c) => c.name === 'mark_attended')!.args).toEqual({
      p_blip_id: A,
      p_note: 'Taken to the clinic',
    });
    await screen.findByText('No animals need help nearby');
    expect(screen.queryByText('Dog · Injured')).toBeNull();
  });

  it('an RPC error shows a message and keeps the button usable', async () => {
    fake.state.rpcErrors.claim_blip = 'network down';
    await openBlip(A);
    await screen.findByText('Status: Open');
    await fireEvent.press(screen.getByRole('button', { name: "I'm on it" }));
    expect(await screen.findByText('network down')).toBeOnTheScreen();
    const button = screen.getByRole('button', { name: "I'm on it" });
    expect(button).toBeEnabled();

    delete fake.state.rpcErrors.claim_blip;
    await fireEvent.press(button);
    expect(await screen.findByText('Status: Responding')).toBeOnTheScreen();
    expect(screen.queryByText('network down')).toBeNull();
  });

  it('double tap submits once', async () => {
    let release!: () => void;
    fake.state.gate = new Promise<void>((r) => (release = r));
    await openBlip(A);
    await screen.findByText('Status: Open');
    const button = screen.getByRole('button', { name: "I'm on it" });
    await fireEvent.press(button);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Attended' })).toBeDisabled());
    await fireEvent.press(button);
    await act(async () => release());
    expect(await screen.findByText('Status: Responding')).toBeOnTheScreen();
    expect(fake.state.rpcCalls.filter((c) => c.name === 'claim_blip')).toHaveLength(1);
  });

  it('opens a maps app for the blip location', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    await openBlip(A);
    await screen.findByText('Status: Open');
    await fireEvent.press(screen.getByRole('button', { name: 'Open in Maps' }));
    expect(open).toHaveBeenCalledWith(expect.stringContaining('12.5,77.5'));
  });

  it('shows a clear message for a blip that is gone or attended', async () => {
    fake.state.blips = [];
    await openBlip(A);
    expect(await screen.findByText('This alert is no longer open')).toBeOnTheScreen();
  });
});

describe('tapping a push notification', () => {
  const response = (data: unknown) => ({ notification: { request: { content: { data } } } }) as any;

  it('tapping a push notification opens that blip (cold start and foreground), malformed payload ignored', async () => {
    fake.state.blips = [blip(A), blip(B)];

    // Cold start: the response that launched the app is already waiting.
    N.getLastNotificationResponse.mockReturnValue(response({ blipId: A }));
    await openInbox();
    await waitFor(() => expect(screen).toHavePathname(`/blip/${A}`));
    expect(N.clearLastNotificationResponse).toHaveBeenCalled();

    // Foreground / background tap while running.
    const tap = N.addNotificationResponseReceivedListener.mock.calls.at(-1)![0] as (r: unknown) => void;
    for (const bad of [{}, { blipId: 42 }, { blipId: '../../profile' }, null, 'x']) {
      await act(async () => tap(response(bad)));
    }
    await act(async () => tap({}));
    expect(screen).toHavePathname(`/blip/${A}`);

    await act(async () => tap(response({ blipId: B })));
    await waitFor(() => expect(screen).toHavePathname(`/blip/${B}`));
  });
});

describe('sign-out and push cleanup', () => {
  const { signOutWithPushCleanup, getPushStatus } = require('../lib/push');

  it('sign-out unregisters the token first, then signs out, and resets push state', async () => {
    await registerForPush('user-seed', fake.client);
    expect(fake.state.tokens.size).toBe(1);
    expect(getPushStatus()).toBe('registered');
    const order: string[] = [];
    const realSignOut = fake.client.auth.signOut.bind(fake.client.auth);
    jest.spyOn(fake.client.auth, 'signOut').mockImplementation(async () => {
      order.push('signOut');
      return realSignOut();
    });
    const realRpc = fake.client.rpc.bind(fake.client);
    jest.spyOn(fake.client, 'rpc').mockImplementation(((name: string, args: any) => {
      order.push(name);
      return realRpc(name, args);
    }) as any);

    const result = await signOutWithPushCleanup(fake.client);
    expect(order).toEqual(['unregister_push_token', 'stop_sharing_location', 'signOut']);
    expect(result.pushError).toBeUndefined();
    expect(fake.state.tokens.size).toBe(0);
    expect(fake.state.session).toBeNull();
    expect(getPushStatus()).toBe('unknown');
  });

  it('sign-out still completes when unregister fails, and reports the failure', async () => {
    await registerForPush('user-seed', fake.client);
    fake.state.rpcErrors.unregister_push_token = 'offline';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await signOutWithPushCleanup(fake.client);
    expect(result.pushError).toBe('offline');
    expect(fake.state.session).toBeNull();
    expect(getPushStatus()).toBe('unknown');
  });

  it('a new session starts with a clean status (denied does not carry over)', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
    await registerForPush('user-seed', fake.client);
    expect(getPushStatus()).toBe('denied');
    await signOutWithPushCleanup(fake.client);
    expect(getPushStatus()).toBe('unknown');
  });

  it('the profile Sign out button unregisters this device', async () => {
    await renderRouter('./app', { initialUrl: '/profile' });
    await waitFor(() => expect(fake.state.tokens.size).toBe(1));
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(fake.state.tokens.size).toBe(0));
    await waitFor(() => expect(fake.state.session).toBeNull());
  });
});

describe('push payload handling', () => {
  const { blipIdFromPushData } = require('../lib/blips');
  const { listenForNotificationTaps } = require('../lib/push');
  const resp = (data: unknown) => ({ notification: { request: { content: { data } } } }) as any;

  it('blipIdFromPushData accepts only a UUID blipId', () => {
    expect(blipIdFromPushData({ blipId: A })).toBe(A);
    expect(blipIdFromPushData({ blipId: A, extra: 1, nested: { x: 1 } })).toBe(A);
    for (const bad of [undefined, null, 'x', 42, [], {}, { blipId: 1 }, { blipId: 'nope' }, { blipId: `${A}x` }, { blipId: ['a'] }]) {
      expect(blipIdFromPushData(bad)).toBeNull();
    }
  });

  it('listenForNotificationTaps opens valid taps and ignores malformed ones', () => {
    const open = jest.fn();
    const off = listenForNotificationTaps(open);
    const tap = N.addNotificationResponseReceivedListener.mock.calls.at(-1)![0] as (r: unknown) => void;
    tap(undefined);
    tap({});
    tap({ notification: {} });
    tap(resp(undefined));
    tap(resp('str'));
    tap(resp({ blipId: 'not-a-uuid' }));
    expect(open).not.toHaveBeenCalled();
    tap(resp({ blipId: B, other: 'ignored' }));
    expect(open).toHaveBeenCalledWith(B);
    off();
  });

  it('a malformed cold-start response is ignored', () => {
    const open = jest.fn();
    N.getLastNotificationResponse.mockReturnValue(resp({ blipId: 'zzz' }));
    listenForNotificationTaps(open)();
    expect(open).not.toHaveBeenCalled();
  });

  it('a non-UUID blip route param shows the not-found screen without querying', async () => {
    await renderRouter('./app', { initialUrl: '/blip/not-a-uuid' });
    expect(await screen.findByText('This alert is no longer open')).toBeOnTheScreen();
  });
});
