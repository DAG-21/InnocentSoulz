import { Redirect } from 'expo-router';
import { useApp } from '../lib/app-context';

export default function Index() {
  const { session } = useApp();
  return <Redirect href={session ? '/inbox' : '/signup'} />;
}
