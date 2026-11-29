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

beforeEach(() => {
  fake.reset();
  mockLocation.hasServicesEnabledAsync.mockResolvedValue(true);
  fake.seedHelper();
  mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
  mockLocation.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 1.5, longitude: 2.5 } } as any);
});

async function openProfile() {
  await renderRouter('./app', { initialUrl: '/profile' });
  await screen.findByDisplayValue('Paws Clinic');
}

describe('helper profile', () => {
  it('shows the helper own row and the stored base location', async () => {
    await openProfile();
    expect(screen.getByDisplayValue('+91 98765 43210')).toBeOnTheScreen();
    expect(screen.getByDisplayValue('9-5')).toBeOnTheScreen();
    expect(screen.getByText('first aid')).toBeOnTheScreen();
    expect(screen.getByText(/12\.50000, 77\.50000/)).toBeOnTheScreen();
    expect(screen.getByText(/within 5 km of this point/)).toBeOnTheScreen();
  });

  it('does not offer status or type editing', async () => {
    await openProfile();
    expect(screen.queryByLabelText(/status/i)).toBeNull();
    expect(screen.queryByText(/pending|rejected|verified/i)).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('profile edit saves changes', async () => {
    await openProfile();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Paws & Claws');
    await fireEvent.changeText(screen.getByLabelText('Hours'), '24 hours');
    await fireEvent.changeText(screen.getByLabelText('Add a service'), 'surgery');
    await fireEvent.press(screen.getByLabelText('Add service'));
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));

    await screen.findByText('Profile saved');
    const row = fake.state.helpers.get('user-seed')!;
    expect(row).toMatchObject({ name: 'Paws & Claws', hours: '24 hours', services: ['first aid', 'surgery'] });
    expect(row.status).toBe('verified');
  });

  it('re-captures the base location and saves it', async () => {
    await openProfile();
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    await screen.findByText(/1\.50000, 2\.50000/);
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Profile saved');
    expect(fake.state.helpers.get('user-seed')!.base_location).toBe('SRID=4326;POINT(2.5 1.5)');
  });

  it('validates before saving', async () => {
    await openProfile();
    await fireEvent.changeText(screen.getByLabelText('Name'), '');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Enter your name')).toBeOnTheScreen();
    expect(fake.state.helpers.get('user-seed')!.name).toBe('Paws Clinic');
  });

  it('sign out returns to signup', async () => {
    await openProfile();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen).toHavePathname('/signup'));
    expect(fake.state.session).toBeNull();
  });
});
