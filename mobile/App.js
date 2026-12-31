import React, { useState } from 'react';
import {
  ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView,
  StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';

// ⚠️ Deploy කරපු server එකේ URL එක මෙතන දාන්න (අගට / නැතුව)
// Example: 'https://video-downloader.onrender.com'
const API_BASE = 'https://video-downloader-lilac-ten.vercel.app';

export default function App() {
  const [url, setUrl] = useState('');
  const [rights, setRights] = useState(false);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState(null);

  const paste = async () => setUrl((await Clipboard.getStringAsync()) || '');

  const getVideo = async () => {
    if (!url.trim()) return Alert.alert('Link එකක් දාන්න', 'මුලින්ම video link එක paste කරන්න.');
    if (!rights) return Alert.alert('එකඟ වෙන්න', 'අයිතිය පිළිබඳ කොටුව on කරන්න.');
    if (API_BASE.includes('YOUR-SERVER')) {
      return Alert.alert('Server URL එක නෑ', 'App.js එකේ API_BASE එකට deploy කරපු server URL එක දාන්න.');
    }
    setLoading(true); setInfo(null);
    try {
      const res = await fetch(`${API_BASE}/api/info`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Video එක කියවන්න බැරි වුණා.');
      setInfo(data);
    } catch (e) {
      Alert.alert('බැරි වුණා', e.message);
    } finally {
      setLoading(false);
    }
  };

  const download = (quality) =>
    Linking.openURL(`${API_BASE}/api/download?url=${encodeURIComponent(url.trim())}&quality=${quality}`);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <StatusBar style="light" />
      <Text style={styles.h1}>🎬 Video Downloader</Text>
      <Text style={styles.sub}>YouTube · Facebook · TikTok · Instagram</Text>

      <TextInput
        style={styles.input}
        value={url}
        onChangeText={setUrl}
        placeholder="Video link එක paste කරන්න…"
        placeholderTextColor="#8f83b8"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <View style={styles.row}>
        <Pressable style={[styles.btn, styles.ghost]} onPress={paste}>
          <Text style={styles.btnText}>📋 Paste</Text>
        </Pressable>
        <Pressable style={[styles.btn, styles.primary]} onPress={getVideo} disabled={loading}>
          <Text style={styles.btnText}>{loading ? '⏳ බලමින්…' : '🔍 Get Video'}</Text>
        </Pressable>
      </View>

      <View style={styles.rights}>
        <Switch value={rights} onValueChange={setRights} />
        <Text style={styles.rightsText}>
          මට අයිතිය හෝ අවසරය තියෙන video පමණක් download කරමි.
        </Text>
      </View>

      {loading && <ActivityIndicator color="#ec4899" style={{ marginTop: 24 }} />}

      {info && (
        <View style={styles.card}>
          {!!info.thumbnail && <Image source={{ uri: info.thumbnail }} style={styles.thumb} />}
          <Text style={styles.title}>{info.title}</Text>
          <Text style={styles.meta}>{info.platform}</Text>
          <View style={styles.grid}>
            {(info.qualities || []).map((q) => (
              <Pressable key={q.height} style={styles.q} onPress={() => download(q.height)}>
                <Text style={styles.qBig}>{q.label}</Text>
                <Text style={styles.qSmall}>MP4 · Download</Text>
              </Pressable>
            ))}
            <Pressable style={styles.q} onPress={() => download('audio')}>
              <Text style={styles.qBig}>Audio</Text>
              <Text style={styles.qSmall}>Audio only</Text>
            </Pressable>
          </View>
        </View>
      )}
      <Text style={styles.footer}>Public videos පමණයි. Private / login ඕනේ videos වැඩ කරන්නේ නෑ.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0f0a1e' },
  content: { padding: 20, paddingTop: 56 },
  h1: { color: '#fff', fontSize: 30, fontWeight: '800', textAlign: 'center' },
  sub: { color: '#b7abdc', textAlign: 'center', marginVertical: 8 },
  input: {
    backgroundColor: '#1c1433', color: '#fff', borderColor: '#453172', borderWidth: 1,
    borderRadius: 12, padding: 14, fontSize: 16, marginTop: 12,
  },
  row: { flexDirection: 'row', gap: 10, marginTop: 12 },
  btn: { flex: 1, borderRadius: 12, padding: 14, alignItems: 'center' },
  primary: { backgroundColor: '#8b5cf6' },
  ghost: { backgroundColor: '#251a45', borderColor: '#453172', borderWidth: 1 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  rights: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  rightsText: { color: '#b7abdc', flex: 1 },
  card: { backgroundColor: '#1c1433', borderRadius: 16, padding: 14, marginTop: 20 },
  thumb: { width: '100%', aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: '#000' },
  title: { color: '#fff', fontSize: 17, fontWeight: '700', marginTop: 12 },
  meta: { color: '#b7abdc', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  q: {
    backgroundColor: '#251a45', borderColor: '#453172', borderWidth: 1, borderRadius: 14,
    padding: 14, minWidth: '30%', alignItems: 'center', flexGrow: 1,
  },
  qBig: { color: '#fff', fontSize: 20, fontWeight: '800' },
  qSmall: { color: '#b7abdc', fontSize: 12 },
  footer: { color: '#8f83b8', textAlign: 'center', marginTop: 24, fontSize: 13 },
});
