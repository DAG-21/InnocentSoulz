import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import * as Location from 'expo-location';
import { fake } from './fakeClient';

jest.mock('../lib/supabase', () => ({ supabase: require('./fakeClient').fake.client }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

const mockLocation = Location as jest.Mocked<typeof Location>;
const COORDS = { latitude: 12.971599, longitude: 77.594566 };

beforeEach(() => {
  fake.reset();
  mockLocation.hasServicesEnabledAsync.mockResolvedValue(true);
  mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
  mockLocation.getCurrentPositionAsync.mockResolvedValue({ coords: COORDS } as any);
});

async function openSignup() {
  await renderRouter('./app', { initialUrl: '/signup' });
  await screen.findByText('Create your helper account');
}

async function fill(label: string, value: string) {
  await fireEvent.changeText(screen.getByLabelText(label), value);
}

async function fillValid(over: Partial<Record<string, string>> = {}) {
  if (over.type !== 'none') await fireEvent.press(screen.getByRole('radio', { name: 'Clinic' }));
  await fill('Name', over.name ?? 'Paws Clinic');
  await fill('Phone', over.phone ?? '+91 98765 43210');
  await fill('Hours', 'Mon-Sat 9am-6pm');
  await fill('Email', over.email ?? 'clinic@example.test');
  await fill('Password', over.password ?? 'correct-horse');
  await fill('Add a service', 'first aid');
  await fireEvent.press(screen.getByLabelText('Add service'));
}

const submit = () => fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
const captureLocation = async () => {
  await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
  await screen.findByText(/12\.97160, 77\.59457/);
};

describe('helper signup', () => {
  it('signup requires a base location', async () => {
    await openSignup();
    await fillValid();
    await submit();

    expect(await screen.findByText('Set your base location to continue')).toBeOnTheScreen();
    expect(fake.state.signUps).toBe(0);
    expect(fake.state.inserts).toHaveLength(0);
    expect(screen.getByText('Create your helper account')).toBeOnTheScreen();
  });

  it('submitting creates a helpers row and opens the inbox', async () => {
    await openSignup();
    await fillValid();
    await captureLocation();
    await submit();

    await waitFor(() => expect(screen.getByTestId('inbox-placeholder')).toBeOnTheScreen());
    expect(screen).toHavePathname('/inbox');
    expect(fake.state.inserts).toHaveLength(1);
    expect(fake.state.inserts[0]).toEqual({
      id: 'user-1',
      type: 'clinic',
      name: 'Paws Clinic',
      phone: '+91 98765 43210',
      services: ['first aid'],
      hours: 'Mon-Sat 9am-6pm',
      base_location: 'SRID=4326;POINT(77.594566 12.971599)',
    });
    expect(fake.state.inserts[0]).not.toHaveProperty('status');
  });

  it('explains the captured point using the alert radius setting, not a hardcoded value', async () => {
    await openSignup();
    await captureLocation();
    expect(screen.getByText(/within 5 km of this point/)).toBeOnTheScreen();
    expect(screen.getByText(/capture it again later from your profile/i)).toBeOnTheScreen();
  });

  it('uses a neutral label when the radius setting cannot be read', async () => {
    fake.state.alertRadius = null;
    await openSignup();
    await captureLocation();
    expect(screen.getByText(/within the alert radius of this point/)).toBeOnTheScreen();
  });

  it('shows a clear error when location permission is denied', async () => {
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' } as any);
    await openSignup();
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    expect(await screen.findByText(/Location permission was denied/)).toBeOnTheScreen();
  });

  it('rejects a missing name', async () => {
    await openSignup();
    await fillValid({ name: '  ' });
    await captureLocation();
    await submit();
    expect(await screen.findByText('Enter your name')).toBeOnTheScreen();
    expect(fake.state.signUps).toBe(0);
  });

  it('rejects a bad email', async () => {
    await openSignup();
    await fillValid({ email: 'not-an-email' });
    await captureLocation();
    await submit();
    expect(await screen.findByText('Enter a valid email address')).toBeOnTheScreen();
    expect(fake.state.signUps).toBe(0);
  });

  it('rejects a short password', async () => {
    await openSignup();
    await fillValid({ password: 'short' });
    await captureLocation();
    await submit();
    expect(await screen.findByText('Password must be at least 8 characters')).toBeOnTheScreen();
    expect(fake.state.signUps).toBe(0);
  });

  it('rejects a missing helper type', async () => {
    await openSignup();
    await fillValid({ type: 'none' });
    await captureLocation();
    await submit();
    expect(await screen.findByText('Choose what kind of helper you are')).toBeOnTheScreen();
    expect(fake.state.signUps).toBe(0);
  });

  it('offers exactly the shared helper types', async () => {
    await openSignup();
    for (const label of ['Volunteer', 'Clinic', 'Doctor', 'Ambulance', 'NGO']) {
      expect(screen.getByRole('radio', { name: label })).toBeOnTheScreen();
    }
  });

  it('stays on signup and shows the error when the email is already registered', async () => {
    fake.seedHelper();
    await fake.client.auth.signOut();
    await openSignup();
    await fillValid({ email: 'seed@example.test', password: 'wrong-password' });
    await captureLocation();
    await submit();
    expect(await screen.findByText(/already exists/)).toBeOnTheScreen();
    expect(screen).toHavePathname('/signup');
  });
});
