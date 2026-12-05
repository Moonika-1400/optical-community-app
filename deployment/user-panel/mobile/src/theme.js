import { Platform } from 'react-native';

// Mirrors the design tokens in public/css/styles.css so the native screens
// keep the same look as the website.
export const colors = {
  navy: '#081f3b',
  navy800: '#0c2b50',
  navy700: '#123a68',
  blue: '#1b76ed',
  blueDark: '#1263d6',
  sky: '#e9f4ff',
  bg: '#f5faff',
  white: '#ffffff',
  ink: '#0a2038',
  muted: '#5b6f87',
  mutedLight: '#7b8da3',
  line: '#dbe7f4',
  lineStrong: '#c5d8ec',
  success: '#137146',
  successBg: '#e8f8ef',
  danger: '#b3261e',
  dangerBg: '#fdecec'
};

export const radius = {
  sm: 10,
  md: 16,
  lg: 24
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32
};

export const shadow = Platform.select({
  ios: {
    shadowColor: '#081f3b',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 }
  },
  android: {
    elevation: 2
  },
  default: {}
});

export const fonts = {
  body: Platform.select({ ios: 'System', android: 'sans-serif', default: 'System' }),
  display: Platform.select({ ios: 'System', android: 'sans-serif-medium', default: 'System' })
};
