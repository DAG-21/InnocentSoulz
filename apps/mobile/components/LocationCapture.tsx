import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useApp } from '../lib/app-context';
import { formatRadius, type LatLng } from '../lib/geo';
import { fetchAlertRadiusM } from '../lib/helpers';
import { captureCurrentLocation } from '../lib/location';
import { Button, FieldError, colors, styles } from './ui';

export function LocationCapture({
  value,
  onChange,
  error,
}: {
  value: LatLng | null;
  onChange: (next: LatLng) => void;
  error?: string;
}) {
  const { client } = useApp();
  const [radiusM, setRadiusM] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    let active = true;
    fetchAlertRadiusM(client).then((m) => active && setRadiusM(m));
    return () => {
      active = false;
    };
  }, [client]);

  const capture = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      onChange(await captureCurrentLocation());
    } catch (e) {
      setFailure(e instanceof Error ? e.message : 'Could not read your location.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.field}>
      <Text style={styles.label}>Base location</Text>
      <Text style={styles.hint}>
        You get alerts for animals reported within {formatRadius(radiusM)} of this point, so capture it where you
        usually are. You can capture it again later from your profile.
      </Text>
      <Button
        title="Use my current location"
        variant="secondary"
        busy={busy}
        onPress={capture}
      />
      {value ? (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.ok, marginTop: 8, fontSize: 15 }}>
          Base point set: {value.lat.toFixed(5)}, {value.lng.toFixed(5)}
        </Text>
      ) : null}
      <FieldError message={failure ?? error} />
    </View>
  );
}
