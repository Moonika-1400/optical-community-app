import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { api, BASE_URL } from './src/api';
import { Button } from './src/ui';
import { colors, fonts, spacing } from './src/theme';
import LoginScreen from './src/screens/LoginScreen';
import FeedScreen from './src/screens/FeedScreen';
import WebsiteScreen from './src/screens/WebsiteScreen';

export default function App() {
  const [session, setSession] = useState({ status: 'boot', user: null, error: '' });
  const [websitePath, setWebsitePath] = useState(null);

  const checkSession = useCallback(async () => {
    setSession({ status: 'boot', user: null, error: '' });
    try {
      const data = await api('/api/me');
      setSession({ status: 'ready', user: data.user, error: '' });
    } catch (error) {
      if (error.status === 401) {
        setSession({ status: 'login', user: null, error: '' });
      } else {
        setSession({ status: 'error', user: null, error: error.message });
      }
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const logout = useCallback(async () => {
    try {
      await api('/api/logout', { method: 'POST', body: {} });
    } catch {
      /* the local session is cleared either way */
    }
    setSession({ status: 'login', user: null, error: '' });
  }, []);

  if (websitePath) {
    return (
      <>
        <StatusBar style="light" />
        <WebsiteScreen path={websitePath} onClose={() => setWebsitePath(null)} />
      </>
    );
  }

  if (session.status === 'boot') {
    return (
      <View style={styles.center}>
        <StatusBar style="light" />
        <ActivityIndicator size="large" color={colors.blue} />
        <Text style={styles.centerText}>Loading Optical Community…</Text>
      </View>
    );
  }

  if (session.status === 'error') {
    return (
      <View style={styles.center}>
        <StatusBar style="light" />
        <Text style={styles.errorTitle}>Cannot reach Optical Community</Text>
        <Text style={styles.centerText}>{session.error}</Text>
        <Button label="Try again" onPress={checkSession} style={{ marginTop: spacing.lg }} />
        <Text style={styles.hint}>{BASE_URL}</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      {session.status === 'login' ? (
        <LoginScreen
          onAuthenticated={(user) => setSession({ status: 'ready', user, error: '' })}
          onOpenWebsite={(path) => setWebsitePath(path)}
        />
      ) : (
        <FeedScreen
          user={session.user}
          onLogout={logout}
          onOpenWebsite={(path) => setWebsitePath(path)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg
  },
  center: {
    flex: 1,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
    gap: 10
  },
  centerText: {
    color: '#b9cbe2',
    fontFamily: fonts.body,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21
  },
  errorTitle: {
    color: colors.white,
    fontFamily: fonts.display,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 4,
    textAlign: 'center'
  },
  hint: {
    color: '#6f86a3',
    fontSize: 11,
    marginTop: spacing.md
  }
});
