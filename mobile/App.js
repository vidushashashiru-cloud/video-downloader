import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView,
  StyleSheet, Switch, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Network from 'expo-network';
import * as Sharing from 'expo-sharing';

import { extractLocal, platformOf } from './src/extractor';
import { localServerAvailable, startLocalServer, stopLocalServer } from './src/localServer';

// Cloud server (Vercel) — used only when needed (Auto mode fallback,
// or formats that need audio+video merging).
const CLOUD_BASE = 'https://video-downloader-lilac-ten.vercel.app';
const LOCAL_PORT = 8765;

export default function App() {
  const [url, setUrl] = useState('');
  const [rights, setRights] = useState(false);
  const [mode, setMode] = useState('auto'); // auto | local | cloud
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState(null);
  const [progress, setProgress] = useState(null);
  const [serverOn, setServerOn] = useState(false);
  const [serverAddr, setServerAddr] = useState('');
  const downloadRef = useRef(null);

  useEffect(() => () => stopLocalServer(), []);

  const paste = async () => setUrl((await Clipboard.getStringAsync()) || '');

  const toggleServer = async (on) => {
    try {
      if (on) {
        startLocalServer({ port: LOCAL_PORT, cloudBase: CLOUD_BASE });
        const ip = await Network.getIpAddressAsync();
        setServerAddr(`http://${ip}:${LOCAL_PORT}`);
      } else {
        stopLocalServer();
        setServerAddr('');
      }
      setServerOn(on);
    } catch (e) {
      Alert.alert('Local server', e.message);
      setServerOn(false);
    }
  };

  const cloudInfo = async (link) => {
    const res = await fetch(`${CLOUD_BASE}/api/info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || 'Cloud server එකෙන් බැරි වුණා.');
    return {
      ...data,
      source: 'cloud',
      formats: (data.qualities || []).map((q) => ({
        height: q.height, label: q.label, url: null, needsCloud: true,
      })),
      audioUrl: null,
    };
  };

  const getVideo = async () => {
    const link = url.trim();
    if (!link) return Alert.alert('Link එකක් දාන්න', 'මුලින්ම video link එක paste කරන්න.');
    if (!platformOf(link)) {
      return Alert.alert('Link එක හරි නෑ', 'YouTube, Facebook, TikTok හෝ Instagram link එකක් දාන්න.');
    }
    if (!rights) return Alert.alert('එකඟ වෙන්න', 'අයිතිය පිළිබඳ කොටුව on කරන්න.');
    setLoading(true);
    setInfo(null);
    try {
      if (mode === 'cloud') {
        setInfo(await cloudInfo(link));
      } else {
        try {
          // Phone එකෙන්ම (local) — server එකක් ඕනේ නෑ.
          setInfo(await extractLocal(link));
        } catch (localError) {
          if (mode === 'local') throw localError;
          // අවශ්‍ය විට විතරක් cloud server එකට යනවා.
          setInfo(await cloudInfo(link));
        }
      }
    } catch (e) {
      Alert.alert('බැරි වුණා', e.message);
    } finally {
      setLoading(false);
    }
  };

  const downloadToPhone = async (directUrl, filename) => {
    const target = `${FileSystem.documentDirectory}${filename}`;
    const resumable = FileSystem.createDownloadResumable(
      directUrl,
      target,
      {},
      ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
        if (totalBytesExpectedToWrite > 0) {
          setProgress(Math.round((totalBytesWritten / totalBytesExpectedToWrite) * 100));
        }
      },
    );
    downloadRef.current = resumable;
    setProgress(0);
    try {
      const result = await resumable.downloadAsync();
      setProgress(null);
      const perm = await MediaLibrary.requestPermissionsAsync();
      if (perm.granted) {
        await MediaLibrary.saveToLibraryAsync(result.uri);
        Alert.alert('ඉවරයි ✅', 'Video එක gallery එකට save වුණා.');
      } else if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(result.uri);
      } else {
        Alert.alert('ඉවරයි ✅', result.uri);
      }
    } catch (e) {
      setProgress(null);
      Alert.alert('Download බැරි වුණා', e.message);
    }
  };

  const download = (format) => {
    const safeTitle = (info.title || 'video').replace(/[^\w\- ]+/g, '').slice(0, 50) || 'video';
    if (format.url && !format.needsCloud) {
      downloadToPhone(format.url, `${safeTitle}-${format.height}p.mp4`);
    } else {
      // Merge කරන්න ඕනේ quality එකක් -> cloud server එකෙන්.
      Linking.openURL(
        `${CLOUD_BASE}/api/download?url=${encodeURIComponent(url.trim())}&quality=${format.height}`,
      );
    }
  };

  const downloadAudio = () => {
    if (info.audioUrl) {
      downloadToPhone(info.audioUrl, 'audio.m4a');
    } else {
      Linking.openURL(
        `${CLOUD_BASE}/api/download?url=${encodeURIComponent(url.trim())}&quality=audio`,
      );
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <StatusBar style="light" />
      <Text style={styles.h1}>🎬 Video Downloader</Text>
      <Text style={styles.sub}>YouTube · Facebook · TikTok · Instagram</Text>
      <Text style={styles.sub2}>Phone එක local server එක විදිහට · අවශ්‍ය විට cloud</Text>

      <View style={styles.modes}>
        {[
          ['auto', 'Auto'],
          ['local', '📱 Local'],
          ['cloud', '☁️ Cloud'],
        ].map(([value, label]) => (
          <Pressable
            key={value}
            style={[styles.mode, mode === value && styles.modeOn]}
            onPress={() => setMode(value)}
          >
            <Text style={styles.modeText}>{label}</Text>
          </Pressable>
        ))}
      </View>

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
        <Text style={styles.rightsText}>මට අයිතිය හෝ අවසරය තියෙන video පමණක් download කරමි.</Text>
      </View>

      <View style={styles.serverCard}>
        <View style={styles.rights}>
          <Switch value={serverOn} onValueChange={toggleServer} disabled={!localServerAvailable} />
          <Text style={styles.rightsText}>
            📡 Local server (Wi-Fi එකේ අනිත් devices වලට)
            {localServerAvailable ? '' : '\n(EAS build එකේ විතරයි වැඩ කරන්නේ)'}
          </Text>
        </View>
        {!!serverAddr && <Text style={styles.serverAddr}>{serverAddr}</Text>}
      </View>

      {loading && <ActivityIndicator color="#ec4899" style={{ marginTop: 24 }} />}
      {progress !== null && <Text style={styles.progress}>⬇ Download {progress}%</Text>}

      {info && (
        <View style={styles.card}>
          {!!info.thumbnail && <Image source={{ uri: info.thumbnail }} style={styles.thumb} />}
          <Text style={styles.title}>{info.title}</Text>
          <Text style={styles.meta}>
            {info.platform} · {info.source === 'local' ? '📱 phone එකෙන්ම' : '☁️ cloud server'}
          </Text>
          <View style={styles.grid}>
            {(info.formats || []).map((f) => (
              <Pressable key={`${f.height}-${f.needsCloud}`} style={styles.q} onPress={() => download(f)}>
                <Text style={styles.qBig}>{f.label}</Text>
                <Text style={styles.qSmall}>{f.needsCloud ? '☁️ MP4' : '📱 MP4'}</Text>
              </Pressable>
            ))}
            <Pressable style={styles.q} onPress={downloadAudio}>
              <Text style={styles.qBig}>Audio</Text>
              <Text style={styles.qSmall}>{info.audioUrl ? '📱 Download' : '☁️ MP3'}</Text>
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
  sub: { color: '#b7abdc', textAlign: 'center', marginTop: 8 },
  sub2: { color: '#8f83b8', textAlign: 'center', marginBottom: 8, fontSize: 13 },
  modes: { flexDirection: 'row', gap: 8, marginTop: 10 },
  mode: {
    flex: 1, borderRadius: 999, padding: 10, alignItems: 'center',
    backgroundColor: '#251a45', borderColor: '#453172', borderWidth: 1,
  },
  modeOn: { backgroundColor: '#3b2570', borderColor: '#8b5cf6' },
  modeText: { color: '#fff', fontWeight: '700' },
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
  serverCard: { backgroundColor: '#1c1433', borderRadius: 16, padding: 14, marginTop: 16 },
  serverAddr: { color: '#34d399', marginTop: 8, fontSize: 16, fontWeight: '700' },
  progress: { color: '#ec4899', textAlign: 'center', marginTop: 18, fontSize: 18, fontWeight: '700' },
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
