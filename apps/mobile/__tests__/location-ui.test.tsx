import { Linking } from 'react-native';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import * as Location from 'expo-location';
import { fake } from './fakeClient';

jest.mock('../lib/supabase', () => ({ supabase: require('./fakeClient').fake.client }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mocked = Location as jest.Mocked<typeof Location>;
const capture = () => fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));

beforeEach(async () => {
  fake.reset();
  mocked.hasServicesEnabledAsync.mockResolvedValue(true);
  mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
  mocked.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 12.5, longitude: 77.5 } } as any);
  await renderRouter('./app', { initialUrl: '/signup' });
  await screen.findByText('Create your helper account');
});

describe('location capture states', () => {
  it('denied: explains and lets the user ask again, without a settings button', async () => {
    mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    await capture();
    expect(await screen.findByText(/Location permission was denied/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Open settings' })).toBeNull();
  });

  it('blocked: shows a distinct message and an Open settings action', async () => {
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
    await capture();
    expect(await screen.findByText(/blocked for this app/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Open settings' }));
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it('services off: shows its own message', async () => {
    mocked.hasServicesEnabledAsync.mockResolvedValue(false);
    await capture();
    expect(await screen.findByText(/Location services are turned off/)).toBeOnTheScreen();
  });

  it('read failure: offers Try again, which recovers', async () => {
    mocked.getCurrentPositionAsync.mockRejectedValueOnce(new Error('stalled'));
    await capture();
    expect(await screen.findByText(/Could not read your location/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/12\.50000, 77\.50000/)).toBeOnTheScreen();
    expect(screen.queryByText(/Could not read your location/)).toBeNull();
  });
});
