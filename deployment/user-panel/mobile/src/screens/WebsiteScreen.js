import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native';
import { WebView } from 'react-native-webview';
import { BASE_URL } from '../api';
import { colors, fonts, spacing } from '../theme';

const APP_HOST = (() => {
  try {
    return new URL(BASE_URL).hostname;
  } catch {
    return '';
  }
})();

function isAllowed(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return parsed.hostname === APP_HOST || parsed.hostname.endsWith('.jit.si');
  } catch {
    return false;
  }
}

export default function WebsiteScreen({ path = '/home', onClose }) {
  const webView = useRef(null);
  const [loading, setLoading] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);

  const goBack = useCallback(() => {
    if (canGoBack && webView.current) {
      webView.current.goBack();
      return true;
    }
    onClose();
    return true;
  }, [canGoBack, onClose]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', goBack);
    return () => subscription.remove();
  }, [goBack]);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <View style={styles.bar}>
        <Pressable
          onPress={goBack}
          accessibilityRole="button"
          accessibilityLabel={canGoBack ? 'Go back' : 'Close website'}
          hitSlop={10}
          style={styles.barButton}
        >
          <Text style={styles.barButtonText}>{canGoBack ? '‹ Back' : 'Close'}</Text>
        </Pressable>
        <Text style={styles.barTitle} numberOfLines={1}>
          Optical Community
        </Text>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Done"
          hitSlop={10}
          style={styles.barButton}
        >
          <Text style={styles.barButtonText}>Done</Text>
        </Pressable>
      </View>

      <View style={styles.body}>
        <WebView
          ref={webView}
          source={{ uri: `${BASE_URL}${path}` }}
          onLoadStart={() => setLoading(true)}
          onLoadEnd={() => setLoading(false)}
          onNavigationStateChange={(state) => setCanGoBack(Boolean(state.canGoBack))}
          onShouldStartLoadWithRequest={(request) => {
            if (isAllowed(request.url)) return true;
            Linking.openURL(request.url).catch(() => {});
            return false;
          }}
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          setSupportMultipleWindows={false}
          pullToRefreshEnabled
          style={styles.webview}
        />
        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.blue} />
          </View>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.navy
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.navy,
    paddingHorizontal: spacing.sm,
    paddingVertical: 10
  },
  barButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 64
  },
  barButtonText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  barTitle: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: fonts.display,
    flex: 1,
    textAlign: 'center'
  },
  body: {
    flex: 1,
    backgroundColor: colors.bg
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg
  },
  loading: {
    position: 'absolute',
    top: 8,
    right: 12
  }
});
