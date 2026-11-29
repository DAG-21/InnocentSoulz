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
  mockLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' } as any);
  mockLocation.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 12.5, longitude: 77.5 } } as any);
});

const fill = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

async function completeForm() {
  await screen.findByText('Complete your profile');
  await fireEvent.press(screen.getByRole('radio', { name: 'Doctor' }));
  await fill('Name', 'Dr Rao');
  await fill('Phone', '+91 90000 11111');
  await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
  await screen.findByText(/12\.50000, 77\.50000/);
  await fireEvent.press(screen.getByRole('button', { name: 'Save and continue' }));
}

describe('account without a helpers row', () => {
  it('routes a signed-in user without a row to the completion form, not the helper screens', async () => {
    fake.seedOrphan();
    await renderRouter('./app', { initialUrl: '/inbox' });
    expect(await screen.findByText('Complete your profile')).toBeOnTheScreen();
    expect(screen).toHavePathname('/complete-profile');
    expect(screen.queryByTestId('inbox-placeholder')).toBeNull();
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('completing the form creates the row for the existing user and opens the inbox', async () => {
    fake.seedOrphan();
    await renderRouter('./app', { initialUrl: '/' });
    await completeForm();

    await waitFor(() => expect(screen.getByTestId('inbox-placeholder')).toBeOnTheScreen());
    expect(screen).toHavePathname('/inbox');
    expect(fake.state.signUps).toBe(0);
    expect(fake.state.inserts).toEqual([
      {
        id: 'user-orphan',
        type: 'doctor',
        name: 'Dr Rao',
        phone: '+91 90000 11111',
        services: [],
        hours: null,
        base_location: 'SRID=4326;POINT(77.5 12.5)',
      },
    ]);
  });

  it('requires a base location on the completion form', async () => {
    fake.seedOrphan();
    await renderRouter('./app', { initialUrl: '/' });
    await screen.findByText('Complete your profile');
    await fireEvent.press(screen.getByRole('radio', { name: 'Doctor' }));
    await fill('Name', 'Dr Rao');
    await fill('Phone', '+91 90000 11111');
    await fireEvent.press(screen.getByRole('button', { name: 'Save and continue' }));
    expect(await screen.findByText('Set your base location to continue')).toBeOnTheScreen();
    expect(fake.state.inserts).toHaveLength(0);
  });

  it('email-confirmation signup tells the user to confirm and sign in, then ends at the completion form', async () => {
    fake.state.requireConfirmation = true;
    await renderRouter('./app', { initialUrl: '/signup' });
    await screen.findByText('Create your helper account');
    await fireEvent.press(screen.getByRole('radio', { name: 'Clinic' }));
    await fill('Name', 'Paws Clinic');
    await fill('Phone', '+91 98765 43210');
    await fill('Email', 'late@example.test');
    await fill('Password', 'correct-horse');
    await fireEvent.press(screen.getByRole('button', { name: 'Use my current location' }));
    await screen.findByText(/12\.50000, 77\.50000/);
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(/confirm your account, then sign in/)).toBeOnTheScreen();
    expect(fake.state.inserts).toHaveLength(0);
    expect(screen).toHavePathname('/signup');

    // The user confirms their email (out of band) and signs in.
    await fireEvent.press(screen.getByText('Already have an account? Sign in'));
    await screen.findByText('New here? Create an account');
    await fill('Email', 'late@example.test');
    await fill('Password', 'correct-horse');
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Complete your profile')).toBeOnTheScreen();
    expect(screen).toHavePathname('/complete-profile');
  });
});
