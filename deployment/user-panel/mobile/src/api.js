import Constants from 'expo-constants';

// Same public site the WebView used. Change it in app.json (extra.appUrl) or
// with EXPO_PUBLIC_APP_URL at build time.
export const BASE_URL = String(
  process.env.EXPO_PUBLIC_APP_URL ||
    Constants.expoConfig?.extra?.appUrl ||
    'https://opticalcommunity.example.com'
).replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, status, fields) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = fields || null;
  }
}

export async function api(path, options = {}) {
  const request = {
    method: options.method || 'GET',
    // Native networking keeps the session cookie set by /api/login.
    credentials: 'include',
    headers: { Accept: 'application/json', ...(options.headers || {}) }
  };

  if (options.body !== undefined) {
    request.headers['Content-Type'] = 'application/json';
    request.body = JSON.stringify(options.body);
  }

  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, request);
  } catch (error) {
    throw new ApiError(
      'We could not reach Optical Community. Check your connection and try again.',
      0
    );
  }

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }

  if (!response.ok) {
    throw new ApiError(
      data.error || 'Something went wrong. Please try again.',
      response.status,
      data.fields
    );
  }

  return data;
}

export function assetUrl(path) {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return `${BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function initials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'OC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function timeAgo(value) {
  if (!value) return '';
  const normal = String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`;
  const date = new Date(normal);
  if (Number.isNaN(date.getTime())) return '';
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return 'Just now';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))}m`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h`;
  if (seconds < 604800) return `${Math.round(seconds / 86400)}d`;
  if (seconds < 2592000) return `${Math.round(seconds / 604800)}w`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
