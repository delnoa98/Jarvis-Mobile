/**
 * Your Agentic OS dashboard (PC Jarvis's home hub page: Blink cameras, lights, TVs, PC status) inside the app.
 * PC Jarvis shares two links through the brain: its Tailscale address (works anywhere while the Tailscale app is on)
 * and its home Wi-Fi address. The screen tries one, then the other.
 * Battery: the page is only loaded while this tab is open.
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

export function OsScreen({ links, pcOnline }: { links: (string | null)[]; pcOnline: boolean | null }) {
  const options = useMemo(() => [...new Set(links.filter((l): l is string => Boolean(l)))], [links]);
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const tryNext = () => {
    if (index + 1 < options.length) setIndex(index + 1);
    else setFailed(true);
  };

  if (!options.length) {
    return (
      <View style={styles.empty}>
        <Text style={styles.title}>Agentic OS</Text>
        <Text style={styles.hint}>
          {pcOnline === false
            ? 'PC Jarvis is offline. Turn on a PC running Jarvis and the dashboard will appear here.'
            : 'Waiting for PC Jarvis to share the dashboard link. Restart PC Jarvis once after this update.'}
        </Text>
      </View>
    );
  }
  if (failed) {
    return (
      <View style={styles.empty}>
        <Text style={styles.title}>Can't reach the dashboard</Text>
        <Text style={styles.hint}>
          At home: make sure the phone is on your home Wi-Fi.{'\n'}Away from home: open the Tailscale app and turn it on.{'\n'}
          {pcOnline === false ? 'PC Jarvis also looks offline right now.' : ''}
        </Text>
        <Pressable style={styles.btn} onPress={() => { setFailed(false); setIndex(0); setAttempt(attempt + 1); }}>
          <Text style={styles.btnText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  const uri = options[Math.min(index, options.length - 1)];
  return (
    <WebView
      key={`${uri}-${attempt}`}
      source={{ uri }}
      style={{ flex: 1, backgroundColor: '#05070d' }}
      originWhitelist={['*']}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      startInLoadingState
      renderLoading={() => <ActivityIndicator style={StyleSheet.absoluteFill} color="#2FB6FF" />}
      onError={tryNext}
      onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) tryNext(); }}
    />
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30, gap: 12 },
  title: { color: '#7fd8ff', fontSize: 20, fontWeight: '600' },
  hint: { color: '#6f8aa0', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  btn: { borderWidth: 1, borderColor: '#2FB6FF', borderRadius: 18, paddingHorizontal: 18, paddingVertical: 9 },
  btnText: { color: '#7fd8ff' },
});
