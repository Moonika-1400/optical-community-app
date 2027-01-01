'use strict';

/*
 * Upload storage adapter.
 *
 * Keys are the same as the existing `/uploads/...` paths, e.g.
 *   posts/1712345678-abcd.jpg
 *
 * Two drivers:
 *   - local:    files under UPLOAD_DIR (development and tests)
 *   - supabase: private Supabase Storage bucket (production)
 *
 * The Supabase service-role key is used only on the server. It is never sent
 * to the browser or mobile app.
 */

const fs = require('fs');
const path = require('path');

const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, 'public', 'uploads');

const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = String(
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || ''
);
const BUCKET = String(process.env.SUPABASE_STORAGE_BUCKET || 'optical-uploads');

const useSupabase = Boolean(SUPABASE_URL && SUPABASE_KEY);

function safeKey(key) {
  const value = String(key || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!/^[A-Za-z0-9._/-]+$/.test(value) || value.includes('..')) {
    throw new Error('Invalid storage key.');
  }
  return value;
}

function localPath(key) {
  const absolute = path.resolve(UPLOAD_DIR, safeKey(key));
  if (!absolute.startsWith(`${path.resolve(UPLOAD_DIR)}${path.sep}`)) {
    throw new Error('Invalid storage path.');
  }
  return absolute;
}

function objectUrl(key) {
  const encoded = safeKey(key)
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(BUCKET)}/${encoded}`;
}

function isLegacyJwtKey(key) {
  // Legacy anon and service_role keys are JWTs with three dot-separated parts.
  // New publishable and secret keys (sb_publishable_..., sb_secret_...) are
  // not JWTs and must go on the apikey header only.
  return String(key || '').split('.').length === 3;
}

async function supabaseRequest(url, options = {}) {
  const headers = {
    apikey: SUPABASE_KEY,
    ...(isLegacyJwtKey(SUPABASE_KEY)
      ? { Authorization: `Bearer ${SUPABASE_KEY}` }
      : {}),
    ...(options.headers || {})
  };
  const response = await fetch(url, {
    ...options,
    headers
  });
  return response;
}

function sanitiseUploadError(body) {
  // Return one short, safe error description. Never return a full response
  // body, credentials, headers or uploaded file contents.
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return 'non-JSON response';
  }
  if (!parsed || typeof parsed !== 'object') return 'unexpected response';
  const parts = [];
  for (const field of ['statusCode', 'code', 'error', 'message']) {
    const value = parsed[field];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
  }
  const text = parts
    .join(' ')
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/data:image\/[^\s]+/gi, '[image]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return text;
}

async function put(key, buffer, contentType = 'application/octet-stream') {
  const clean = safeKey(key);
  if (useSupabase) {
    const response = await supabaseRequest(objectUrl(clean), {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'x-upsert': 'true',
        'cache-control': 'private, max-age=0'
      },
      body: buffer
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      const description = sanitiseUploadError(detail);
      console.error(
        `[${new Date().toISOString()}] Supabase Storage upload failed: status=${response.status}` +
          (description ? ` detail="${description}"` : '')
      );
      const error = new Error(`Supabase Storage upload failed (${response.status}). ${detail}`.trim());
      error.status = response.status;
      error.safeMessage = description;
      throw error;
    }
    return clean;
  }

  const target = localPath(clean);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return clean;
}

async function get(key) {
  const clean = safeKey(key);
  if (useSupabase) {
    const response = await supabaseRequest(objectUrl(clean), { method: 'GET' });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return { buffer, contentType: response.headers.get('content-type') || '' };
  }

  const target = localPath(clean);
  try {
    return { buffer: await fs.promises.readFile(target), contentType: '' };
  } catch {
    return null;
  }
}

async function remove(key) {
  const clean = safeKey(key);
  if (useSupabase) {
    const response = await supabaseRequest(objectUrl(clean), { method: 'DELETE' });
    // 404 simply means the object is already gone.
    return response.ok || response.status === 404;
  }

  try {
    await fs.promises.unlink(localPath(clean));
    return true;
  } catch {
    return false;
  }
}

function contentTypeFor(key) {
  const ext = path.extname(String(key || '')).toLowerCase();
  return (
    {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.txt': 'text/plain; charset=utf-8',
      '.zip': 'application/zip',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.ogg': 'audio/ogg',
      '.m4a': 'audio/mp4',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav'
    }[ext] || 'application/octet-stream'
  );
}

module.exports = {
  driver: useSupabase ? 'supabase' : 'local',
  bucket: BUCKET,
  uploadDir: UPLOAD_DIR,
  put,
  get,
  remove,
  contentTypeFor,
  safeKey
};
