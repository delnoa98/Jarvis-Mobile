/** Your lists and notes (kept by Jarvis's brain, so voice and this screen always agree). Tap an item to tick it off. */
import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

type Lists = Record<string, string[]>;

export function ListsScreen({ brainUrl, appKey, refreshKey }: { brainUrl: string; appKey: string; refreshKey: number }) {
  const [lists, setLists] = useState<Lists>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState<Record<string, string>>({});
  const [newList, setNewList] = useState('');
  const base = brainUrl.replace(/\/$/, '');
  const headers = { authorization: `Bearer ${appKey}`, 'content-type': 'application/json' };

  const load = useCallback(async () => {
    if (!brainUrl || !appKey) return setError('Add the brain address and key in Settings first.');
    setLoading(true);
    try {
      const r = await fetch(`${base}/lists`, { headers });
      if (!r.ok) throw new Error(String(r.status));
      setLists((await r.json()).lists || {});
      setError('');
    } catch {
      setError("Couldn't reach my brain for your lists.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brainUrl, appKey]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const change = async (list: string, add?: string, remove?: string) => {
    try {
      const r = await fetch(`${base}/lists`, { method: 'POST', headers, body: JSON.stringify({ list, add, remove }) });
      if (r.ok) setLists((await r.json()).lists || {});
    } catch {}
  };

  const names = Object.keys(lists).sort();
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} tintColor="#2FB6FF" />}>
      <Text style={styles.hint}>Say "add milk to my grocery list" or "note: call the supplier". Tap an item to tick it off.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!names.length && !error ? <Text style={styles.hint}>No lists yet.</Text> : null}
      {names.map((n) => (
        <View key={n} style={styles.card}>
          <Text style={styles.name}>{n.toUpperCase()}</Text>
          {lists[n].map((item) => (
            <Pressable key={item} onPress={() => change(n, undefined, item)} style={styles.item}>
              <Text style={styles.box}>○</Text>
              <Text style={styles.itemText}>{item}</Text>
            </Pressable>
          ))}
          <TextInput style={styles.input} placeholder="Add…" placeholderTextColor="#4b5d70" value={adding[n] || ''}
            onChangeText={(v) => setAdding({ ...adding, [n]: v })} returnKeyType="done"
            onSubmitEditing={() => { const v = (adding[n] || '').trim(); if (v) change(n, v); setAdding({ ...adding, [n]: '' }); }} />
        </View>
      ))}
      <TextInput style={styles.input} placeholder="New list name (then add an item)…" placeholderTextColor="#4b5d70" value={newList}
        onChangeText={setNewList} returnKeyType="done" autoCapitalize="none"
        onSubmitEditing={() => { const v = newList.trim().toLowerCase(); if (v) setLists({ ...lists, [v]: lists[v] || [] }); setNewList(''); }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, gap: 14 },
  hint: { color: '#6f8aa0', fontSize: 13 },
  error: { color: '#ff8a8a', fontSize: 13 },
  card: { borderWidth: 1, borderColor: '#1d3448', backgroundColor: '#0b1320', borderRadius: 16, padding: 14, gap: 6 },
  name: { color: '#7fd8ff', letterSpacing: 3, fontSize: 12, fontWeight: '700', marginBottom: 4 },
  item: { flexDirection: 'row', gap: 10, paddingVertical: 6, alignItems: 'center' },
  box: { color: '#2FB6FF', fontSize: 16 },
  itemText: { color: '#e6f6ff', fontSize: 16, flex: 1 },
  input: { borderWidth: 1, borderColor: '#1d3448', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, color: '#e6f6ff', backgroundColor: '#070b13' },
});
