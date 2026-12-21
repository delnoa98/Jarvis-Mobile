/**
 * Your Agentic OS dashboard (PC Jarvis's home hub page: Blink cameras, lights, TVs, PC status) inside the app.
 * PC Jarvis shares its link through the brain. A home-Wi-Fi link (http://192.168…) only opens at home.
 * Battery: the page is only loaded while this tab is open.
 */
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';

export function OsScreen({ link, pcOnline }: { link: string | null; pcOnline: boolean | null }) {
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const local = Boolean(link && /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(link));
  if (!link) {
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
  return (
    <View style={{ flex: 1 }}>
      {failed ? (
        <View style={styles.empty}>
          <Text style={styles.title}>Can't open the dashboard</Text>
          <Text style={styles.hint}>
            {local ? "This link only works on your home Wi-Fi. Connect to it (or turn on Tailscale) and try again." : 'PC Jarvis may be off or restarting.'}
          </Text>
          <Pressable style={styles.btn} onPress={() => { setFailed(false); setReload(reload + 1); }}><Text style={styles.btnText}>Try again</Text></Pressable>
        </View>
      ) : (
        <WebView
          key={reload}
          source={{ uri: link }}
          style={{ flex: 1, backgroundColor: '#05070d' }}
          originWhitelist={['*']}
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          startInLoadingState
          renderLoading={() => <ActivityIndicator style={StyleSheet.absoluteFill} color="#2FB6FF" />}
          onError={() => setFailed(true)}
          onHttpError={(e) => { if (e.nativeEvent.statusCode >= 500) setFailed(true); }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30, gap: 12 },
  title: { color: '#7fd8ff', fontSize: 20, fontWeight: '600' },
  hint: { color: '#6f8aa0', fontSize: 14, textAlign: 'center' },
  btn: { borderWidth: 1, borderColor: '#2FB6FF', borderRadius: 18, paddingHorizontal: 18, paddingVertical: 9 },
  btnText: { color: '#7fd8ff' },
});
