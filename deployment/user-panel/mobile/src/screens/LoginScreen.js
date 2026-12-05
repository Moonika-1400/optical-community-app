import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from 'react-native';
import { SafeAreaView } from 'react-native';
import { api } from '../api';
import { Button, Field } from '../ui';
import { colors, fonts, radius, shadow, spacing } from '../theme';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function LoginScreen({ onAuthenticated, onOpenWebsite }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [errors, setErrors] = useState({});
  const [alert, setAlert] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit() {
    if (loading) return;

    const nextErrors = {};
    const cleanEmail = email.trim();
    if (!EMAIL_PATTERN.test(cleanEmail)) nextErrors.email = 'Enter a valid email address.';
    if (!password) nextErrors.password = 'Enter your password.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setAlert('Enter your email address and password to continue.');
      return;
    }

    setErrors({});
    setAlert('');
    setLoading(true);

    try {
      const data = await api('/api/login', {
        method: 'POST',
        body: { email: cleanEmail, password, remember }
      });
      onAuthenticated(data.user);
    } catch (error) {
      if (error.fields) {
        setErrors({
          email: error.fields.email || '',
          password: error.fields.password || ''
        });
      }
      setAlert(error.message || 'We could not log you in. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <View style={styles.brandRow}>
              <View style={styles.brandMark}>
                <View style={styles.lensOuter} />
                <View style={styles.lensInner} />
              </View>
              <Text style={styles.brandText}>
                Optical <Text style={styles.brandTextAlt}>Community</Text>
              </Text>
            </View>
            <Text style={styles.heroTitle}>Welcome back to your professional community.</Text>
            <Text style={styles.heroText}>
              Pick up where you left off. Your role, profile and place in optics are close
              at hand.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.kicker}>WELCOME BACK</Text>
            <Text style={styles.title}>Log in to your account</Text>
            <Text style={styles.subtitle}>Enter the details you used when you registered.</Text>

            {alert ? (
              <View style={styles.alert} accessibilityRole="alert">
                <Text style={styles.alertText}>{alert}</Text>
              </View>
            ) : null}

            <Field
              label="Email address"
              value={email}
              onChangeText={(value) => {
                setEmail(value);
                if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                if (alert) setAlert('');
              }}
              placeholder="you@example.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              maxLength={254}
              error={errors.email}
              editable={!loading}
            />

            <Field
              label="Password"
              value={password}
              onChangeText={(value) => {
                setPassword(value);
                if (errors.password) setErrors((prev) => ({ ...prev, password: '' }));
                if (alert) setAlert('');
              }}
              placeholder="Enter your password"
              secureTextEntry={!showPassword}
              autoComplete="current-password"
              maxLength={200}
              error={errors.password}
              editable={!loading}
            />

            <View style={styles.rowBetween}>
              <Pressable
                onPress={() => setRemember((value) => !value)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: remember }}
                style={styles.checkboxRow}
              >
                <View style={[styles.checkbox, remember && styles.checkboxOn]}>
                  {remember ? <Text style={styles.checkboxTick}>✓</Text> : null}
                </View>
                <Text style={styles.checkboxLabel}>Keep me signed in</Text>
              </Pressable>

              <Pressable
                onPress={() => setShowPassword((value) => !value)}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                hitSlop={8}
              >
                <Text style={styles.showLink}>{showPassword ? 'Hide' : 'Show'}</Text>
              </Pressable>
            </View>

            <Button
              label="Log in"
              onPress={submit}
              loading={loading}
              style={styles.submit}
            />

            <View style={styles.dividerRow}>
              <View style={styles.divider} />
              <Text style={styles.dividerText}>New here?</Text>
              <View style={styles.divider} />
            </View>

            <Button
              label="Create an account"
              variant="secondary"
              onPress={() => onOpenWebsite('/register')}
            />

            <Text style={styles.legal}>
              Secure HttpOnly session cookie. Passwords are hashed and never stored in the
              app.
            </Text>
          </View>

          <View style={styles.roles}>
            <Text style={styles.rolesLabel}>ALL ROLES IN THE COMMUNITY</Text>
            <Text style={styles.rolesText}>
              Optical Student · Optometrist · Optician · Optical Technician · Optical Shop
              Owner · Optical Company · Trainer · Recruiter
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.navy
  },
  flex: {
    flex: 1
  },
  scroll: {
    flexGrow: 1,
    backgroundColor: colors.bg,
    paddingBottom: spacing.xxl
  },
  hero: {
    backgroundColor: colors.navy,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: 44
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: spacing.xl
  },
  brandMark: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center'
  },
  lensOuter: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2.5,
    borderColor: colors.white
  },
  lensInner: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.blue
  },
  brandText: {
    color: colors.white,
    fontSize: 17,
    fontWeight: '800',
    fontFamily: fonts.display,
    letterSpacing: 0.2
  },
  brandTextAlt: {
    color: '#9dc7ff'
  },
  heroTitle: {
    color: colors.white,
    fontFamily: fonts.display,
    fontSize: 24,
    lineHeight: 31,
    fontWeight: '700'
  },
  heroText: {
    color: '#b9cbe2',
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
    marginTop: spacing.sm
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    marginHorizontal: spacing.lg,
    marginTop: -26,
    padding: spacing.xl,
    ...shadow
  },
  kicker: {
    color: colors.blue,
    fontFamily: fonts.display,
    fontSize: 11,
    letterSpacing: 1.4,
    fontWeight: '700',
    marginBottom: 6
  },
  title: {
    color: colors.navy,
    fontFamily: fonts.display,
    fontSize: 22,
    fontWeight: '700'
  },
  subtitle: {
    color: colors.muted,
    fontFamily: fonts.body,
    fontSize: 13,
    marginTop: 6,
    marginBottom: spacing.lg
  },
  alert: {
    backgroundColor: colors.dangerBg,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginBottom: spacing.md
  },
  alertText: {
    color: colors.danger,
    fontSize: 13,
    fontFamily: fonts.body
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.lg
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white
  },
  checkboxOn: {
    backgroundColor: colors.blue,
    borderColor: colors.blue
  },
  checkboxTick: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700'
  },
  checkboxLabel: {
    color: colors.muted,
    fontSize: 13,
    fontFamily: fonts.body
  },
  showLink: {
    color: colors.blue,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: fonts.body
  },
  submit: {
    marginBottom: spacing.lg
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: spacing.lg
  },
  divider: {
    flex: 1,
    height: 1,
    backgroundColor: colors.line
  },
  dividerText: {
    color: colors.mutedLight,
    fontSize: 12,
    fontFamily: fonts.body
  },
  legal: {
    color: colors.mutedLight,
    fontSize: 11,
    lineHeight: 17,
    fontFamily: fonts.body,
    marginTop: spacing.lg
  },
  roles: {
    marginTop: spacing.xl,
    paddingHorizontal: spacing.xl
  },
  rolesLabel: {
    color: colors.mutedLight,
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: '700',
    fontFamily: fonts.display,
    marginBottom: 6
  },
  rolesText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    fontFamily: fonts.body
  }
});
