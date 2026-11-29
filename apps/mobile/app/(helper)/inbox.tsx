import { Text, View } from 'react-native';
import { Link } from 'expo-router';
import { colors, styles } from '../../components/ui';

// PLACEHOLDER: Task 10 replaces this screen with the real alert inbox.
export default function Inbox() {
  return (
    <View testID="inbox-placeholder" style={[styles.screen, styles.content]}>
      <Text accessibilityRole="header" style={styles.title}>
        You are all set
      </Text>
      <Text style={styles.lead}>Alerts for animals near your base location will appear here.</Text>
      <Link href="/profile" style={{ color: colors.primary, fontSize: 16, padding: 8 }}>
        View my profile
      </Link>
    </View>
  );
}
