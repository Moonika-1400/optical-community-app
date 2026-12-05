import React from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native';
import { colors, fonts, radius, shadow, spacing } from './theme';
import { assetUrl, initials } from './api';

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  style,
  compact = false
}) {
  const palette = {
    primary: { background: colors.blue, border: colors.blue, text: colors.white },
    secondary: { background: colors.white, border: colors.lineStrong, text: colors.navy },
    ghost: { background: 'transparent', border: 'transparent', text: colors.blue },
    danger: { background: colors.dangerBg, border: colors.dangerBg, text: colors.danger }
  }[variant];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          opacity: disabled ? 0.55 : pressed ? 0.85 : 1
        },
        style
      ]}
    >
      {loading ? (
        <ActivityIndicator
          size="small"
          color={variant === 'primary' ? colors.white : colors.blue}
        />
      ) : (
        <Text
          style={[
            styles.buttonText,
            compact && styles.buttonTextCompact,
            { color: palette.text }
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({ label, error, hint, ...inputProps }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.mutedLight}
        style={[styles.input, error ? styles.inputError : null]}
        {...inputProps}
      />
      {error ? <Text style={styles.fieldError}>{error}</Text> : null}
      {!error && hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export function Avatar({ user, size = 44, style }) {
  const source = user && user.profilePicture ? assetUrl(user.profilePicture) : '';
  const box = {
    width: size,
    height: size,
    borderRadius: size / 2
  };

  if (source) {
    return <Image source={{ uri: source }} style={[box, style]} />;
  }

  return (
    <View style={[box, styles.avatarFallback, style]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.36 }]}>
        {initials(user && user.name)}
      </Text>
    </View>
  );
}

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function EmptyState({ icon = '✦', title, text, action }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyIcon}>{icon}</Text>
      <Text style={styles.emptyTitle}>{title}</Text>
      {text ? <Text style={styles.emptyText}>{text}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.emptyIcon}>!</Text>
      <Text style={styles.emptyTitle}>Something went wrong</Text>
      <Text style={styles.emptyText}>{message}</Text>
      {onRetry ? (
        <Button label="Try again" variant="secondary" onPress={onRetry} style={{ marginTop: 12 }} />
      ) : null}
    </View>
  );
}

export const styles = StyleSheet.create({
  button: {
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  buttonCompact: {
    minHeight: 34,
    paddingHorizontal: spacing.md
  },
  buttonText: {
    fontFamily: fonts.display,
    fontSize: 15,
    fontWeight: '700'
  },
  buttonTextCompact: {
    fontSize: 13
  },
  field: {
    marginBottom: spacing.md
  },
  fieldLabel: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 6
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.ink,
    backgroundColor: colors.white,
    fontFamily: fonts.body
  },
  inputError: {
    borderColor: colors.danger
  },
  fieldError: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 5
  },
  fieldHint: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 5
  },
  avatarFallback: {
    backgroundColor: colors.sky,
    alignItems: 'center',
    justifyContent: 'center'
  },
  avatarText: {
    color: colors.navy,
    fontWeight: '700',
    fontFamily: fonts.display
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.lg,
    ...shadow
  },
  empty: {
    alignItems: 'center',
    paddingVertical: 48,
    paddingHorizontal: spacing.xl
  },
  emptyIcon: {
    fontSize: 30,
    marginBottom: spacing.sm,
    color: colors.muted
  },
  emptyTitle: {
    fontFamily: fonts.display,
    fontSize: 18,
    fontWeight: '700',
    color: colors.navy,
    textAlign: 'center'
  },
  emptyText: {
    fontFamily: fonts.body,
    color: colors.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 6,
    textAlign: 'center'
  }
});
