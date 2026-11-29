import * as Location from 'expo-location';
import { captureCurrentLocation, LocationError } from '../lib/location';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mocked = Location as jest.Mocked<typeof Location>;

async function kindOf(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e instanceof LocationError ? e.kind : 'not-a-location-error';
  }
  return 'resolved';
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useRealTimers();
  mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted', canAskAgain: true } as any);
  mocked.hasServicesEnabledAsync.mockResolvedValue(true);
  mocked.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 1, longitude: 2 } } as any);
});

describe('captureCurrentLocation', () => {
  it('returns the position when allowed', async () => {
    await expect(captureCurrentLocation()).resolves.toEqual({ lat: 1, lng: 2 });
  });

  it('reports denied (can ask again)', async () => {
    mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: true } as any);
    expect(await kindOf(captureCurrentLocation())).toBe('denied');
  });

  it('reports blocked when the OS will not ask again', async () => {
    mocked.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as any);
    expect(await kindOf(captureCurrentLocation())).toBe('blocked');
  });

  it('reports location services off', async () => {
    mocked.hasServicesEnabledAsync.mockResolvedValue(false);
    expect(await kindOf(captureCurrentLocation())).toBe('services-off');
    expect(mocked.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('times out after 15 seconds when GPS stalls', async () => {
    jest.useFakeTimers();
    mocked.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));
    const result = kindOf(captureCurrentLocation());
    await jest.advanceTimersByTimeAsync(14_999);
    let settled = false;
    result.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toBe('timeout');
  });

  it('reports unavailable when the position read fails', async () => {
    mocked.getCurrentPositionAsync.mockRejectedValue(new Error('boom'));
    expect(await kindOf(captureCurrentLocation())).toBe('unavailable');
  });
});
