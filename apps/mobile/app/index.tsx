import { Redirect } from 'expo-router';
import { useApp } from '../lib/app-context';

export default function Index() {
  const { session, hasProfile } = useApp();
  return <Redirect href={!session ? '/signup' : hasProfile ? '/inbox' : '/complete-profile'} />;
}
